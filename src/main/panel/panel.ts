import { existsSync, watch, type FSWatcher } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, join, relative } from 'node:path'
import type { EventMap } from '@shared/api'
import type { GitBranch, GitRepo, GitStatus, GitWorktree, WorkspaceRoot } from '@shared/types'
import type { ChatService } from '../agent/chat'
import type { ContainerService } from '../agent/containers'
import type { ProviderService } from '../providers/providers'
import { inside, invalidateWorkspaceIndex, listDir, readWorkspaceFile, searchWorkspaceFiles } from './files'
import { diffForMessage, gitBranches, gitCommit, gitCreateBranch, gitDiff, gitDiscard, gitInit, gitLog, gitPull, gitPush, gitStage, gitStatus, gitSwitch, gitUnstage, gitWorktrees, repoRoot } from './git'
import type { TerminalService } from './terminals'

const COMMIT_SYSTEM = `You write git commit messages. Given a diff, answer with ONLY the message:
- a subject line in the imperative mood, at most 72 characters, no trailing period
- if the change needs it, a blank line and a short body (what and why, wrapped at 72)
No code fences, no quotes, no preamble.`

/** Folders the Git panel doesn't look in for repositories: dependencies and build output. */
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'dist', 'build', 'out', 'target', 'bin', 'obj', '__pycache__', 'venv'])
/** Path segments ignored by the live workspace file watcher so builds and git internals don't flood refreshes. */
const WATCH_IGNORE = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.turbo', '.venv', 'venv', '__pycache__', 'target', '.cache', 'coverage'])

function ignoredWatchPath(rel: string): boolean {
  const parts = rel.split(/[\\/]+/).filter(Boolean)
  return parts.some((p) => WATCH_IGNORE.has(p))
}

interface WorkspaceWatcher {
  root: string
  watcher: FSWatcher
  timer: ReturnType<typeof setTimeout> | null
  changed: Set<string>
  refs: number
}

/** The chat side panel: the chat's files, its terminals and its folder's git state. */
export class PanelService {
  private watchers = new Map<string, WorkspaceWatcher>()

  constructor(
    private chat: ChatService,
    private providers: ProviderService,
    readonly terminals: TerminalService,
    private containers?: ContainerService,
    private emit?: <K extends keyof EventMap>(channel: K, payload: EventMap[K]) => void
  ) {}

  root(sessionId: string): WorkspaceRoot {
    const s = this.chat.get(sessionId)
    const folder = s.workspace && existsSync(s.workspace) ? s.workspace : null
    if (s.container && this.containers) {
      const copy = this.containers.copyDir(sessionId)
      // Before the agent first runs, the copy doesn't exist yet: show the folder it will copy.
      return { path: existsSync(copy) ? copy : folder, container: existsSync(copy), folder }
    }
    return { path: folder, container: false, folder }
  }

  private files(sessionId: string): string {
    const r = this.root(sessionId)
    if (!r.path) throw new Error('This chat has no folder')
    return r.path
  }

  /** Where git runs: the chat's real folder (a container's copy is reviewed with its own changes view), or one of
   *  the repositories inside it (`repo`, a path relative to the folder, from `gitRepos`). */
  private gitDir(sessionId: string, repo?: string): string | null {
    const folder = this.root(sessionId).folder
    if (!folder) return null
    return repo ? inside(folder, repo) : folder
  }

  private async repo(sessionId: string, repo?: string): Promise<string> {
    const dir = this.gitDir(sessionId, repo)
    if (!dir) throw new Error('This chat has no folder')
    const root = await repoRoot(dir)
    if (!root) throw new Error('This folder is not a git repository')
    return root
  }

  async list(sessionId: string, dir: string) {
    const root = this.files(sessionId)
    if (dir === '') invalidateWorkspaceIndex(root)
    return listDir(root, dir)
  }

  async searchFiles(sessionId: string, query: string, includeDirs = false, limit = 20): Promise<string[]> {
    const r = this.root(sessionId)
    if (!r.path) return []
    return searchWorkspaceFiles(r.path, query, limit, includeDirs)
  }

  async read(sessionId: string, path: string) {
    return readWorkspaceFile(this.files(sessionId), path)
  }

  /** Absolute path of a workspace file (to open or reveal it on the desktop). */
  absolute(sessionId: string, path: string): string {
    return inside(this.files(sessionId), path)
  }

