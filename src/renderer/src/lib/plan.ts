import type { PlanProposal, UiMessage } from '@shared/types'
import { planStatus } from './permissions'

type Turn = Pick<UiMessage, 'role' | 'blocks' | 'archived' | 'planApproval'>

const planIn = (m: Turn): PlanProposal | null => {
  if (m.role !== 'assistant') return null
  for (const b of [...m.blocks].reverse()) if (b.type === 'tool' && b.trace.plan && b.trace.status !== 'error') return b.trace.plan
  return null
}

export interface OpenPlan {
  plan: PlanProposal
  changed: number[]
  updated: boolean
}

export function openPlanOf(messages: Turn[], running: boolean): OpenPlan | null {
  const at = messages.length - 1
  const last = messages[at]
  if (!last || last.archived) return null
  const plan = planIn(last)
  if (!plan || planStatus(messages, at, running) !== 'open') return null
  let previous: PlanProposal | null = null
  for (let i = at - 1; i >= 0 && !previous; i--) {
    if (messages[i].planApproval || messages[i].archived) break
    previous = planIn(messages[i])
  }
  return { plan, changed: previous ? changedSteps(previous, plan) : [], updated: !!previous }
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

export function changedSteps(before: Pick<PlanProposal, 'steps'>, after: Pick<PlanProposal, 'steps'>): number[] {
  const old = new Set(before.steps.map(flat))
  return after.steps.flatMap((s, i) => (old.has(flat(s)) ? [] : [i]))
}

export function splitStep(step: string): { title: string; detail: string } {
  const text = step.replace(/\*\*/g, '').trim()
  const m = /^(.{3,90}?)(?::\s+|\s+[–—]\s+|\.\s+|\n+)(\S[\s\S]*)$/.exec(text)
  return m ? { title: m[1].trim(), detail: m[2].trim() } : { title: text, detail: '' }
}
