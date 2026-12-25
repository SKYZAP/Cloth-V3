import type { RagHit, ToolTrace, UiBlock, UiMessage } from '@shared/types'
import type { SwatchFormat } from '@shared/swatches'
import { changedFiles, type ChangedFile } from './activity'

export interface MadeItem {
  key: string
  kind: 'swatch' | 'plan'
  title: string
  id?: string
  file?: string
  format?: SwatchFormat
}

export interface CheckItem {
  key: string
  label: string
  state: 'running' | 'passed' | 'failed' | 'stale'
  detail: string
}

export interface SourceItem {
  key: string
  title: string
  kind: 'document' | 'page'
  source: string
}

export interface ChatOverview {
  files: ChangedFile[]
  added: number
  removed: number
  made: MadeItem[]
  checks: CheckItem[]
  sources: SourceItem[]
}

type CheckKind = 'Tests' | 'Types' | 'Lint'

const RUN = String.raw`(?:(?:npx|pnpx|bunx|uvx|uv run|poetry run|(?:npm|pnpm|yarn|bun)(?: exec)?)\s+(?:--?\S+\s+)*)?`
const SCRIPT = String.raw`(?:npm|pnpm|yarn|bun)\s+(?:run\s+|run-script\s+)?`
const KINDS: [CheckKind, RegExp][] = [
  ['Tests', new RegExp(`^(?:${SCRIPT}(?:t|tst|test)(?::\\S+)?(?=\\s|$)|${RUN}(?:vitest|jest|mocha|ava|pytest|rspec|phpunit)(?=\\s|$)|(?:go|cargo|dotnet|deno|mix|mvn|swift)\\s+test(?=\\s|$)|(?:\\./)?gradlew?\\s+test(?=\\s|$)|python3?\\s+-m\\s+(?:pytest|unittest)(?=\\s|$)|node\\s+--test(?=\\s|$))`)],
  ['Types', new RegExp(`^(?:${SCRIPT}(?:typecheck|type-check|check-types|types|tsc)(?=\\s|$)|${RUN}(?:tsc|vue-tsc|mypy|pyright)(?=\\s|$)|cargo\\s+check(?=\\s|$)|go\\s+vet(?=\\s|$))`)],
  ['Lint', new RegExp(`^(?:${SCRIPT}lint(?::\\S+)?(?=\\s|$)|${RUN}(?:eslint|biome|oxlint|ruff|golangci-lint)(?=\\s|$)|cargo\\s+clippy(?=\\s|$))`)]
]

export function checkKinds(command: string): CheckKind[] {
  const found = new Set<CheckKind>()
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    const words = part.trim().replace(/^(?:\w+=\S*\s+)+/, '')
    for (const [kind, re] of KINDS) if (re.test(words)) found.add(kind)
  }
  return KINDS.map(([kind]) => kind).filter((k) => found.has(k))
}

