import type { SwatchTrace } from '@shared/swatches'
import type { PlanProposal, ToolTrace, UiBlock, UiMessage } from '@shared/types'

export type Part = { kind: 'text'; text: string } | { kind: 'steps'; blocks: UiBlock[] } | { kind: 'todos'; trace: ToolTrace } | { kind: 'run'; trace: ToolTrace } | { kind: 'plan'; plan: PlanProposal } | { kind: 'swatch'; swatch: SwatchTrace }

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
    const last = out.at(-1)
    if (last?.kind === 'steps') last.blocks.push(b)
    else out.push({ kind: 'steps', blocks: [b] })
  })
  return out
}

export const tracesOf = (m: Pick<UiMessage, 'blocks'>): ToolTrace[] => m.blocks.flatMap((b) => (b.type === 'tool' ? [b.trace] : []))

export function diffsOf(traces: ToolTrace[], path: string): string[] {
  return traces.flatMap((t) => t.changes ?? []).filter((c) => c.path === path && !c.undone).map((c) => c.diff)
}

export interface Turn {
  id: string
  user: UiMessage | null
  replies: UiMessage[]
}

export function turnsOf(messages: UiMessage[]): Turn[] {
  const out: Turn[] = []
  for (const m of messages) {
    if (m.archived) continue
    if (m.role === 'user' || !out.length) out.push({ id: m.id, user: m.role === 'user' ? m : null, replies: m.role === 'user' ? [] : [m] })
    else out.at(-1)!.replies.push(m)
  }
  return out
}

