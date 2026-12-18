import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { ChatSession, ChatWorktree, PlanFileChange, WorktreeFinish, WorktreeStatus } from '@shared/types'
import { git, gitWorktrees, repoRoot } from '../panel/git'
import type { Ctx } from '../core/context'
import { canonicalPath, createWorkerTree, finishWorkerTree, parkWorkerTree, removeWorkerTree, sweepLeftovers, type WorkerTree } from './worktrees'
import type { ChatService } from './chat'

/*
 * A chat can work in its own git worktree: a separate checkout of its folder's repository on a new branch, so
 * its changes stay apart from the folder (and from other chats) until you merge them back, open a pull request,
 * keep the branch for later, or discard it. Built on the worktrees Spec → Ship gives its ticket workers.
 */

const AUTHOR = ['-c', 'user.name=Cloth', '-c', 'user.email=cloth@localhost']

function exec(cmd: string, args: string[], cwd: string, timeoutMs = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const missing = (err as NodeJS.ErrnoException).code === 'ENOENT'
        reject(new Error(missing ? `${cmd} isn't installed or isn't on the PATH.` : String(stderr || stdout || err.message).trim().split('\n').slice(-3).join(' ')))
      } else resolve(String(stdout))
    })
  })
}

const asTree = (w: ChatWorktree): WorkerTree => ({ root: w.root, dir: w.dir, workspace: w.dir, branch: w.branch, base: w.base })

export class ChatWorktrees {
  constructor(
    private ctx: Ctx,
    private chat: ChatService,
    /** Where chats' checkouts live (kept across restarts, unlike the ticket workers' in the temp folder). */
    readonly dir = join(ctx.dataDir, 'worktrees')
  ) {}

  /** Move a chat into a worktree of its folder's repository, on a new branch from the folder's current one. */
  async start(id: string): Promise<WorktreeStatus> {
    const cur = this.chat.get(id)
    if (cur.worktree) throw new Error(`This chat already works on branch ${cur.worktree.branch}`)
    if (this.chat.isRunning(id)) throw new Error('Wait for the agent to finish first')
    if (cur.container) throw new Error('A container chat already works on a copy of its folder')
    if (!cur.workspace) throw new Error('Choose the chat’s folder first')
    const t = await createWorkerTree(cur.workspace, this.dir, { slug: 'chat', label: cur.title || 'chat', id: Date.now().toString(36) })
    if (!t) throw new Error('The folder isn’t in a git repository on a branch, so it can’t have a worktree')
    const worktree: ChatWorktree = { root: t.root, dir: t.dir, branch: t.branch, base: t.base, origin: cur.workspace }
    this.chat.update(id, { workspace: t.workspace, worktree })
    this.changed(id)
    return this.status(id)
  }

  /** Switch this chat's workspace to an existing git worktree belonging to its repository. */
  async switch(id: string, targetPath: string): Promise<ChatSession> {
    const cur = this.chat.get(id)
    if (this.chat.isRunning(id)) throw new Error('Wait for the agent to finish first')
    if (cur.container) throw new Error('A container chat already works on a copy of its folder')
    if (!cur.workspace) throw new Error('Choose the chat’s folder first')
    const root = await repoRoot(cur.workspace)
    if (!root) throw new Error('The folder isn’t in a git repository')
    const trees = await gitWorktrees(root)
    const key = (p: string) => (process.platform === 'win32' ? canonicalPath(p).toLowerCase() : canonicalPath(p))
    const want = key(targetPath)
    const target = trees.find((w) => key(w.path) === want)
    if (!target) throw new Error('That worktree is no longer available')
    const sub = relative(canonicalPath(root), canonicalPath(cur.workspace))
    const subPath = sub && !sub.startsWith('..') ? join(target.path, sub) : target.path
    const nextWorkspace = sub && !sub.startsWith('..') && existsSync(subPath) ? subPath : target.path
    const nextWorktree = cur.worktree && key(cur.worktree.dir) === want ? cur.worktree : null
    const updated = this.chat.update(id, { workspace: nextWorkspace, worktree: nextWorktree })
    this.changed(id)
    return updated
  }

