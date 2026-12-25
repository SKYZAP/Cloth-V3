import type { BuildFolder, OpenSpecRun, PlanFile, PlanFileChange, SpecWorkflow } from '@shared/types'
import { FLOW_STAGES, OPENSPEC_STEP_LABEL, OPENSPEC_STEPS, flowIndex } from '@shared/types'
import { ticketStatus, type Ticket } from '@shared/tickets'

export type ItemKind = 'plan' | 'build' | 'change' | 'spec'
export interface ItemRef {
  kind: ItemKind
  id: string
}
export interface PlanItem extends ItemRef {
  name: string
  at: number | null
  done: number
  total: number
  finished: boolean
}

export type WorkStatus = 'done' | 'doing' | 'ready' | 'waiting'
export interface Check {
  text: string
  met: boolean
}
export interface WorkRow {
  id: string
  title: string
  status: WorkStatus
  waitsFor: string[]
  checks: Check[]
  body: string
}
export interface Progress {
  done: number
  doing: number
  total: number
}

export const HERE = ''
export const refKey = (r: ItemRef) => `${r.kind}:${r.id}`

export function humanName(slug: string): string {
  const words = slug
    .replace(/\.md$/i, '')
    .replace(/^\d{4}-\d{2}-\d{2}-/, '')
    .replace(/[-_]+/g, ' ')
    .trim()
  return words ? words[0].toUpperCase() + words.slice(1) : slug
}

const plain = (s: string) =>
  s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .trim()

function readChecks(lines: string[]): Check[] {
  const out: Check[] = []
  let open = false
  for (const line of lines) {
    const box = /^\s*[-*+]\s*\[( |x|X)\]\s*(.*)$/.exec(line)
    if (box) {
      out.push({ text: plain(box[2]), met: box[1] !== ' ' })
      open = true
    } else if (open && /^\s{2,}\S/.test(line) && !/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) {
      out[out.length - 1].text += ` ${plain(line)}`
    } else open = false
  }
  return out
}

export const checksOf = (text: string): Check[] => readChecks(text.split(/\r?\n/))

export function splitTitle(text: string): { title: string | null; body: string } {
  const m = /^\s*#\s+(.+?)\s*#*\s*(?:\r?\n|$)/.exec(text)
  return m ? { title: plain(m[1]), body: text.slice(m[0].length).trim() } : { title: null, body: text.trim() }
}

export function ticketRows(tickets: Ticket[], active: ReadonlySet<string>, finished: ReadonlySet<string>, built = false): WorkRow[] {
  const sorted = [...tickets].sort((a, b) => a.n.localeCompare(b.n, undefined, { numeric: true }))
  const state = new Map(sorted.map((t) => [t.n, built ? 'done' : ticketStatus(t, active, finished)]))
  return sorted.map((t) => {
    const waitsFor = sorted.filter((o) => t.blockedBy.includes(o.n) && state.get(o.n) !== 'done').map((o) => o.title)
    const own = state.get(t.n)
    return {
      id: t.path,
      title: t.title,
      status: own === 'todo' ? (waitsFor.length ? 'waiting' : 'ready') : (own as WorkStatus),
      waitsFor,
      checks: checksOf(t.text),
      body: splitTitle(t.text).body
    }
  })
}

const statusOf = (checks: Check[]): WorkStatus => (checks.every((c) => c.met) ? 'done' : checks.some((c) => c.met) ? 'doing' : 'ready')

export function taskRows(text: string): WorkRow[] {
  const sections: { title: string; lines: string[] }[] = [{ title: '', lines: [] }]
  for (const line of text.split(/\r?\n/)) {
    const head = /^#{2,6}\s+(?:\d+(?:\.\d+)*[.)]?\s+)?(.+?)\s*$/.exec(line)
    if (head) sections.push({ title: plain(head[1]), lines: [] })
    else sections[sections.length - 1].lines.push(line)
  }
  const unnumbered = (c: Check): Check => ({ ...c, text: c.text.replace(/^\d+(?:\.\d+)*[.)]?\s+/, '') })
  const found = sections.map((s) => ({ title: s.title, checks: readChecks(s.lines).map(unnumbered) })).filter((s) => s.checks.length)
  const row = (id: string, title: string, checks: Check[], status = statusOf(checks)): WorkRow => ({ id, title, status, waitsFor: [], checks, body: '' })
  if (found.length > 1 && found.every((s) => s.title)) return found.map((s, i) => row(`${i}`, s.title, s.checks))
  return found.flatMap((s) => s.checks).map((c, i) => row(`${i}`, c.text, [], c.met ? 'done' : 'ready'))
}

