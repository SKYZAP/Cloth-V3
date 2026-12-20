import { isMcpTool, type SubagentRun, type TodoItem, type ToolTrace, type UiBlock, type UiMessage } from '@shared/types'

export type TurnItem = { kind: 'block'; i: number } | { kind: 'group'; key: string; indices: number[] } | { kind: 'run'; key: string; plan: RunPlan }

export function todosOf(args: unknown): TodoItem[] {
  const list = (args as { todos?: unknown })?.todos
  return Array.isArray(list) ? list.filter((t): t is TodoItem => !!t && typeof (t as TodoItem).content === 'string') : []
}

export interface RunStep {
  text: string
  status: TodoItem['status']
  indices: number[]
}

export interface RunPlan {
  steps: RunStep[]
  at: number
  claimed: Set<number>
}

const stepBlock = (b: UiBlock): boolean => b.type === 'thinking' || (b.type === 'tool' && b.trace.name !== 'todo_write' && (!ownCard(b.trace) || b.trace.name === 'ask_user' || !!b.trace.subagent || b.trace.name === 'task'))

export function planRun(blocks: UiBlock[], lastTodoIdx: number): RunPlan | null {
  if (lastTodoIdx < 0) return null
  const last = blocks[lastTodoIdx]
  const final = last?.type === 'tool' ? todosOf(last.trace.args) : []
  if (final.length < 2) return null
  const steps: RunStep[] = final.map((t) => ({ text: t.content, status: t.status, indices: [] }))
  const claimed = new Set<number>()
  let at = -1
  let current: number | null = null
  blocks.forEach((b, i) => {
    if (b.type === 'tool' && b.trace.name === 'todo_write') {
      if (at < 0) at = i
      claimed.add(i)
      const list = todosOf(b.trace.args)
      let k = list.findIndex((t) => t.status === 'in_progress')
      if (k < 0) k = list.findIndex((t) => t.status !== 'completed')
      if (k < 0) current = null
      else {
        const byText = final.findIndex((t) => t.content === list[k].content)
        current = byText >= 0 ? byText : k < steps.length ? k : null
      }
      return
    }
    if (at < 0 || current === null || !stepBlock(b)) return
    steps[current].indices.push(i)
    claimed.add(i)
  })
  return { steps, at, claimed }
}

export const currentStep = (plan: RunPlan): number => {
  const k = plan.steps.findIndex((s) => s.status === 'in_progress')
  return k >= 0 ? k : plan.steps.findIndex((s) => s.status !== 'completed')
}

export const ownCard = (t: ToolTrace): boolean => t.name === 'todo_write' || t.name === 'generate_image' || t.name === 'ask_user' || t.name === 'task' || !!t.subagent || !!t.plan || !!t.questions || !!t.stageGate || !!t.openspecStep || !!t.swatch

export function groupTurn(blocks: UiBlock[], lastTodoIdx: number, plan: RunPlan | null = planRun(blocks, lastTodoIdx)): TurnItem[] {
  const out: TurnItem[] = []
  let run: number[] = []
  const flush = () => {
    if (run.length) {
      const first = blocks[run[0]]
      out.push({ kind: 'group', key: first.type === 'tool' ? first.trace.id : `think:${run[0]}`, indices: run })
    }
    run = []
  }
  blocks.forEach((b, i) => {
    if (plan && i === plan.at) {
      flush()
      out.push({ kind: 'run', key: b.type === 'tool' ? `run:${b.trace.id}` : `run:${i}`, plan })
      return
    }
    if (plan?.claimed.has(i)) return
    if (b.type === 'tool' && b.trace.name === 'todo_write' && i !== lastTodoIdx) return
    if (b.type === 'thinking' || (b.type === 'tool' && !ownCard(b.trace))) return void run.push(i)
    flush()
    out.push({ kind: 'block', i })
  })
  flush()
  return out
}

export interface ChangedFile {
  path: string
  added: number
  removed: number
  undone: boolean
}

export function changedFiles(traces: ToolTrace[]): { files: ChangedFile[]; added: number; removed: number; undoable: string[] } {
  const byPath = new Map<string, ChangedFile>()
  for (const t of traces)
    for (const c of t.changes ?? []) {
      const f = byPath.get(c.path) ?? { path: c.path, added: 0, removed: 0, undone: true }
      f.added += c.added
      f.removed += c.removed
      f.undone &&= !!c.undone
      byPath.set(c.path, f)
    }
  const files = [...byPath.values()]
  const undoable = traces.filter((t) => (t.changes ?? []).length > 0 && !(t.changes ?? []).every((c) => c.undone)).map((t) => t.id).reverse()
  return { files, added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0), undoable }
}