  /**
   * Whether a chat's agent is offered `work_in_worktree`: it can change files in a folder of its own (not a container,
   * a worktree already, a background job's chat or one running Spec → Ship). Whether the folder has changes waiting
   * is checked when the agent asks, since it changes while the chat runs.
   */
  offered(id: string): boolean {
    let cur
    try {
      cur = this.chat.get(id)
    } catch {
      return false
    }
    return !cur.worktree && !cur.container && !!cur.workspace && cur.fileAccess === 'write' && cur.origin?.kind !== 'job' && !cur.workflow
  }

  /**
   * The agent asked to work apart: the folder's branch already has changes not committed yet (the user's, or another
   * chat's), so this chat moves into a worktree of the repository on a new branch from the last commit, and its own
   * changes stay apart until they're merged back. A folder with nothing waiting stays as it is: the agent works there.
   */
  async isolate(id: string): Promise<{ workspace: string; branch: string; base: string; pending: number }> {
    const cur = this.chat.get(id)
    if (!this.offered(id)) throw new Error(cur.worktree ? `This chat already works on branch ${cur.worktree.branch}` : 'This chat can’t have a worktree')
    const folder = cur.workspace!
    // A folder git ignores has no copy in a checkout at all.
    if ((await git(folder, ['check-ignore', '-q', '.'])).code === 0) throw new Error('Git ignores this folder, so a worktree wouldn’t contain it. Work in the folder.')
    const pending = await git(folder, ['status', '--porcelain'])
    if (pending.code !== 0) throw new Error('The folder isn’t in a git repository, so it can’t have a worktree. Work in the folder.')
    const waiting = pending.stdout.split('\n').filter((l) => l.trim()).length
    if (!waiting) throw new Error('The branch has no changes waiting, so there’s nothing to keep apart from. Work in the folder.')
    const t = await createWorkerTree(folder, this.dir, { slug: 'chat', label: cur.title || 'chat', id: Date.now().toString(36), commitDocs: false })
    if (!t) throw new Error('The folder isn’t in a git repository on a branch, so it can’t have a worktree. Work in the folder.')
    // The chat may have changed while the checkout was made.
    const now = this.chat.get(id)
    if (now.worktree || now.workspace !== folder) {
      await removeWorkerTree(t, true).catch(() => undefined)
      throw new Error('The chat’s folder changed meanwhile. Work in its folder.')
    }
    this.chat.update(id, { workspace: t.workspace, worktree: { root: t.root, dir: t.dir, branch: t.branch, base: t.base, origin: folder } })
    this.changed(id)
    this.ctx.log('worktree', `${cur.title}: works on ${t.branch}, apart from ${waiting} change${waiting === 1 ? '' : 's'} waiting in ${folder}`)
    return { workspace: t.workspace, branch: t.branch, base: t.base, pending: waiting }
  }

  async status(id: string): Promise<WorktreeStatus> {
    const w = this.chat.get(id).worktree
    if (!w) throw new Error('This chat isn’t in a worktree')
    const count = async (range: string) => Number((await git(w.root, ['rev-list', '--count', range])).stdout.trim()) || 0
    const uncommitted = existsSync(w.dir) ? (await git(w.dir, ['status', '--porcelain'])).stdout.split('\n').filter((l) => l.trim()).length : 0
    return { branch: w.branch, base: w.base, ahead: await count(`${w.base}..${w.branch}`), behind: await count(`${w.branch}..${w.base}`), uncommitted, prUrl: w.prUrl ?? null, files: await this.changedFiles(w) }
  }

  /** The files a worktree changes against its base: what its branch committed, then what it hasn't committed yet. */
  private async changedFiles(w: ChatWorktree): Promise<PlanFileChange[]> {
    const files = new Map<string, PlanFileChange['change']>()
    const kind = (code: string): PlanFileChange['change'] => (code === 'A' || code === '?' ? 'add' : code === 'D' ? 'remove' : 'change')
    const committed = (await git(w.root, ['diff', '--name-status', '--no-renames', `${w.base}...${w.branch}`])).stdout
    for (const line of committed.split('\n')) {
      const [code, path] = line.split('\t')
      if (code?.trim() && path?.trim()) files.set(path.trim(), kind(code.trim()[0]))
    }
    if (existsSync(w.dir)) {
      const pending = (await git(w.dir, ['status', '--porcelain', '--no-renames', '--untracked-files=all'])).stdout
      for (const line of pending.split('\n')) {
        const path = line.slice(3).trim().replace(/^"|"$/g, '')
        if (!path) continue
        const code = line.slice(0, 2).trim()[0] ?? 'M'
        const was = files.get(path)
        // Added on the branch and deleted since: nothing changes after all.
        if (was === 'add' && code === 'D') files.delete(path)
        else if (!was || code === 'D') files.set(path, kind(code))
      }
    }
    return [...files].map(([path, change]) => ({ path, change })).sort((a, b) => a.path.localeCompare(b.path))
  }

