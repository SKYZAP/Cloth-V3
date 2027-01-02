import type { ChatSession, SpecWorkflow, ToolTrace, UiMessage } from '@shared/types'
import { FLOW_STAGES, flowIndex } from '@shared/types'
import { STAGE_LABEL, stageMark } from '../../../renderer/src/lib/stageGate'
import { buildStrip, type Strip } from '../../../renderer/src/lib/strip'

export const flowOf = (chat: ChatSession | null): SpecWorkflow | null => (chat?.workflow && chat.workflow.stage !== 'done' ? chat.workflow : null)

export const openCard = (traces: ToolTrace[]): string | null => traces.findLast((t) => t.questions || t.stageGate)?.id ?? null

export function stageLine(message: UiMessage): string | null {
  const stage = message.workflowStage
  if (!stage) return null
  const { text, isIdea } = stageMark(message)
  if (isIdea) return null
  return [stage === 'grill' ? '' : text, STAGE_LABEL[stage], stage === 'done' ? '' : `step ${flowIndex(stage) + 1} of ${FLOW_STAGES.length}`].filter(Boolean).join(' · ')
}

export function wayIn(text: string): { name: 'plan' | 'build'; rest: string } | null {
  const m = /^\s*\/(plan|build)(?:\s+([\s\S]*))?$/i.exec(text)
  return m ? { name: m[1].toLowerCase() as 'plan' | 'build', rest: (m[2] ?? '').trim() } : null
}

export const progressOf = (flow: SpecWorkflow | null, messages: UiMessage[], running: boolean, autonomous: boolean): Strip =>
  buildStrip({ mode: 'spec', running, messages, approvals: [], questions: [], plan: null, workflow: flow, openspec: null, bar: null, finished: null, toReview: 0, container: null, now: '', autonomous })
