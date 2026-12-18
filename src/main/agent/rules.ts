import type { Counts } from '@shared/limits'
import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { parse, type NapiConfig } from '@ast-grep/napi'
import ignore, { type Ignore } from 'ignore'
import { parseAllDocuments } from 'yaml'
import { languageOf, resolveLanguage } from './ast'
import { absent, warn, warned } from '@shared/failures'

export const CODING_RULES = [
  '- Return early: handle errors and edge cases first with guard clauses instead of nesting if/else.',
  '- Name variables, functions and files in full words that say what they hold or do, not abbreviations.',
  '- Give important numbers a name: a constant or a config value, not a bare literal.',
  '- Add code to an existing file when one fits, and reuse existing config. Create a new file only for a separate concern, not for one small function.',
  "- Declare each variable where it's first used, as const where possible.",
  '- Make code explain itself. Comment only why something is done, never what the code does.'
].join('\n')

export const NOTE_FILES = ['AGENTS.md', 'CLAUDE.md', '.github/copilot-instructions.md']
const NOTE_LIMIT = 12_000

const RULE_CONFIGS = ['sgconfig.yml', join('.rules', 'ast-grep', 'sgconfig.yml')]
const MAX_RULE_FILES = 200
const MAX_CHECKED_FILES = 20
const MAX_REPORTED = 8

export function globalRulesDir(dataDir: string): string {
  return join(dataDir, 'rules')
}

export async function folderNotes(folder: string): Promise<string> {
  for (const file of NOTE_FILES) {
    const text = await readFile(join(folder, file), 'utf8').catch(absent(null))
    if (text === null || !text.trim()) continue
    const body = text.length > NOTE_LIMIT ? `${text.slice(0, NOTE_LIMIT)}\n… (truncated)` : text
    return `Project notes from ${file}:\n\n${body.trim()}`
  }
  return ''
}

export interface CodeRule {
  id: string
  lang: string
  severity: string
  message: string
  config: NapiConfig
  files: Ignore | null
  ignores: Ignore | null
}

export interface RuleViolation {
  rule: string
  severity: string
  message: string
  line: number
}

interface RuleDoc {
  id?: unknown
  language?: unknown
  severity?: unknown
  message?: unknown
  rule?: unknown
  constraints?: unknown
  utils?: unknown
  files?: unknown
  ignores?: unknown
}

const cache = new Map<string, { mtimeMs: number; rules: CodeRule[] }>()

const globs = (value: unknown) => (Array.isArray(value) && value.length ? ignore().add(value.map(String)) : null)

function parseRuleFile(text: string, source: string): CodeRule[] {
  const rules: CodeRule[] = []
  for (const doc of parseAllDocuments(text)) {
    const r = (doc.toJS() ?? {}) as RuleDoc
    if (!r.rule || typeof r.rule !== 'object' || r.severity === 'off') continue
    let lang: string | null
    try {
      lang = resolveLanguage(typeof r.language === 'string' ? r.language : undefined)
    } catch {
      continue
    }
    if (!lang) continue
    rules.push({
      id: typeof r.id === 'string' ? r.id : source,
      lang,
      severity: typeof r.severity === 'string' ? r.severity : 'hint',
      message: typeof r.message === 'string' ? r.message.trim() : '',
      config: { rule: r.rule, ...(r.constraints ? { constraints: r.constraints } : {}), ...(r.utils ? { utils: r.utils } : {}) } as NapiConfig,
      files: globs(r.files),
      ignores: globs(r.ignores)
    })
  }
  return rules
}

async function rulesIn(file: string): Promise<CodeRule[]> {
  const info = await stat(file)
  const hit = cache.get(file)
  if (hit && hit.mtimeMs === info.mtimeMs) return hit.rules
  const rules = parseRuleFile(await readFile(file, 'utf8'), file)
  cache.set(file, { mtimeMs: info.mtimeMs, rules })
  return rules
}

async function ruleFilesIn(dir: string, out: string[] = []): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(absent([]))
  for (const e of entries) {
    if (out.length >= MAX_RULE_FILES) break
    const abs = join(dir, e.name)
    if (e.isDirectory()) await ruleFilesIn(abs, out)
    else if (e.isFile() && ['.yml', '.yaml'].includes(extname(e.name).toLowerCase())) out.push(abs)
  }
  return out
}

async function projectRuleDirs(root: string): Promise<string[]> {
  const dirs: string[] = []
  for (const name of RULE_CONFIGS) {
    const config = join(root, name)
    const text = await readFile(config, 'utf8').catch(absent(null))
    if (text === null) continue
    const ruleDirs = (parseAllDocuments(text)[0]?.toJS() as { ruleDirs?: unknown } | null)?.ruleDirs
    if (Array.isArray(ruleDirs)) dirs.push(...ruleDirs.map((d) => join(dirname(config), String(d))))
  }
  return dirs
}

export async function loadRules(root: string, globalDir: string | null): Promise<CodeRule[]> {
  const dirs = [...(globalDir ? [globalDir] : []), ...(await projectRuleDirs(root))]
  const files = (await Promise.all(dirs.map((d) => ruleFilesIn(d)))).flat()
  const loaded = await Promise.all(files.map((f) => rulesIn(f).catch(warned('reading a rules file', []))))
  return loaded.flat()
}

