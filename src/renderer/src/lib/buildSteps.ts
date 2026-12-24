import type { SpecWorkflow } from '@shared/types'
import { FLOW_STAGES, flowIndex } from '@shared/types'

export interface BuildStep {
  id: (typeof FLOW_STAGES)[number]
  label: string
  state: 'done' | 'now' | 'next'
  note: string
}

const LABEL = { grill: 'Spec', build: 'Build', review: 'Review' } as const

export function buildSteps(flow: Pick<SpecWorkflow, 'stage' | 'autoContinue'>, running: boolean, specReady: boolean): BuildStep[] {
  const at = flow.stage === 'done' ? FLOW_STAGES.length : flowIndex(flow.stage)
  const alone = flow.autoContinue !== false
  return FLOW_STAGES.map((id, i) => {
    const state = i < at ? 'done' : i === at ? 'now' : 'next'
    const note =
      state === 'done'
        ? id === 'grill'
          ? 'You approved it'
          : 'Done'
        : state === 'now'
          ? running
            ? 'Working on it'
            : id === 'grill' && !specReady
              ? 'Needs your answer'
              : 'Needs your OK'
          : id === 'build'
            ? 'Starts when you approve'
            : alone
              ? 'Runs by itself'
              : 'Starts when you approve the build'
    return { id, label: LABEL[id], state, note }
  })
}