  /** Start a debounced OS watcher on the chat's workspace folder so the Files sidebar stays up to date automatically. */
  watchFiles(sessionId: string): void {
    let root: string | null = null
    try {
      root = this.root(sessionId).path
    } catch {
      root = null
    }
    const existing = this.watchers.get(sessionId)
    if (!root || !existsSync(root)) {
      if (existing) this.closeWatcher(sessionId)
      return
    }
    if (existing && existing.root === root) {
      existing.refs++
      return
    }
    if (existing) this.closeWatcher(sessionId)

    let watcher: FSWatcher
    const onChange = (_event: string, filename: string | Buffer | null) => {
      const entry = this.watchers.get(sessionId)
      if (!entry) return
      const rel = typeof filename === 'string' ? filename.replace(/\\/g, '/') : filename ? filename.toString('utf8').replace(/\\/g, '/') : ''
      if (rel && ignoredWatchPath(rel)) return
      if (rel) entry.changed.add(rel)
      if (entry.timer) clearTimeout(entry.timer)
      entry.timer = setTimeout(() => {
        const cur = this.watchers.get(sessionId)
        if (!cur) return
        cur.timer = null
        const paths = [...cur.changed].slice(0, 64)
        cur.changed.clear()
        invalidateWorkspaceIndex(cur.root)
        this.emit?.('panel', { type: 'files-changed', sessionId, paths })
      }, 180)
    }

    try {
      watcher = watch(root, { recursive: true }, onChange)
    } catch {
      try {
        watcher = watch(root, onChange)
      } catch {
        return
      }
    }
    watcher.on('error', () => this.closeWatcher(sessionId))
    this.watchers.set(sessionId, { root, watcher, timer: null, changed: new Set(), refs: 1 })
  }

  unwatchFiles(sessionId: string, force = false): void {
    const entry = this.watchers.get(sessionId)
    if (!entry) return
    if (force) {
      this.closeWatcher(sessionId)
      return
    }
    entry.refs--
    if (entry.refs <= 0) this.closeWatcher(sessionId)
  }

  disposeWatchers(): void {
    for (const id of [...this.watchers.keys()]) this.closeWatcher(id)
  }

  private closeWatcher(sessionId: string): void {
    const entry = this.watchers.get(sessionId)
    if (!entry) return
    this.watchers.delete(sessionId)
    if (entry.timer) clearTimeout(entry.timer)
    try {
      entry.watcher.close()
    } catch {
      /* already closed */
    }
  }

  // ─── Terminals ──────────────────────────────────────────────────────────────
  openTerminal(sessionId: string, size: { cols: number; rows: number }) {
    const s = this.chat.get(sessionId)
    return this.terminals.create({ sessionId, folder: this.root(sessionId).folder, container: s.container }, size)
  }

  // ─── Git ────────────────────────────────────────────────────────────────────
  async gitStatus(sessionId: string, repo?: string): Promise<GitStatus> {
    const dir = this.gitDir(sessionId, repo)
    if (!dir) return { repo: false, root: null, branch: null, upstream: null, ahead: 0, behind: 0, files: [] }
    return gitStatus(dir)
  }

