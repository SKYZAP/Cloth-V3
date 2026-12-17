import { LIMITS_PATH } from '@shared/limits'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { appendFile, copyFile, lstat, mkdir, rm, rmdir, symlink, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { git, repoRoot } from '../panel/git'
import { absent, isMissing, warn, warned } from '@shared/failures'

export const WORKTREES_DIR = join(tmpdir(), 'cloth-worktrees')

const leftovers = new Map<string, string>()

async function removeDir(dir: string, root: string): Promise<boolean> {
  await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch(warned('removing files'))
  if (existsSync(dir)) {
    leftovers.set(dir, root)
    return false
  }
  leftovers.delete(dir)
  return true
}

export async function sweepLeftovers(root?: string): Promise<string[]> {
  for (const [dir, r] of [...leftovers]) if (!root || r === root) await removeDir(dir, r)
  return [...leftovers].filter(([, r]) => !root || r === root).map(([d]) => d)
}

export interface WorkerTree {
  root: string
  dir: string
  workspace: string
  branch: string
  base: string
  from?: string
  missingFrom?: string
  conflicts?: string[]
}

export interface MergeResult {
  merged: boolean
  files: string[]
  error?: string
  conflicts?: string[]
}

const run = async (cwd: string, args: string[]) => {
  const r = await git(cwd, args, { timeoutMs: 120_000 })
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split('\n').slice(-3).join(' ') || `git ${args[0]} failed`)
  return r.stdout
}

const queues = new Map<string, Promise<unknown>>()
function serial<T>(root: string, job: () => Promise<T>): Promise<T> {
  const prev = queues.get(root) ?? Promise.resolve()
  const next = prev.then(job, job)
  // lint-allow errors/no-swallow: the caller of next gets the error; this copy only keeps the queue going
  queues.set(root, next.catch(() => undefined))
  return next
}

export function canonicalPath(p: string): string {
  const abs = resolve(p)
  try {
    return realpathSync.native(abs)
  } catch {
    const parent = dirname(abs)
    return parent === abs ? abs : join(canonicalPath(parent), basename(abs))
  }
}

const samePathKey = (p: string) => (process.platform === 'win32' ? canonicalPath(p).toLowerCase() : canonicalPath(p))

const subfolder = (root: string, workspace: string) => relative(canonicalPath(root), canonicalPath(workspace))

const slugPart = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'work'

export async function commitWorkflowDocs(root: string, workspace: string, slug: string | null): Promise<boolean> {
  const sub = subfolder(root, workspace).split(sep).join('/')
  const at = (p: string) => (sub ? `${sub}/${p}` : p)
  const paths = [at('GLOSSARY.md'), at('GLOSSARY-MAP.md'), at('docs/adr'), at('docs/verify'), ...(slug ? [at(`docs/specs/${slug}`)] : [])]
  const existing = paths.filter((p) => existsSync(join(root, p)))
  if (!existing.length) return false
  const dirty = (await run(root, ['status', '--porcelain', '--untracked-files=all', '--', ...existing])).trim()
  if (!dirty) return false
  await run(root, ['add', '-A', '--', ...existing])
  await run(root, ['-c', 'user.name=Cloth', '-c', 'user.email=cloth@localhost', 'commit', '-m', `Spec${slug ? `: ${slug}` : ''} (glossary, decisions, spec and tickets)`, '--', ...existing])
  return true
}

