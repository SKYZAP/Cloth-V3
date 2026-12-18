import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { CodeChecks } from '@shared/formatters'
import { absent, errorMessage } from '@shared/failures'
import { LIMITS_PATH, lowered, overLimits, parseLimits, serializeLimits, SIZE_RULE, type Counts, type LimitsFile } from '@shared/limits'
import { git } from '../panel/git'
import { checkProblems, type Runner } from './formatters'
import { languageOf } from './ast'
import { changeProblems, formatViolations, loadRules, type ChangedFile, type RuleViolation } from './rules'

export interface GateOptions {
  root: string
  base: string
  rulesDir: string | null
  checks: { checks: CodeChecks; toolsDir: string | null } | null
  run?: Runner
  signal?: AbortSignal
}

export interface GateResult {
  refusal: string | null
  problems: string[]
  ignoresAdded: string[]
  notes: string[]
}

const BLOCKING = new Set(['warning', 'error'])

async function lines(root: string, args: string[]): Promise<string[]> {
  const r = await git(root, args)
  if (r.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim() || r.stdout.trim()}`)
  return r.stdout.split('\n').map((l) => l.trim()).filter(Boolean)
}

async function atBase(root: string, base: string, rel: string): Promise<string | null> {
  const r = await git(root, ['show', `${base}:./${rel}`])
  return r.code === 0 ? r.stdout : null
}

export async function changedFiles(root: string, base: string): Promise<string[]> {
  const files = [...(await lines(root, ['diff', '--name-only', '--relative', base])), ...(await lines(root, ['ls-files', '--others', '--exclude-standard']))]
  return [...new Set(files)].filter((f) => f !== LIMITS_PATH)
}

function sizes(files: ChangedFile[]): { before: Counts; after: Counts } {
  const count = (text: string | null) => (text === null ? 0 : text.split(/\r?\n/).length - (text.endsWith('\n') ? 1 : 0))
  const before: Counts = { [SIZE_RULE]: {} }
  const after: Counts = { [SIZE_RULE]: {} }
  for (const f of files.filter((x) => languageOf(x.rel))) {
    before[SIZE_RULE][f.rel] = count(f.before)
    after[SIZE_RULE][f.rel] = count(f.after)
  }
  return { before, after }
}

function readBaseLimits(text: string | null, notes: string[]): LimitsFile {
  try {
    return parseLimits(text)
  } catch (err) {
    notes.push(`${LIMITS_PATH} could not be read (${errorMessage(err)}), so no limits applied.`)
    return parseLimits(null)
  }
}

const byFile = (added: { rel: string; violation: RuleViolation }[]) => {
  const out = new Map<string, RuleViolation[]>()
  for (const { rel, violation } of added) out.set(rel, [...(out.get(rel) ?? []), violation])
  return out
}

export async function runGate(o: GateOptions): Promise<GateResult> {
  const notes: string[] = []
  const touched = await changedFiles(o.root, o.base)
  const files: ChangedFile[] = await Promise.all(
    touched.map(async (rel) => ({ rel, before: await atBase(o.root, o.base, rel), after: await readFile(join(o.root, rel), 'utf8').catch(absent(null)) }))
  )
  const rules = await loadRules(o.root, o.rulesDir)
  const found = changeProblems(files, rules)
  const size = sizes(files)
  const counted = new Set(rules.filter((r) => !BLOCKING.has(r.severity)).map((r) => r.id))
  const only = (c: Counts): Counts => Object.fromEntries(Object.entries(c).filter(([rule]) => counted.has(rule)))
  const before = { ...only(found.before), ...size.before }
  const after = { ...only(found.after), ...size.after }

  const limitsAtBase = await atBase(o.root, o.base, LIMITS_PATH)
  const limits = readBaseLimits(limitsAtBase, notes)
  const problems: string[] = []
  for (const [rel, list] of byFile(found.added.filter((a) => BLOCKING.has(a.violation.severity)))) problems.push(formatViolations(rel, list))
  for (const over of overLimits(limits, before, after, touched)) {
    problems.push(`${over.file}: ${over.rule} ${over.rule === SIZE_RULE ? `is ${over.count} lines` : `has ${over.count}`}, over its limit of ${over.limit} (${LIMITS_PATH}, which only goes down).`)
  }
  if (o.checks) {
    const existing = touched.map((rel) => join(o.root, rel)).filter((abs) => existsSync(abs))
    const checked = await checkProblems(o.root, existing, o.checks.checks, { toolsDir: o.checks.toolsDir, run: o.run, signal: o.signal })
    problems.push(...checked.problems)
    notes.push(...checked.notes)
  }
  const limitsFile = join(o.root, LIMITS_PATH)
  const current = await readFile(limitsFile, 'utf8').catch(absent(null))
  const next = lowered(limits, before, after, touched)
  const passed = serializeLimits(next)
  const target = problems.length ? limitsAtBase : limitsAtBase !== null || Object.values(next.limits).some((f) => Object.keys(f).length) ? passed : null
  if (current !== null && current !== limitsAtBase && current !== passed) notes.push(`${LIMITS_PATH} was changed during this stage, so Cloth put it back. Only people raise limits.`)
  if (target !== null && current !== target) {
    await mkdir(dirname(limitsFile), { recursive: true })
    await writeFile(limitsFile, target)
  }
  const refusal = problems.length
    ? [
        'This stage cannot finish yet: the change adds problems.',
        ...problems,
        'Fix these and call finish_stage again. If one must stay, mark it with `// ast-grep-ignore: <rule>` and say why in the summary.',
        ...notes
      ].join('\n\n')
    : null
  return { refusal, problems, ignoresAdded: found.ignoresAdded, notes }
}