  /** Every repository in the chat's folder: its own (the folder may sit inside one), and repos and submodules one or
   *  two folders down (dependency, build and hidden folders are skipped). Each with its branch and change count. */
  async gitRepos(sessionId: string): Promise<GitRepo[]> {
    const folder = this.root(sessionId).folder
    if (!folder) return []
    const found: string[] = []
    const walk = async (dir: string, depth: number) => {
      if (depth > 2) return
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue
        const sub = join(dir, e.name)
        // A repository, or a submodule (whose .git is a file).
        if (existsSync(join(sub, '.git'))) found.push(sub)
        await walk(sub, depth + 1)
      }
    }
    await walk(folder, 1)
    const own = await repoRoot(folder)
    const dirs = [...(own ? [folder] : []), ...found].slice(0, 24)
    const repos = await Promise.all(
      dirs.map(async (dir): Promise<GitRepo | null> => {
        const st = await gitStatus(dir).catch(() => null)
        if (!st?.root) return null
        const path = dir === folder ? '' : relative(folder, dir).split('\\').join('/')
        return { path, name: path ? basename(dir) : basename(st.root), root: st.root, branch: st.branch, changes: st.files.length, ahead: st.ahead, behind: st.behind }
      })
    )
    // A repository reached twice (the same top folder) is listed once.
    const seen = new Set<string>()
    return repos.filter((r): r is GitRepo => {
      if (!r || seen.has(r.root)) return false
      seen.add(r.root)
      return true
    })
  }

  /** `git init` in the chat's real folder (the same folder git status reads; never a container's copy). */
  async gitInit(sessionId: string): Promise<GitStatus> {
    const folder = this.root(sessionId).folder
    if (!folder) throw new Error('This chat has no folder')
    await gitInit(folder)
    return this.gitStatus(sessionId)
  }

  private async file(sessionId: string, path: string, repo?: string) {
    const status = await this.gitStatus(sessionId, repo)
    const f = status.files.find((x) => x.path === path)
    if (!f || !status.root) throw new Error(`${path} has no changes`)
    return { root: status.root, file: f, status }
  }

  async gitDiff(sessionId: string, path: string, staged: boolean, repo?: string): Promise<string> {
    const { root, file } = await this.file(sessionId, path, repo)
    return gitDiff(root, file, staged)
  }

  async gitStage(sessionId: string, paths: string[], repo?: string): Promise<GitStatus> {
    await gitStage(await this.repo(sessionId, repo), paths)
    return this.gitStatus(sessionId, repo)
  }

  async gitUnstage(sessionId: string, paths: string[], repo?: string): Promise<GitStatus> {
    await gitUnstage(await this.repo(sessionId, repo), paths)
    return this.gitStatus(sessionId, repo)
  }

  async gitDiscard(sessionId: string, paths: string[], repo?: string): Promise<GitStatus> {
    const status = await this.gitStatus(sessionId, repo)
    if (!status.root) throw new Error('This folder is not a git repository')
    await gitDiscard(
      status.root,
      status.files.filter((f) => paths.includes(f.path))
    )
    return this.gitStatus(sessionId, repo)
  }

  async gitCommit(sessionId: string, message: string, all: boolean, repo?: string): Promise<{ hash: string; status: GitStatus }> {
    const hash = await gitCommit(await this.repo(sessionId, repo), message, all)
    return { hash, status: await this.gitStatus(sessionId, repo) }
  }

  async gitLog(sessionId: string, repo?: string) {
    const status = await this.gitStatus(sessionId, repo)
    return status.root ? gitLog(status.root) : []
  }

  async gitPush(sessionId: string, repo?: string): Promise<string> {
    return gitPush(await this.repo(sessionId, repo))
  }

  async gitPull(sessionId: string, repo?: string): Promise<string> {
    return gitPull(await this.repo(sessionId, repo))
  }

  async gitBranches(sessionId: string, repo?: string): Promise<GitBranch[]> {
    return gitBranches(await this.repo(sessionId, repo))
  }

  async gitWorktrees(sessionId: string, repo?: string): Promise<GitWorktree[]> {
    return gitWorktrees(await this.repo(sessionId, repo))
  }

  async gitSwitch(sessionId: string, name: string, remote: boolean, repo?: string): Promise<GitStatus> {
    await gitSwitch(await this.repo(sessionId, repo), name, remote)
    this.emit?.('panel', { type: 'files-changed', sessionId, paths: [] })
    return this.gitStatus(sessionId, repo)
  }

  async gitCreateBranch(sessionId: string, name: string, repo?: string): Promise<GitStatus> {
    await gitCreateBranch(await this.repo(sessionId, repo), name)
    this.emit?.('panel', { type: 'files-changed', sessionId, paths: [] })
    return this.gitStatus(sessionId, repo)
  }

  /** A commit message for the staged changes (or all of them), written by the chat's model. */
  async commitMessage(sessionId: string, all: boolean, repo?: string): Promise<string> {
    const model = this.chat.get(sessionId).model
    if (!model) throw new Error('Pick a model for this chat first')
    const diff = await diffForMessage(await this.repo(sessionId, repo), all)
    if (!diff.trim()) throw new Error('There are no changes to describe')
    const { text } = await this.providers.complete(model, { system: COMMIT_SYSTEM, prompt: `Diff:\n\n${diff}\n\nCommit message:`, maxTokens: 600, temperature: 0.2, thinking: 'off' })
    return text
      .replace(/^\s*```[a-z]*\n?|\n?```\s*$/g, '')
      .replace(/^["']|["']$/g, '')
      .trim()
  }
}
