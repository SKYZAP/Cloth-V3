import type { ToolTrace, UiBlock } from '@shared/types'
import { plural } from '@shared/text'

export type StepRow =
  | { kind: 'thinking'; key: string; text: string }
  | { kind: 'tool'; key: string; trace: ToolTrace }
  | { kind: 'explored'; key: string; traces: ToolTrace[] }

const READS = new Set(['read', 'read_file'])
const FOLDERS = new Set(['ls', 'list_dir'])
const SEARCHES = new Set(['grep', 'find', 'ast_grep', 'lsp', 'code_search'])
const explores = (t: ToolTrace) => t.status === 'ok' && (READS.has(t.name) || FOLDERS.has(t.name) || SEARCHES.has(t.name))

export function stepRows(blocks: UiBlock[], awaiting: Set<string> = new Set(), offset = 0): StepRow[] {
  const rows: StepRow[] = []
  let run: ToolTrace[] = []
  const flush = () => {
    if (run.length > 1) rows.push({ kind: 'explored', key: `explored:${run[0].id}`, traces: run })
    else if (run.length) rows.push({ kind: 'tool', key: run[0].id, trace: run[0] })
    run = []
  }
  blocks.forEach((b, i) => {
    if (b.type === 'tool' && explores(b.trace) && !awaiting.has(b.trace.id)) return void run.push(b.trace)
    flush()
    if (b.type === 'thinking') rows.push({ kind: 'thinking', key: `think:${offset + i}`, text: b.text })
    else if (b.type === 'tool') rows.push({ kind: 'tool', key: b.trace.id, trace: b.trace })
  })
  flush()
  return rows
}

export function exploredText(traces: ToolTrace[]): string {
  const files = new Set(traces.filter((t) => READS.has(t.name)).map((t) => String((t.args as { path?: unknown })?.path ?? t.id))).size
  const folders = traces.filter((t) => FOLDERS.has(t.name)).length
  const searches = traces.filter((t) => SEARCHES.has(t.name)).length
  return [files && plural(files, 'file'), folders && plural(folders, 'folder'), searches && plural(searches, 'search', 'searches')].filter(Boolean).join(', ')
}

export function thoughtLine(text: string): string {
  const first = text.split('\n').find((l) => l.trim()) ?? ''
  return first.replace(/^#+\s*/, '').replace(/\*\*(.+?)\*\*/g, '$1').trim()
}

export function argPairs(args: unknown): { name: string; value: string; long: boolean }[] {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return []
  return Object.entries(args as Record<string, unknown>)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([name, v]) => {
      const value = typeof v === 'string' ? v : JSON.stringify(v, null, typeof v === 'object' ? 2 : 0)
      return { name, value, long: value.length > 80 || value.includes('\n') }
    })
}

export interface ResultItem {
  id: string
  name: string
  note: string
}

const ITEM = /^\s*[-*]\s+(?:`([^`]+)`|\*\*([^*]+)\*\*)\s*(?::|–|—|-)\s*(.+)$/

export function resultItems(text: string): ResultItem[] {
  const items = text.split('\n').flatMap((line) => {
    const m = ITEM.exec(line)
    return m ? [{ id: m[1] ?? m[2], note: m[3].trim() }] : []
  })
  const other = text.split('\n').filter((l) => l.trim() && !ITEM.test(l)).length
  if (items.length < 2 || other > items.length) return []
  const short = items.map((x) => (x.id.startsWith('mcp__') ? x.id.split('__').slice(2).join('__') || x.id : x.id))
  const prefix = /^[a-z0-9]+_/i.exec(short[0])?.[0] ?? ''
  const shared = prefix && short.every((s) => s.startsWith(prefix) && s.length > prefix.length) ? prefix.length : 0
  return items.map((x, i) => ({ ...x, name: short[i].slice(shared) }))
}

const COLOURS = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g')
const BAD = /\b(FAIL(?:ED|URE)?|fail(?:ed|ure)?|[A-Za-z]*Error|error|fatal|Expected|Received|panic|not ok)\b|[✗✘×]/
const GOOD_COUNT = /\b0 (?:failed|failures|errors?)\b/i

export function outputParts(text: string, failed: boolean): { text: string; bad: boolean }[] {
  const parts: { text: string; bad: boolean }[] = []
  for (const line of text.replace(COLOURS, '').replace(/\n(?:[ \t]*\r?\n){2,}/g, '\n\n').split('\n')) {
    const bad = failed && BAD.test(line) && !GOOD_COUNT.test(line)
    const last = parts.at(-1)
    if (last && last.bad === bad) last.text += `\n${line}`
    else parts.push({ text: line, bad })
  }
  return parts
}
