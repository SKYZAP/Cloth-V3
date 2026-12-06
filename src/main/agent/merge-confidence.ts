import { execFile } from 'node:child_process'
import { git, repoRoot } from '../panel/git'

/*
 * Merge confidence: how safe a change is to merge, from 0 to 100, with every point explained.
 * Computed from git (the diff, blame of the lines it replaces, references to the files it changes, a trial merge)
 * and, for a pull request, gh (its checks and reviews). It only reads; it never merges anything.
 * The Merge confidence agent starts from this score and adjusts it after reading the change itself.
 */

import type { MergeConfidence, MergeSignal } from '@shared/merge'
export type { MergeConfidence, MergeSignal }

interface FileChange {
  path: string
  oldPath: string | null
  added: number
  removed: number
  /** Line ranges of the old file this change replaces or deletes. */
  oldRanges: [number, number][]
  isNew: boolean
  isDeleted: boolean
}

const SAFE_REF = /^(?!-)[\w./~^@{}:+-]+$/
const DAY = 86_400_000

const TEST_FILE = /(^|\/)(tests?|__tests__|spec|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$/i
const DOC_FILE = /\.(md|mdx|txt|rst|adoc)$/i
const RISKY: [RegExp, string][] = [
  [/(^|\/)(auth|login|session|permission|acl|security|crypto|secret)s?[^/]*(\/|$)|(auth|permission|crypto)[\w-]*\.[a-z]+$/i, 'authentication, permissions or crypto'],
  [/(^|\/)(migrations?|schema)(\/|\.)|\.sql$/i, 'database schema or migrations'],
  [/(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.(toml|lock)|go\.(mod|sum)|requirements[^/]*\.txt|pyproject\.toml|Gemfile(\.lock)?)$/i, 'dependencies'],
  [/(^|\/)\.github\/workflows\/|(^|\/)(Dockerfile|docker-compose[^/]*|\.gitlab-ci\.yml|Jenkinsfile)$/i, 'CI or deployment'],
  [/(^|\/)(\.env[^/]*|[^/]*\.(pem|key|p12))$/i, 'secrets or keys'],
  [/(^|\/)(payment|billing|checkout|invoice)[^/]*/i, 'payments or billing']
]

function exec(cmd: string, args: string[], cwd: string, timeoutMs = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || stdout || err.message).trim().split('\n').slice(-2).join(' ')))
      else resolve(String(stdout))
    })
  })
}

/** Parse a unified diff into its files: lines added and removed, and which lines of the old file it touches. */
export function parsePatch(patch: string): FileChange[] {
  const files: FileChange[] = []
  let cur: FileChange | null = null
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/.exec(line)
      cur = { path: m?.[2] ?? '', oldPath: m?.[1] ?? null, added: 0, removed: 0, oldRanges: [], isNew: false, isDeleted: false }
      files.push(cur)
    } else if (!cur) continue
    else if (line.startsWith('new file mode')) cur.isNew = true
    else if (line.startsWith('deleted file mode')) cur.isDeleted = true
    else if (line.startsWith('rename to ')) cur.path = line.slice(10)
    else if (line.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+/.exec(line)
      const start = Number(m?.[1] ?? 0)
      const len = m?.[2] === undefined ? 1 : Number(m[2])
      if (len > 0) cur.oldRanges.push([start, start + len - 1])
    } else if (line.startsWith('+') && !line.startsWith('+++')) cur.added++
    else if (line.startsWith('-') && !line.startsWith('---')) cur.removed++
  }
  return files.filter((f) => f.path)
}

