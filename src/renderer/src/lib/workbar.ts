import { accessLabel, type AgentAccess } from '@shared/access'
import type { SubagentActivity, SubagentRun, TodoItem, ToolTrace, UiBlock, UiMessage } from '@shared/types'
import { agentCost } from './agentCost'

export type RunStatus = 'running' | 'done' | 'failed'

export interface RunInfo {
  id: string
  cardId: string
  name: string
  named: boolean
  role: SubagentRun['role']
  access?: SubagentRun['access']
  tierName?: string
  model?: string
  description: string
  status: RunStatus
  outcome?: SubagentRun['outcome']
  cost: number
  tokensIn: number
  tokensOut: number
  step?: number
  stepText?: string
  current?: SubagentActivity
  files: string[]
}

export const runCardId = (traceId: string) => `run-${traceId}`

export const runAccess = (run: Pick<SubagentRun, 'role' | 'access'>): AgentAccess => run.access ?? (run.role === 'scout' ? 'reader' : 'operator')

export const runName = (run: Pick<SubagentRun, 'agent' | 'role' | 'access'>): string => run.agent ?? (run.role === 'verifier' ? 'Verifier' : accessLabel(runAccess(run)))

const ABOUT: Record<AgentAccess, string> = {
  reader: 'Reads the project and the web to find things out; it can’t change anything.',
  writer: 'Edits files (in its own copy of the project when it is a git repository, merged back when it finishes); it can’t run commands.',
  operator: 'Edits files and runs commands (in its own copy of the project when it is a git repository, merged back when it finishes).'
}

export const runAbout = (run: Pick<SubagentRun, 'agent' | 'role' | 'access' | 'tierName'>): string =>
  [run.role === 'verifier' ? 'Checks the work by running it, in a throwaway copy, and reports only what it proved.' : ABOUT[runAccess(run)], run.tierName ? `Reasoning: ${run.tierName}.` : '']
    .filter(Boolean)
    .join(' ')

export const shortfall = (r: RunInfo): string | null => (r.outcome === 'partial' ? 'Partly done' : r.outcome === 'blocked' ? 'Blocked' : null)

function runInfo(trace: ToolTrace, run: SubagentRun, cardId: string): RunInfo {
  const status: RunStatus = trace.status === 'error' ? 'failed' : run.running || trace.status === 'running' ? 'running' : 'done'
  return {
    id: trace.id,
    cardId,
    name: runName(run),
    named: !!run.agent,
    role: run.role,
    access: run.access,
    tierName: run.tierName,
    model: run.model,
    description: run.description,
    status,
    outcome: status === 'done' ? run.outcome : undefined,
    cost: run.usage?.cost ?? 0,
    tokensIn: (run.usage?.input ?? 0) + (run.usage?.cached ?? 0),
    tokensOut: run.usage?.output ?? 0,
    step: run.step,
    stepText: run.stepText,
    current: status === 'running' ? run.current : undefined,
    files: run.files ?? []
  }
}

export function collectRuns(blocks: UiBlock[], cardId?: string): RunInfo[] {
  const out: RunInfo[] = []
  for (const b of blocks) {
    if (b.type !== 'tool' || !b.trace.subagent) continue
    const card = cardId ?? b.trace.id
    out.push(runInfo(b.trace, b.trace.subagent, card))
    out.push(...collectRuns(b.trace.subagent.blocks, card))
  }
  return out
}

function todosIn(blocks: UiBlock[]): TodoItem[] | null {
  for (let j = blocks.length - 1; j >= 0; j--) {
    const b = blocks[j]
    if (b.type === 'tool' && b.trace.name === 'todo_write' && b.trace.status !== 'error') {
      const list = (b.trace.args as { todos?: unknown })?.todos
      return Array.isArray(list) ? list.filter((t): t is TodoItem => !!t && typeof (t as TodoItem).content === 'string') : []
    }
  }
  return null
}

export function currentTurn(messages: UiMessage[]): UiMessage | null {
  const last = messages.at(-1)
  return last && last.role === 'assistant' && !last.archived ? last : null
}

export type StepStatus = TodoItem['status'] | 'failed'

export interface BarRow {
  key: string
  n?: number
  text: string
  status: StepStatus
  run?: RunInfo
  runs: number
}

export interface WorkBar {
  mode: 'todos' | 'agents'
  current: string | null
  done: number
  total: number
  runCount: number
  cost: number
  rows: BarRow[]
  progress: { completed: number; inProgress: number; rest: number }
}

function turnTodos(messages: UiMessage[], turn: UiMessage, runs: RunInfo[]): TodoItem[] | null {
  const own = todosIn(turn.blocks)
  if (own) return own.length ? own : null
  if (!runs.some((r) => r.step !== undefined)) return null
  for (let i = messages.length - 2; i >= 0; i--) {
    const m = messages[i]
    if (m.archived) break
    const t = todosIn(m.blocks)
    if (t) return t.length ? t : null
  }
  return null
}

const runStatusToStep = (s: RunStatus): StepStatus => (s === 'running' ? 'in_progress' : s === 'done' ? 'completed' : 'failed')

export function buildWorkBar(messages: UiMessage[]): WorkBar | null {
  const turn = currentTurn(messages)
  if (!turn) return null
  const runs = collectRuns(turn.blocks)
  const todos = turnTodos(messages, turn, runs)
  if (!todos && !runs.length) return null
  const cost = (turn.usage?.cost ?? 0) + agentCost(turn)

  if (todos) {
    const rows: BarRow[] = todos.map((t, i) => {
      const n = i + 1
      const mine = runs.filter((r) => r.step === n)
      return { key: `step-${n}`, n, text: t.content, status: t.status, run: mine.at(-1), runs: mine.length }
    })
    const completed = todos.filter((t) => t.status === 'completed').length
    const inProgress = todos.filter((t) => t.status === 'in_progress').length
    const current = todos.find((t) => t.status === 'in_progress') ?? todos.find((t) => t.status === 'pending')
    return {
      mode: 'todos',
      current: current?.content ?? null,
      done: completed,
      total: todos.length,
      runCount: runs.length,
      cost,
      rows,
      progress: { completed, inProgress, rest: todos.length - completed - inProgress }
    }
  }

  const rows: BarRow[] = runs.map((r) => ({ key: r.id, text: r.description, status: runStatusToStep(r.status), run: r, runs: 1 }))
  const completed = runs.filter((r) => r.status === 'done').length
  const inProgress = runs.filter((r) => r.status === 'running').length
  return {
    mode: 'agents',
    current: null,
    done: completed,
    total: runs.length,
    runCount: runs.length,
    cost,
    rows,
    progress: { completed, inProgress, rest: runs.length - completed - inProgress }
  }
}

export type SegmentStatus = 'completed' | 'in_progress' | 'pending' | 'failed'

export function barSegments(bar: Pick<WorkBar, 'rows'>): SegmentStatus[] {
  return bar.rows.map((r) => (r.status === 'in_progress' ? 'in_progress' : r.status === 'pending' ? 'pending' : r.status === 'failed' ? 'failed' : 'completed'))
}

export function chatAgents(messages: UiMessage[]): { runs: RunInfo[]; cost: number } {
  const runs = messages.flatMap((m) => (m.role === 'assistant' ? collectRuns(m.blocks) : []))
  return { runs: runs.reverse(), cost: runs.reduce((sum, r) => sum + r.cost, 0) }
}