const TEST_LINE = /^\s*(?:tests?:?\s|=+\s*\d|\d+\s+(?:passed|failed|passing|failing)|ℹ\s+(?:pass|fail)|# (?:pass|fail)|test result:)/i

function counted(result: string, word: 'pass' | 'fail'): number {
  let n = 0
  for (const line of result.split('\n')) {
    if (!TEST_LINE.test(line)) continue
    const m = new RegExp(`(\\d+)\\s+${word}(?:ed|ing)\\b`, 'i').exec(line) ?? new RegExp(`\\b${word}\\s+(\\d+)`, 'i').exec(line)
    if (m) n = Number(m[1])
  }
  return n
}

function outcome(kinds: CheckKind[], trace: ToolTrace): Pick<CheckItem, 'state' | 'detail'> {
  if (trace.status === 'running') return { state: 'running', detail: 'Running' }
  const text = trace.result
  const failed = kinds.includes('Tests') ? counted(text, 'fail') : 0
  const errors = kinds.includes('Types') ? (text.match(/\berror TS\d+/g)?.length ?? 0) : 0
  if (failed) return { state: 'failed', detail: `${failed} failed` }
  if (errors) return { state: 'failed', detail: errors === 1 ? '1 error' : `${errors} errors` }
  if (trace.status === 'error') return { state: 'failed', detail: 'Failed' }
  if (kinds.length > 1) return { state: 'passed', detail: 'Passed' }
  if (kinds[0] === 'Types') return { state: 'passed', detail: 'No errors' }
  const passed = kinds[0] === 'Tests' ? counted(text, 'pass') : 0
  return { state: 'passed', detail: passed ? `${passed} passed` : 'Passed' }
}

const joined = (kinds: CheckKind[]) => kinds.map((k, i) => (i ? k.toLowerCase() : k)).join(kinds.length > 2 ? ', ' : ' and ')

function tracesIn(blocks: UiBlock[]): ToolTrace[] {
  return blocks.flatMap((b) => (b.type === 'tool' ? [b.trace, ...(b.trace.subagent && !b.trace.changes?.length ? tracesIn(b.trace.subagent.blocks) : [])] : []))
}

function checksOf(traces: ToolTrace[]): CheckItem[] {
  const latest = new Map<CheckKind, CheckItem>()
  for (const t of traces) {
    if (t.changes?.some((c) => !c.undone)) for (const c of latest.values()) if (c.state === 'passed') Object.assign(c, { state: 'stale', detail: 'Changed since' })
    if (t.name !== 'bash' && t.name !== 'powershell') continue
    const kinds = checkKinds(String((t.args as { command?: unknown } | null)?.command ?? ''))
    if (!kinds.length) continue
    const check: CheckItem = { key: t.id, label: joined(kinds), ...outcome(kinds, t) }
    for (const k of kinds) latest.set(k, check)
  }
  return [...new Set(KINDS.flatMap(([k]) => latest.get(k) ?? []))]
}

const CITATION = /\[(\d{1,2})\](?!\()/g

export function citedHits(blocks: { block: UiBlock; refs: RagHit[] }[]): { hit: RagHit; n: number }[] {
  const seen = new Map<string, { hit: RagHit; n: number }>()
  for (const { block, refs } of blocks) {
    if (block.type !== 'text' || !refs.length) continue
    for (const m of block.text.matchAll(CITATION)) {
      const n = Number(m[1])
      const hit = refs[n - 1]
      if (hit && !seen.has(hit.chunkId)) seen.set(hit.chunkId, { hit, n })
    }
  }
  return [...seen.values()]
}

export function withRefs(blocks: UiBlock[]): { block: UiBlock; refs: RagHit[] }[] {
  let refs: RagHit[] = []
  return blocks.map((block) => {
    if (block.type === 'tool' && block.trace.references.length) refs = block.trace.references
    return { block, refs }
  })
}

const isUrl = (s: string) => /^https?:\/\//.test(s)

function sourcesOf(messages: UiMessage[]): SourceItem[] {
  const out = new Map<string, SourceItem>()
  const add = (source: string, key: string, title: string) => out.set(isUrl(source) ? source : key, { key, title: title || source, kind: isUrl(source) ? 'page' : 'document', source })
  for (const m of messages) {
    if (m.role !== 'assistant') continue
    for (const t of tracesIn(m.blocks)) {
      const url = String((t.args as { url?: unknown } | null)?.url ?? '')
      if (t.name === 'web_fetch' && t.status === 'ok' && isUrl(url)) add(url, url, /^# (.+)\n/.exec(t.result)?.[1]?.trim() ?? '')
    }
    for (const { hit } of citedHits(withRefs(m.blocks))) add(hit.source, hit.docId, hit.title)
  }
  return [...out.values()].reverse()
}

function madeOf(traces: ToolTrace[]): MadeItem[] {
  const out = new Map<string, MadeItem>()
  const put = (item: MadeItem) => {
    out.delete(item.key)
    out.set(item.key, item)
  }
  for (const t of traces) {
    if (t.status === 'error') continue
    if (t.swatch) put({ key: `swatch:${t.swatch.id}`, kind: 'swatch', title: t.swatch.title || 'Swatch', id: t.swatch.id, format: t.swatch.format })
    if (t.plan) put({ key: `plan:${t.plan.file ?? t.id}`, kind: 'plan', title: t.plan.title || 'Plan', file: t.plan.file })
  }
  return [...out.values()].reverse()
}

export function chatOverview(messages: UiMessage[]): ChatOverview {
  const traces = messages.flatMap((m) => (m.role === 'assistant' ? tracesIn(m.blocks) : []))
  const { files } = changedFiles(traces)
  const kept = files.filter((f) => !f.undone)
  return {
    files: kept,
    added: kept.reduce((n, f) => n + f.added, 0),
    removed: kept.reduce((n, f) => n + f.removed, 0),
    made: madeOf(traces),
    checks: checksOf(traces),
    sources: sourcesOf(messages)
  }
}