/** The default branch to compare with: origin's HEAD, else main or master. */
async function defaultBase(root: string): Promise<string | null> {
  const head = await git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
  if (head.code === 0 && head.stdout.trim()) return head.stdout.trim()
  for (const b of ['main', 'master', 'origin/main', 'origin/master']) if ((await git(root, ['rev-parse', '--verify', '--quiet', b])).code === 0) return b
  return null
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Score a change: a pull request (by number, with gh), or the current branch and uncommitted work against a base. */
export async function mergeConfidence(folder: string, opts: { base?: string; pr?: number; now?: number } = {}): Promise<MergeConfidence> {
  const root = await repoRoot(folder)
  if (!root) throw new Error('This folder is not in a git repository, so there is no change to score.')
  const now = opts.now ?? Date.now()
  const run = async (args: string[]) => {
    const r = await git(root, ['-c', 'core.quotepath=false', ...args], { timeoutMs: 60_000 })
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ') || `git ${args[0]} failed`)
    return r.stdout
  }

  let patch: string
  let subject: string
  let commits = 0
  let blameRef: string | null
  let mergeHead: string | null = null
  let pr: { statusCheckRollup?: { conclusion?: string; status?: string; state?: string; name?: string; context?: string }[]; reviewDecision?: string; reviews?: { state: string }[]; baseRefName?: string; commits?: unknown[]; mergeable?: string } | null = null
  if (opts.pr) {
    const n = String(opts.pr)
    pr = JSON.parse(await exec('gh', ['pr', 'view', n, '--json', 'baseRefName,commits,statusCheckRollup,reviewDecision,reviews,mergeable'], root))
    patch = await exec('gh', ['pr', 'diff', n], root)
    subject = `pull request #${n}`
    commits = pr?.commits?.length ?? 0
    const b = pr?.baseRefName
    blameRef = b && (await git(root, ['rev-parse', '--verify', '--quiet', `origin/${b}`])).code === 0 ? `origin/${b}` : b && (await git(root, ['rev-parse', '--verify', '--quiet', b])).code === 0 ? b : null
  } else {
    const base = opts.base?.trim() || (await defaultBase(root))
    if (base && !SAFE_REF.test(base)) throw new Error(`"${base}" is not a branch, tag or commit`)
    const hasHead = (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])).code === 0
    const mb = base && hasHead ? (await git(root, ['merge-base', base, 'HEAD'])).stdout.trim() || null : null
    blameRef = mb ?? (hasHead ? 'HEAD' : null)
    patch = blameRef ? await run(['diff', '--no-color', '--no-ext-diff', '-M', '-U0', blameRef]) : ''
    // Files git doesn't track yet are part of the change too.
    const untracked = (await run(['ls-files', '--others', '--exclude-standard'])).split('\n').map((s) => s.trim()).filter(Boolean)
    for (const f of untracked.slice(0, 500)) {
      const lines = (await git(root, ['diff', '--no-index', '--numstat', '--', '/dev/null', f])).stdout.trim().split(/\s+/)[0]
      patch += `\ndiff --git a/${f} b/${f}\nnew file mode 100644\n${'+\n'.repeat(Math.min(Number(lines) || 0, 100_000))}`
    }
    commits = mb ? Number((await run(['rev-list', '--count', `${mb}..HEAD`])).trim()) || 0 : 0
    subject = base ? `${base}...HEAD${patch.trim() ? ' with the uncommitted work' : ''}` : 'the uncommitted work'
    if (base && mb) mergeHead = base
  }

  const files = parsePatch(patch)
  const added = files.reduce((n, f) => n + f.added, 0)
  const removed = files.reduce((n, f) => n + f.removed, 0)
  const signals: MergeSignal[] = []
  const push = (s: MergeSignal) => signals.push(s)

  // Size and spread.
  const lines = added + removed
  push({
    key: 'size', label: 'Size',
    detail: `${plural(files.length, 'file')}, +${added} −${removed}${commits ? ` in ${plural(commits, 'commit')}` : ''}.`,
    penalty: lines > 1000 ? 20 : lines > 500 ? 10 : lines > 200 ? 5 : 0
  })
  const areas = new Set(files.map((f) => f.path.split('/').slice(0, f.path.split('/').length > 2 ? 2 : 1).join('/')))
  push({
    key: 'spread', label: 'Spread',
    detail: `Touches ${plural(areas.size, 'area')}${areas.size ? ` (${[...areas].slice(0, 6).join(', ')}${areas.size > 6 ? ', …' : ''})` : ''}.`,
    penalty: areas.size > 6 ? 8 : areas.size > 3 ? 4 : 0
  })

  // Legacy code: how old the lines it replaces are.
  const ages: number[] = []
  if (blameRef) {
    for (const f of files.filter((x) => !x.isNew && x.oldRanges.length && !DOC_FILE.test(x.path)).slice(0, 25)) {
      const ranges = f.oldRanges.slice(0, 40).flatMap(([a, b]) => ['-L', `${a},${Math.min(b, a + 199)}`])
      const r = await git(root, ['blame', '--line-porcelain', ...ranges, blameRef, '--', f.oldPath ?? f.path], { timeoutMs: 30_000 })
      if (r.code !== 0) continue
      for (const m of r.stdout.matchAll(/^author-time (\d+)$/gm)) ages.push((now - Number(m[1]) * 1000) / DAY)
    }
  }
  if (ages.length) {
    ages.sort((a, b) => a - b)
    const median = Math.round(ages[Math.floor(ages.length / 2)])
    const old = ages.filter((d) => d > 365).length / ages.length
    push({
      key: 'legacy', label: 'Legacy code',
      detail: `Replaces ${plural(ages.length, 'line')} last changed a median ${median} days ago; ${Math.round(old * 100)}% are over a year old.`,
      penalty: old > 0.5 ? 10 : old > 0.2 ? 5 : 0
    })
  } else push({ key: 'legacy', label: 'Legacy code', detail: 'Replaces no existing lines (new files, or only additions).', penalty: 0 })

  // Blast radius: other files that refer to the files it changes or deletes.
  const dependents = new Set<string>()
  const changed = new Set(files.map((f) => f.path))
  for (const f of files.filter((x) => !x.isNew && !DOC_FILE.test(x.path) && !TEST_FILE.test(x.path)).slice(0, 20)) {
    const parts = (f.oldPath ?? f.path).split('/')
    let stem = parts[parts.length - 1].replace(/\.[^.]+$/, '')
    if (/^(index|main|mod|__init__|init)$/i.test(stem) && parts.length > 1) stem = parts[parts.length - 2]
    if (stem.length < 4) continue
    const r = await git(root, ['grep', '-l', '-F', '-I', stem, '--', '.'], { timeoutMs: 20_000 })
    for (const p of r.stdout.split('\n').map((s) => s.trim()).filter(Boolean)) if (!changed.has(p) && !DOC_FILE.test(p)) dependents.add(p)
  }
  push({
    key: 'blast', label: 'Blast radius',
    detail: dependents.size ? `${plural(dependents.size, 'other file')} refer to the files it changes.` : 'No other files refer to the files it changes.',
    penalty: dependents.size > 30 ? 10 : dependents.size > 10 ? 5 : 0
  })

  // Tests against code.
  const code = files.filter((f) => !TEST_FILE.test(f.path) && !DOC_FILE.test(f.path)).reduce((n, f) => n + f.added + f.removed, 0)
  const tests = files.filter((f) => TEST_FILE.test(f.path)).reduce((n, f) => n + f.added + f.removed, 0)
  push({
    key: 'tests', label: 'Tests',
    detail: code ? `${tests} test lines for ${code} code lines changed.` : 'No code changed.',
    penalty: code > 20 && !tests ? 15 : code > 20 && tests / code < 0.2 ? 5 : 0
  })

  // CI status (pull requests only).
  if (pr) {
    const checks = pr.statusCheckRollup ?? []
    const state = (c: (typeof checks)[number]) => (c.conclusion || c.state || c.status || '').toUpperCase()
    const failed = checks.filter((c) => ['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED'].includes(state(c)))
    const pending = checks.filter((c) => ['PENDING', 'QUEUED', 'IN_PROGRESS', 'EXPECTED', 'WAITING', ''].includes(state(c)))
    push({
      key: 'ci', label: 'CI',
      detail: !checks.length ? 'No checks ran.' : failed.length ? `${plural(failed.length, 'check')} failed: ${failed.slice(0, 4).map((c) => c.name || c.context).join(', ')}.` : pending.length ? `${plural(pending.length, 'check')} still running.` : `All ${plural(checks.length, 'check')} passed.`,
      penalty: failed.length ? 25 : pending.length ? 5 : 0
    })
  } else push({ key: 'ci', label: 'CI', detail: 'Not a pull request, so there are no CI results; run the tests yourself.', penalty: 0 })

  // Risky areas.
  const risky = new Map<string, string>()
  for (const f of files) for (const [re, what] of RISKY) if (re.test(f.path) && !risky.has(what)) risky.set(what, f.path)
  push({
    key: 'risky', label: 'Risky areas',
    detail: risky.size ? `Changes ${[...risky].map(([what, p]) => `${what} (${p})`).join('; ')}.` : 'Touches no authentication, schema, dependency, CI, secret or payment files.',
    penalty: Math.min(15, risky.size * 5)
  })

  // Spec coverage: an as-built document that describes the change (Spec → Ship writes one per feature).
  const asBuiltInDiff = files.some((f) => /(^|\/)as-built\.md$/i.test(f.path))
  let described = asBuiltInDiff
  if (!described && code) {
    const docs = (await git(root, ['ls-files', '*as-built.md'])).stdout.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 50)
    const codeFiles = files.filter((f) => !TEST_FILE.test(f.path) && !DOC_FILE.test(f.path)).map((f) => f.path.split('/').pop()!)
    for (const d of docs) {
      const r = await git(root, ['grep', '-c', '-F', ...codeFiles.slice(0, 30).flatMap((c) => ['-e', c]), 'HEAD', '--', d])
      if (r.code === 0 && r.stdout.trim()) { described = true; break }
    }
  }
  push({
    key: 'spec', label: 'Spec coverage',
    detail: asBuiltInDiff ? 'Updates an as-built document describing what it builds.' : described ? 'An as-built document describes the files it changes.' : code ? 'No as-built document describes this change.' : 'No code changed.',
    penalty: !described && code > 100 ? 5 : 0
  })

  // Open review findings (pull requests only).
  if (pr) {
    const changes = (pr.reviews ?? []).filter((r) => r.state === 'CHANGES_REQUESTED').length
    const decision = pr.reviewDecision || ''
    push({
      key: 'review', label: 'Review',
      detail: decision === 'APPROVED' ? 'Approved.' : decision === 'CHANGES_REQUESTED' ? `Changes requested${changes ? ` in ${plural(changes, 'review')}` : ''}.` : (pr.reviews ?? []).length ? 'Reviewed, not approved yet.' : 'No reviews yet.',
      penalty: decision === 'CHANGES_REQUESTED' ? 15 : decision === 'APPROVED' ? 0 : 5
    })
  } else push({ key: 'review', label: 'Review', detail: 'No review on record; the agent reviews the change itself.', penalty: 0 })

  // Revertability: merge conflicts, deleted files and schema changes make it harder to back out.
  let conflicts: boolean | null = null
  if (pr?.mergeable) conflicts = pr.mergeable === 'CONFLICTING'
  else if (mergeHead) {
    const r = await git(root, ['merge-tree', '--write-tree', '--name-only', mergeHead, 'HEAD'])
    conflicts = r.code === 1 ? true : r.code === 0 ? false : null
  }
  const deleted = files.filter((f) => f.isDeleted).length
  const schema = files.some((f) => RISKY[1][0].test(f.path))
  const notes = [
    conflicts === true ? 'conflicts with the base' : conflicts === false ? 'merges cleanly' : null,
    deleted ? `deletes ${plural(deleted, 'file')}` : null,
    schema ? 'changes the schema (reverting the code won’t undo data changes)' : null
  ].filter(Boolean)
  push({
    key: 'revert', label: 'Revertability',
    detail: notes.length ? `${notes.join('; ')}.`.replace(/^./, (c) => c.toUpperCase()) : 'One revert backs it out.',
    penalty: (conflicts ? 10 : 0) + (schema ? 5 : 0) + (deleted > 5 ? 3 : 0)
  })

  const score = files.length ? Math.max(0, Math.min(100, 100 - signals.reduce((n, s) => n + s.penalty, 0))) : 100
  return { score, verdict: score >= 80 ? 'high' : score >= 60 ? 'medium' : 'low', subject, summary: { files: files.length, added, removed, commits }, signals }
}

/** The result as text for the agent: the score, then each signal with the points it cost. */
export function formatMergeConfidence(m: MergeConfidence): string {
  if (!m.summary.files) return `No changes in ${m.subject}, so there is nothing to score.`
  return [
    `Merge confidence for ${m.subject}: ${m.score}/100 (${m.verdict}).`,
    '',
    ...m.signals.map((s) => `- ${s.label}: ${s.detail}${s.penalty ? ` (−${s.penalty})` : ''}`),
    '',
    'This baseline comes from the numbers alone. Read the risky parts of the change before giving your own score.'
  ].join('\n')
}