export function checkRules(rel: string, source: string, rules: CodeRule[]): RuleViolation[] {
  return matchRules(rel, source, rules).map(({ violation }) => violation)
}

function matchRules(rel: string, source: string, rules: CodeRule[]): { violation: RuleViolation; text: string }[] {
  const lang = languageOf(rel)
  const applicable = rules.filter((r) => r.lang === lang && (!r.files || r.files.ignores(rel)) && !r.ignores?.ignores(rel))
  if (!lang || !applicable.length) return []
  const root = parse(lang, source).root()
  const found: { violation: RuleViolation; text: string }[] = []
  for (const r of applicable) {
    try {
      for (const node of root.findAll(r.config)) found.push({ violation: { rule: r.id, severity: r.severity, message: r.message, line: node.range().start.line + 1 }, text: node.text() })
    } catch (err) {
      warn(`checking the rule ${r.id}`, err)
    }
  }
  const lines = source.split(/\r?\n/)
  return found.filter(({ violation: v }) => !ignored(lines[v.line - 2], v.rule) && !ignored(lines[v.line - 1], v.rule)).sort((a, b) => a.violation.line - b.violation.line)
}

const IGNORE = /ast-grep-ignore(?::\s*([\w\s,/-]+))?/

function ignored(line: string | undefined, rule: string): boolean {
  const m = line ? IGNORE.exec(line) : null
  if (!m) return false
  return !m[1] || m[1].split(',').map((r) => r.trim()).includes(rule)
}

export interface ChangedFile {
  rel: string
  before: string | null
  after: string | null
}

export interface ChangeProblems {
  added: { rel: string; violation: RuleViolation }[]
  before: Counts
  after: Counts
  ignoresAdded: string[]
}

function tally(counts: Counts, rel: string, found: { violation: RuleViolation }[]): void {
  for (const { violation } of found) {
    counts[violation.rule] ??= {}
    counts[violation.rule][rel] = (counts[violation.rule][rel] ?? 0) + 1
  }
}

const ignoreLines = (text: string | null) => (text ?? '').split(/\r?\n/).map((l, i) => ({ line: i + 1, text: l.trim() })).filter((l) => IGNORE.test(l.text))

export function changeProblems(files: ChangedFile[], rules: CodeRule[]): ChangeProblems {
  const before: Counts = {}
  const after: Counts = {}
  const existing = new Map<string, number>()
  const now: { rel: string; violation: RuleViolation; text: string }[] = []
  const ignoresAdded: string[] = []
  for (const f of files) {
    const was = f.before === null ? [] : matchRules(f.rel, f.before, rules)
    const is = f.after === null ? [] : matchRules(f.rel, f.after, rules)
    tally(before, f.rel, was)
    tally(after, f.rel, is)
    for (const { violation, text } of was) existing.set(`${violation.rule}\0${text}`, (existing.get(`${violation.rule}\0${text}`) ?? 0) + 1)
    now.push(...is.map((m) => ({ ...m, rel: f.rel })))
    const old = new Set(ignoreLines(f.before).map((l) => l.text))
    ignoresAdded.push(...ignoreLines(f.after).filter((l) => !old.has(l.text)).map((l) => `${f.rel}:${l.line}`))
  }
  const added: ChangeProblems['added'] = []
  for (const { rel, violation, text } of now) {
    const key = `${violation.rule}\0${text}`
    const left = existing.get(key) ?? 0
    if (left > 0) existing.set(key, left - 1)
    else added.push({ rel, violation })
  }
  return { added, before, after, ignoresAdded }
}

export function newViolations(rel: string, before: string | null, after: string, rules: CodeRule[]): RuleViolation[] {
  const existing = new Map<string, number>()
  for (const { violation, text } of before === null ? [] : matchRules(rel, before, rules)) {
    const key = `${violation.rule}\0${text}`
    existing.set(key, (existing.get(key) ?? 0) + 1)
  }
  const introduced: RuleViolation[] = []
  for (const { violation, text } of matchRules(rel, after, rules)) {
    const key = `${violation.rule}\0${text}`
    const left = existing.get(key) ?? 0
    if (left > 0) existing.set(key, left - 1)
    else introduced.push(violation)
  }
  return introduced
}

export function formatViolations(rel: string, items: RuleViolation[], max = MAX_REPORTED): string {
  const shown = items.slice(0, max).map((v) => `- ${rel}:${v.line} [${v.rule}, ${v.severity}] ${v.message}`)
  const more = items.length > max ? [`- …and ${items.length - max} more`] : []
  return [`${rel}: ${items.length} coding rule ${items.length === 1 ? 'violation' : 'violations'}`, ...shown, ...more].join('\n')
}

export async function ruleNotes(root: string, globalDir: string | null, files: { rel: string; before?: string | null; after: string }[]): Promise<string[]> {
  const rules = await loadRules(root, globalDir)
  if (!rules.length) return []
  const notes: string[] = []
  for (const f of files.slice(0, MAX_CHECKED_FILES)) {
    const found = newViolations(f.rel, f.before ?? null, f.after, rules)
    if (found.length) notes.push(`Coding rule violations after this change (fix them unless the user wants otherwise) — ${formatViolations(f.rel, found)}`)
  }
  return notes
}