  /** End the worktree: merge it back, open a pull request (the worktree stays), keep the branch, or throw the work away. */
  async finish(id: string, action: WorktreeFinish['action'], message?: string): Promise<WorktreeFinish> {
    const cur = this.chat.get(id)
    const w = cur.worktree
    if (!w) throw new Error('This chat isn’t in a worktree')
    if (this.chat.isRunning(id)) throw new Error('Wait for the agent to finish first')
    const msg = (message?.trim() || cur.title || 'Work from a Cloth chat').slice(0, 200)
    const back = () => {
      this.chat.update(id, { workspace: w.origin, worktree: null })
      this.changed(id)
    }
    if (action === 'pr') {
      await git(w.dir, ['add', '-A'])
      if ((await git(w.dir, ['diff', '--cached', '--name-only'])).stdout.trim()) await git(w.dir, [...AUTHOR, 'commit', '-m', msg])
      const ahead = Number((await git(w.root, ['rev-list', '--count', `${w.base}..${w.branch}`])).stdout.trim()) || 0
      if (!ahead) return { action, ok: false, message: `Branch ${w.branch} has no changes yet, so there’s nothing to open a pull request for.` }
      const push = await git(w.dir, ['push', '-u', 'origin', w.branch], { timeoutMs: 120_000 })
      if (push.code !== 0) return { action, ok: false, message: `Couldn’t push ${w.branch}: ${(push.stderr || push.stdout).trim().split('\n').slice(-2).join(' ')}` }
      let url = w.prUrl ?? ''
      try {
        if (!url) url = (await exec('gh', ['pr', 'create', '--base', w.base, '--head', w.branch, '--title', msg, '--body', `From the Cloth chat “${cur.title}”.`], w.dir)).trim().split('\n').pop() ?? ''
      } catch (err) {
        return { action, ok: false, message: `Pushed ${w.branch}, but couldn’t open the pull request: ${err instanceof Error ? err.message : String(err)}` }
      }
      this.chat.update(id, { worktree: { ...w, prUrl: url } })
      this.changed(id)
      return { action, ok: true, prUrl: url, branch: w.branch, message: w.prUrl ? `Pushed the latest work to ${url}` : `Opened ${url}` }
    }
    if (action === 'merge') {
      const r = await finishWorkerTree(asTree(w), msg)
      back()
      if (r.merged) return { action, ok: true, message: r.files.length ? `Merged ${r.files.length} changed file${r.files.length === 1 ? '' : 's'} into ${w.base}.` : `Nothing to merge: ${w.branch} had no changes.` }
      return { action, ok: false, branch: w.branch, message: r.error ?? `Couldn’t merge into ${w.base}; the work is kept on branch ${w.branch}.` }
    }
    if (action === 'keep') {
      const kept = await parkWorkerTree(asTree(w), msg)
      back()
      return kept ? { action, ok: true, branch: kept, message: `The work is kept on branch ${kept}; the chat is back in ${w.origin}.` } : { action, ok: true, message: 'There was nothing to keep; the chat is back in its folder.' }
    }
    await removeWorkerTree(asTree(w), true)
    back()
    return { action, ok: true, message: `Discarded branch ${w.branch}; the chat is back in its folder.` }
  }

  /** At start: chats whose worktree folder is gone go back to their own folder; checkouts that couldn't be removed are tried again. */
  async sweep(): Promise<void> {
    await sweepLeftovers().catch(() => undefined)
    for (const s of this.chat.list()) {
      const w = s.worktree
      if (!w || existsSync(w.dir)) continue
      this.chat.update(s.id, { workspace: existsSync(w.origin) ? w.origin : null, worktree: null })
      this.ctx.log('worktree', `${s.title}: its worktree ${w.dir} is gone; back in its folder (branch ${w.branch} kept)`)
    }
  }

  private changed(id: string) {
    this.ctx.emit('chat', { sessionId: id, type: 'setup' })
  }
}