export function taskProgress(rows: WorkRow[], grouped = true): Progress {
  const units = grouped ? rows.flatMap((r) => (r.checks.length ? r.checks.map((c) => (c.met ? 'done' : 'ready')) : [r.status])) : rows.map((r) => r.status)
  return { done: units.filter((s) => s === 'done').length, doing: units.filter((s) => s === 'doing').length, total: units.length }
}

function stepRows(names: string[], at: number): WorkRow[] {
  return names.map((title, i) => ({ id: title, title, status: i < at ? 'done' : i === at ? 'doing' : 'waiting', waitsFor: i > at ? [names[i - 1]] : [], checks: [], body: '' }))
}

const FLOW_NAMES = ['Write the spec', 'Build it', 'Review it']

export const buildSteps = (w: Pick<SpecWorkflow, 'stage'>): WorkRow[] => stepRows(FLOW_NAMES, w.stage === 'done' ? FLOW_STAGES.length : flowIndex(w.stage))

export const openspecSteps = (run: Pick<OpenSpecRun, 'step'>): WorkRow[] =>
  stepRows(
    OPENSPEC_STEPS.map((s) => OPENSPEC_STEP_LABEL[s]),
    run.step === 'done' ? OPENSPEC_STEPS.length : OPENSPEC_STEPS.indexOf(run.step)
  )

export function currentStep(rows: WorkRow[], steps: WorkRow[]): string | null {
  const doing = rows.find((r) => r.status === 'doing') ?? steps.find((r) => r.status === 'doing')
  return doing?.title ?? null
}

export interface OpenSpecLists {
  changes: PlanItem[]
  specs: PlanItem[]
}

function listIn(raw: unknown, key: string): Record<string, unknown>[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : null
  return Array.isArray(list) ? list.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []
}

export function openspecItems(raw: { changes: unknown; specs: unknown }): OpenSpecLists {
  const changes = listIn(raw.changes, 'changes').flatMap((c): PlanItem[] => {
    if (typeof c.name !== 'string') return []
    const total = Number(c.totalTasks) || 0
    const done = Number(c.completedTasks) || 0
    return [{ kind: 'change', id: c.name, name: humanName(c.name), at: Date.parse(String(c.lastModified ?? '')) || null, done, total, finished: total > 0 && done === total }]
  })
  const specs = listIn(raw.specs, 'specs').flatMap((s): PlanItem[] => {
    const id = s.id ?? s.name
    return typeof id === 'string' ? [{ kind: 'spec', id, name: humanName(id), at: null, done: 0, total: 0, finished: false }] : []
  })
  return { changes, specs }
}

export const planItem = (p: PlanFile): PlanItem => ({ kind: 'plan', id: p.file, name: p.title, at: p.createdAt, done: 0, total: 0, finished: false })
export const buildItem = (b: BuildFolder): PlanItem => ({
  kind: 'build',
  id: b.slug,
  name: b.title ?? humanName(b.slug),
  at: b.at,
  done: b.done,
  total: b.total,
  finished: b.built || (b.total > 0 && b.done === b.total)
})

export function chatItem(chat: { id: string; workflow?: SpecWorkflow | null; openspec?: OpenSpecRun | null }, plans: PlanFile[]): ItemRef | null {
  if (chat.openspec && chat.openspec.step !== 'done') return { kind: 'change', id: HERE }
  if (chat.workflow && chat.workflow.stage !== 'done') return { kind: 'build', id: HERE }
  const plan = plans.find((p) => p.chatId === chat.id)
  if (plan) return { kind: 'plan', id: plan.file }
  return chat.workflow ? { kind: 'build', id: HERE } : null
}