export async function commitWorkflowFinish(workspace: string, slug: string | null, files: string[]): Promise<string | null> {
  const root = await repoRoot(workspace)
  if (!root) return null
  const sub = subfolder(root, workspace).split(sep).join('/')
  const at = (p: string) => (sub ? `${sub}/${p}` : p)
  const paths = [...new Set(['GLOSSARY.md', 'GLOSSARY-MAP.md', 'docs/adr', 'docs/verify', 'docs/specs/README.md', 'docs/specs/FINDINGS.md', LIMITS_PATH, ...(slug ? [`docs/specs/${slug}`] : []), ...files].map((p) => at(p.replace(/\\/g, '/').replace(/^\.\//, ''))))]
  return serial(root, async () => {
    const out = (await run(root, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...paths])).split('\0').filter(Boolean)
    const dirty = out.map((l) => l.slice(3))
    if (!dirty.length) return null
    await run(root, ['add', '-A', '--', ...dirty])
    await run(root, ['-c', 'user.name=Cloth', '-c', 'user.email=cloth@localhost', 'commit', '-m', `Spec → Ship${slug ? `: ${slug}` : ''} done (final changes)`, '--', ...dirty])
    return (await run(root, ['rev-parse', '--short', 'HEAD'])).trim()
  })
}

export async function createWorkerTree(workspace: string, dir: string, opts: { slug: string | null; label: string; id: string; from?: string; commitDocs?: boolean }): Promise<WorkerTree | null> {
  const root = await repoRoot(workspace)
  if (!root) return null
  const base = (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
  if (!base || base === 'HEAD') return null
  await sweepLeftovers()
  if (opts.commitDocs !== false) await serial(root, () => commitWorkflowDocs(root, workspace, opts.slug))
  const branch = `cloth/${slugPart(opts.slug ?? 'build')}/${slugPart(opts.label)}-${opts.id.slice(-6)}`
  const tree = join(dir, `${slugPart(opts.label)}-${opts.id.slice(-6)}`)
  await mkdir(dir, { recursive: true })
  let from = opts.from
  let missingFrom: string | undefined
  if (from && (!from.startsWith('cloth/') || (await git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${from}`])).code !== 0)) {
    missingFrom = from
    from = undefined
  }
  const start = from ?? base
  await serial(root, () => run(root, ['worktree', 'add', '-b', branch, tree, start]))
  const sub = subfolder(root, workspace)
  const made: WorkerTree = { root, dir: tree, workspace: sub ? join(tree, sub) : tree, branch, base, ...(from ? { from } : {}), ...(missingFrom ? { missingFrom } : {}) }
  if (from) {
    const m = await git(tree, ['-c', 'user.name=Cloth', '-c', 'user.email=cloth@localhost', 'merge', '--no-ff', '--no-commit', base], { timeoutMs: 120_000 })
    if (m.code !== 0) {
      const conflicts = (await git(tree, ['diff', '--name-only', '--diff-filter=U'])).stdout.split('\n').map((f) => f.trim()).filter(Boolean)
      if (conflicts.length) made.conflicts = conflicts
    }
  }
  await linkDeps(made)
  return made
}

export async function finishWorkerTree(t: WorkerTree, message: string): Promise<MergeResult> {
  await unlinkDeps(t)
  await run(t.dir, ['add', '-A'])
  const staged = (await run(t.dir, ['diff', '--cached', '--name-only'])).trim()
  if (staged) await run(t.dir, ['-c', 'user.name=Cloth', '-c', 'user.email=cloth@localhost', 'commit', '-m', message])
  const ahead = Number((await run(t.root, ['rev-list', '--count', `${t.base}..${t.branch}`])).trim()) || 0
  const files = ahead ? (await run(t.root, ['diff', '--name-only', `${t.base}...${t.branch}`])).split('\n').map((f) => f.trim()).filter(Boolean) : []
  const result = await serial(t.root, async (): Promise<MergeResult> => {
    if (!ahead) return { merged: true, files }
    const current = (await git(t.root, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
    if (current !== t.base) return { merged: false, files, error: `The chat's folder is now on branch ${current}, not ${t.base}; the work is kept on branch ${t.branch}.` }
    const m = await git(t.root, ['-c', 'user.name=Cloth', '-c', 'user.email=cloth@localhost', 'merge', '--no-ff', '-m', `Merge ${t.branch}: ${message}`, t.branch], { timeoutMs: 120_000 })
    if (m.code === 0) return { merged: true, files }
    const conflicts = (await git(t.root, ['diff', '--name-only', '--diff-filter=U'])).stdout.split('\n').map((f) => f.trim()).filter(Boolean)
    await git(t.root, ['merge', '--abort'])
    const why = conflicts.length ? `it conflicts with changes already merged in ${conflicts.join(', ')}` : (m.stderr || m.stdout).trim().split('\n').slice(-2).join(' ')
    return { merged: false, files, conflicts, error: `Couldn't merge into ${t.base}: ${why}. The work is kept on branch ${t.branch}.` }
  })
  await removeWorkerTree(t, result.merged)
  return result
}

export async function copyWorkingChanges(t: WorkerTree): Promise<number> {
  const out = (await run(t.root, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'])).split('\0').filter(Boolean)
  let n = 0
  for (const line of out) {
    const rel = line.slice(3)
    if (!rel || rel.endsWith('/')) continue
    const from = join(t.root, rel)
    const to = join(t.dir, rel)
    if (line[0] === 'D' || line[1] === 'D' || !existsSync(from)) await rm(to, { force: true }).catch(warned('removing files'))
    else {
      await mkdir(dirname(to), { recursive: true })
      await copyFile(from, to)
    }
    n++
  }
  return n
}

export async function removeWorkerTree(t: WorkerTree, dropBranch: boolean): Promise<void> {
  await unlinkDeps(t)
  await serial(t.root, async () => {
    await git(t.root, ['worktree', 'remove', '--force', t.dir])
    await removeDir(t.dir, t.root)
    await git(t.root, ['worktree', 'prune'])
    if (dropBranch) await git(t.root, ['branch', '-D', t.branch])
    if (dropBranch && t.from) await git(t.root, ['branch', '-D', t.from])
  })
}

export interface MultiRepoWorktreeGroup {
  slug: string
  trees: (WorkerTree & { repoName: string })[]
  failed: { repo: string; error: string }[]
}

export async function createMultiRepoWorktrees(
  repos: string[],
  worktreesDir: string,
  opts: { slug: string; label: string; id: string }
): Promise<MultiRepoWorktreeGroup> {
  const unique = [...new Set(repos.map((r) => r.trim()).filter(Boolean))]
  const trees: (WorkerTree & { repoName: string })[] = []
  const failed: { repo: string; error: string }[] = []
  await Promise.all(
    unique.map(async (repo, idx) => {
      try {
        const t = await createWorkerTree(repo, worktreesDir, { ...opts, id: `${opts.id}_${idx}` })
        if (!t) failed.push({ repo, error: 'Not a git repository on a branch' })
        else trees.push({ ...t, repoName: repo.split(/[\\/]/).filter(Boolean).pop() || repo })
      } catch (err) {
        failed.push({ repo, error: err instanceof Error ? err.message : String(err) })
      }
    })
  )
  return { slug: opts.slug, trees, failed }
}

const DEPS = ['node_modules']

async function linkDeps(t: WorkerTree): Promise<void> {
  const sub = relative(t.dir, t.workspace)
  for (const base of new Set(['', sub])) {
    for (const d of DEPS) {
      const from = join(t.root, base, d)
      const to = join(t.dir, base, d)
      if (existsSync(from) && !existsSync(to)) await symlink(from, to, process.platform === 'win32' ? 'junction' : 'dir').catch(warned('linking a folder'))
    }
  }
}

async function unlinkDeps(t: WorkerTree): Promise<void> {
  const sub = relative(t.dir, t.workspace)
  for (const base of new Set(['', sub])) {
    for (const d of DEPS) {
      const to = join(t.dir, base, d)
      const st = await lstat(to).catch(absent(null))
      if (!st?.isSymbolicLink()) continue
      await unlink(to).catch(() => rmdir(to)).catch(warned('removing a folder link'))
    }
  }
}

export async function parkWorkerTree(t: WorkerTree, message: string): Promise<string | null> {
  await unlinkDeps(t)
  await git(t.dir, ['add', '-A'])
  await git(t.dir, ['-c', 'user.name=Cloth', '-c', 'user.email=cloth@localhost', 'commit', '-m', `Unfinished: ${message}`])
  const kept = Number((await git(t.root, ['rev-list', '--count', `${t.base}..${t.branch}`])).stdout.trim()) > 0
  await removeWorkerTree(t, !kept)
  return kept ? t.branch : null
}

export interface WorkflowCleanup {
  trees: number
  merged: string[]
  unmerged: { branch: string; commit: string }[]
  left: string[]
}

export async function cleanupWorkflow(workspace: string, slug: string | null, dir = WORKTREES_DIR): Promise<WorkflowCleanup | null> {
  const root = await repoRoot(workspace)
  if (!root) return null
  const prefix = `cloth/${slugPart(slug ?? 'build')}/`
  return serial(root, async () => {
    let trees = 0
    const listed = (await git(root, ['worktree', 'list', '--porcelain'])).stdout.split(/\r?\n\r?\n/)
    const live = new Set<string>()
    for (const block of listed) {
      const path = /^worktree (.+)$/m.exec(block)?.[1]?.trim()
      const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]?.trim()
      if (!path) continue
      if (!branch?.startsWith(prefix)) {
        live.add(samePathKey(path))
        continue
      }
      await git(root, ['worktree', 'remove', '--force', path])
      if (await removeDir(resolve(path), root)) trees++
    }
    const gitDir = samePathKey(join(root, '.git'))
    const folders = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(dir, e.name)) : []
    for (const folder of folders) {
      let points: string | null = null
      try {
        points = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(folder, '.git'), 'utf8'))?.[1]?.trim() ?? null
      } catch (err) {
        if (!isMissing(err)) warn('reading the .git file of a worktree', err)
      }
      if (live.has(samePathKey(folder))) continue
      const ours = points ? samePathKey(resolve(folder, points)).startsWith(gitDir) : leftovers.get(folder) === root
      if (ours && (await removeDir(folder, root))) trees++
    }
    await git(root, ['worktree', 'prune'])
    const refs = (await git(root, ['for-each-ref', '--format=%(refname:short) %(objectname:short)', `refs/heads/${prefix}`])).stdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    const merged: string[] = []
    const unmerged: { branch: string; commit: string }[] = []
    for (const line of refs) {
      const [branch, commit] = line.split(' ')
      const isMerged = (await git(root, ['merge-base', '--is-ancestor', branch, 'HEAD'])).code === 0
      if ((await git(root, ['branch', '-D', branch])).code !== 0) continue
      if (isMerged) merged.push(branch)
      else unmerged.push({ branch, commit })
    }
    return { trees, merged, unmerged, left: await sweepLeftovers(root) }
  })
}

export function cleanupLogLine(c: WorkflowCleanup): string | null {
  if (!c.unmerged.length) return null
  const list = c.unmerged.map((u) => `\`${u.branch}\` (${u.commit})`).join(', ')
  return `| Done | Deleted worker branches whose work never merged: ${list} | The shipped change is on the chat's branch; these were superseded or abandoned during Build or Review | Restore one with \`git branch <name> <commit>\` |`
}

export async function appendFeatureLog(workspace: string, slug: string | null, line: string): Promise<void> {
  if (!slug) return
  const file = join(workspace, 'docs', 'specs', slug, 'log.md')
  if (!existsSync(file)) return
  await appendFile(file, `${readFileSync(file, 'utf8').endsWith('\n') ? '' : '\n'}${line}\n`)
}