export function spanMs(traces: Pick<ToolTrace, 'startedAt' | 'endedAt' | 'durationMs'>[]): number {
  let start = Infinity
  let end = -Infinity
  for (const t of traces) {
    if (t.startedAt) start = Math.min(start, t.startedAt)
    const done = t.endedAt ?? (t.startedAt && t.durationMs != null ? t.startedAt + t.durationMs : undefined)
    if (done) end = Math.max(end, done)
  }
  const tools = traces.reduce((n, t) => n + (t.durationMs ?? 0), 0)
  return end > start ? Math.max(end - start, tools) : tools
}

export function activityStats(traces: ToolTrace[]): { ms: number; added: number; removed: number; changed: boolean; failed: number } {
  const changes = traces.flatMap((t) => t.changes ?? [])
  return {
    ms: spanMs(traces),
    added: changes.reduce((n, c) => n + c.added, 0),
    removed: changes.reduce((n, c) => n + c.removed, 0),
    changed: changes.length > 0,
    failed: traces.filter((t) => t.status === 'error').length
  }
}

export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

export const runStepCount = (run: Pick<SubagentRun, 'blocks'>): number => run.blocks.filter((b) => b.type === 'tool').length

export type RunNow = { kind: 'queued' } | { kind: 'thinking' } | { kind: 'tool'; trace: ToolTrace }

export function runNow(blocks: UiBlock[]): RunNow {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i]
    if (b.type === 'tool') return { kind: 'tool', trace: b.trace }
    if (b.type === 'thinking') return { kind: 'thinking' }
  }
  return { kind: 'queued' }
}

export function recentSteps(blocks: UiBlock[], n: number, all = false): { steps: UiBlock[]; earlier: number; offset: number } {
  const steps = blocks.filter((b) => b.type === 'tool' || b.type === 'thinking')
  if (all || steps.length <= n) return { steps, earlier: 0, offset: 0 }
  const offset = steps.length - n
  return { steps: steps.slice(-n), earlier: steps.slice(0, offset).filter((b) => b.type === 'tool').length, offset }
}

export function runToolIds(blocks: UiBlock[]): string[] {
  return blocks.flatMap((b) => (b.type === 'tool' ? [b.trace.id, ...(b.trace.subagent ? runToolIds(b.trace.subagent.blocks) : [])] : []))
}

export type RunState = 'running' | 'done' | 'partial' | 'blocked' | 'failed'

export function runState(trace: Pick<ToolTrace, 'status'> & { subagent?: Pick<SubagentRun, 'running' | 'outcome'> }): RunState {
  if (trace.status === 'error') return 'failed'
  if (trace.subagent?.running || trace.status === 'running') return 'running'
  const o = trace.subagent?.outcome
  return o === 'partial' ? 'partial' : o === 'blocked' ? 'blocked' : 'done'
}

export function olderSwatchTraces(messages: UiMessage[]): Set<string> {
  const latest = new Map<string, string>()
  const older = new Set<string>()
  for (const m of messages)
    for (const b of m.blocks) {
      if (b.type !== 'tool' || !b.trace.swatch || b.trace.status === 'error') continue
      const prev = latest.get(b.trace.swatch.id)
      if (prev) older.add(prev)
      latest.set(b.trace.swatch.id, b.trace.id)
    }
  return older
}

export interface BackgroundTask {
  id: string
  label: string
  status: ToolTrace['status']
  hasRun: boolean
}

export function backgroundTasks(messages: UiMessage[]): BackgroundTask[] {
  const out: BackgroundTask[] = []
  for (const m of messages) {
    if (m.role !== 'assistant') continue
    for (const b of m.blocks) {
      if (b.type !== 'tool' || b.trace.name === 'todo_write' || isMcpTool(b.trace.name)) continue
      out.push({ id: b.trace.id, label: b.trace.subagent?.description || b.trace.name, status: b.trace.status, hasRun: !!b.trace.subagent })
    }
  }
  return out.reverse()
}