export interface ItemGroup {
  name: string
  items: PlanItem[]
  more: number
}
export const GROUP_SIZE = 3

export function groupItems(groups: { name: string; items: PlanItem[] }[], query: string, open: ReadonlySet<string>): ItemGroup[] {
  const q = query.trim().toLowerCase()
  return groups
    .map((g) => {
      const found = q ? g.items.filter((i) => i.name.toLowerCase().includes(q)) : g.items
      const cut = !q && !open.has(g.name) && found.length > GROUP_SIZE + 1
      return { name: g.name, items: cut ? found.slice(0, GROUP_SIZE) : found, more: cut ? found.length - GROUP_SIZE : 0 }
    })
    .filter((g) => g.items.length)
}

export interface PlanDoc {
  goal: string
  steps: string[]
  files: PlanFileChange[]
  rest: string
}

const FILE_CHANGE: Record<string, PlanFileChange['change']> = { add: 'add', change: 'change', remove: 'remove' }

function readSteps(text: string): string[] | null {
  const steps: string[] = []
  for (const line of text.trim().split(/\r?\n/)) {
    const next = /^(\d+)\.\s+(.*)$/.exec(line)
    if (next && Number(next[1]) === steps.length + 1) steps.push(next[2])
    else if (steps.length) steps[steps.length - 1] += `\n${line}`
    else return null
  }
  return steps.length ? steps.map((s) => s.trim()) : null
}

function readFiles(text: string): PlanFileChange[] | null {
  const out: PlanFileChange[] = []
  for (const line of text.trim().split(/\r?\n/)) {
    const m = /^[-*]\s+(add|change|remove)\s+`([^`]+)`\s*$/i.exec(line)
    if (!m) return null
    out.push({ change: FILE_CHANGE[m[1].toLowerCase()], path: m[2] })
  }
  return out
}

export function readPlanDoc(text: string): PlanDoc {
  const parts = splitTitle(text).body.split(/^(?=##\s)/m)
  const doc: PlanDoc = { goal: '', steps: [], files: [], rest: '' }
  const rest: string[] = []
  for (const part of parts) {
    const head = /^##\s+(.+?)\s*(?:\r?\n|$)/.exec(part)
    const body = head ? part.slice(head[0].length) : part
    const steps = head && /^steps$/i.test(head[1]) && !doc.steps.length ? readSteps(body) : null
    const files = head && /^files$/i.test(head[1]) && !doc.files.length ? readFiles(body) : null
    if (steps) doc.steps = steps
    else if (files) doc.files = files
    else if (!head) doc.goal = part.trim()
    else rest.push(part.trim())
  }
  doc.rest = rest.join('\n\n')
  return doc
}

export interface Term {
  term: string
  meaning: string
}

export function readTerms(text: string): Term[] {
  const out: Term[] = []
  let open = false
  for (const line of text.split(/\r?\n/)) {
    const t = /^\s*(?:[-*+]\s+)?\*\*(.+?)\*\*\s*[:–—-]?\s*(.*)$/.exec(line)
    if (t) {
      out.push({ term: t[1].replace(/\s*:$/, '').trim(), meaning: plain(t[2]) })
      open = true
    } else if (!line.trim() || /^\s*#/.test(line)) open = open && !out[out.length - 1].meaning && !/^\s*#/.test(line)
    else if (/^\s*(?:[-*+]\s+)?_?avoid_?\b/i.test(line)) open = false
    else if (open) out[out.length - 1].meaning = `${out[out.length - 1].meaning} ${plain(line)}`.trim()
  }
  return out.filter((t) => t.meaning)
}

export function decisionOf(path: string, text: string): { title: string; body: string } {
  const { title, body } = splitTitle(text)
  const name = humanName((path.split('/').pop() ?? path).replace(/^\d+-/, ''))
  return {
    title: title?.replace(/^(?:(?:ADR|decision)[\s#-]*)?\d+\s*[:.–—-]\s*/i, '') || name,
    body: body.replace(/^\s*spec:\s*\S*docs\/specs\/\S+\s*$/gim, '').trim()
  }
}
