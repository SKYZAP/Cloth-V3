import type { SwatchTrace } from '@shared/swatches'
import type { PlanProposal, QuestionRound, SpecWorkflow, StageGate, ToolTrace, UiBlock, UiMessage } from '@shared/types'
import { specFile } from '../../shared/specs'

export type Part = { kind: 'text'; text: string } | { kind: 'steps'; blocks: UiBlock[] } | { kind: 'todos'; trace: ToolTrace } | { kind: 'run'; trace: ToolTrace } | { kind: 'plan'; plan: PlanProposal } | { kind: 'swatch'; swatch: SwatchTrace } | { kind: 'round'; id: string; round: QuestionRound } | { kind: 'gate'; id: string; gate: StageGate }

const isRun = (t: ToolTrace) => t.name === 'task' || !!t.subagent
const isCard = (t: ToolTrace) => t.name === 'todo_write' || isRun(t)

export function partsOf(blocks: UiBlock[]): Part[] {
  const lastTodo = blocks.findLastIndex((b) => b.type === 'tool' && b.trace.name === 'todo_write')
  const out: Part[] = []
  blocks.forEach((b, i) => {
    if (b.type === 'text') return void (b.text.trim() && out.push({ kind: 'text', text: b.text }))
    if (b.type === 'tool' && isCard(b.trace)) {
      if (isRun(b.trace)) out.push({ kind: 'run', trace: b.trace })
      else if (i === lastTodo) out.push({ kind: 'todos', trace: b.trace })
      return
    }
    if (b.type === 'tool' && b.trace.plan && b.trace.status !== 'error') return void out.push({ kind: 'plan', plan: b.trace.plan })
    if (b.type === 'tool' && b.trace.swatch && b.trace.status !== 'error') return void out.push({ kind: 'swatch', swatch: b.trace.swatch })
    if (b.type === 'tool' && b.trace.status !== 'error') {
      const { id, questions, stageGate } = b.trace
      if (questions) return void out.push({ kind: 'round', id, round: questions })
      if (stageGate) return void out.push({ kind: 'gate', id, gate: stageGate })
    }
    const last = out.at(-1)
    if (last?.kind === 'steps') last.blocks.push(b)
    else out.push({ kind: 'steps', blocks: [b] })
  })
  return out
}

export const tracesOf = (m: Pick<UiMessage, 'blocks'>): ToolTrace[] => m.blocks.flatMap((b) => (b.type === 'tool' ? [b.trace] : []))

export const inProject = (traces: ToolTrace[]): ToolTrace[] => traces.filter((t) => !t.changes?.length || t.changes.some((c) => !specFile(c.path)))

export function diffsOf(traces: ToolTrace[], path: string): string[] {
  return traces.flatMap((t) => t.changes ?? []).filter((c) => c.path === path && !c.undone).map((c) => c.diff)
}

export interface Turn {
  id: string
  user: UiMessage | null
  replies: UiMessage[]
}

export function shownMessages(messages: UiMessage[], workflow: SpecWorkflow | null = null): UiMessage[] {
  const from = workflow ? messages.findIndex((m) => m.workflowStage === 'grill') : -1
  return messages.filter((m, i) => !m.archived || (from >= 0 && i >= from))
}

export function turnsOf(messages: UiMessage[], workflow: SpecWorkflow | null = null): Turn[] {
  const out: Turn[] = []
  for (const m of shownMessages(messages, workflow)) {
    if (m.role === 'user' || !out.length) out.push({ id: m.id, user: m.role === 'user' ? m : null, replies: m.role === 'user' ? [] : [m] })
    else out.at(-1)!.replies.push(m)
  }
  return out
}

