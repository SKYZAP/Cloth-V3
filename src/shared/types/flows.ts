export type WorkflowStage = 'grill' | 'spec' | 'tickets' | 'build' | 'review' | 'done'
export const FLOW_STAGES = ['grill', 'build', 'review'] as const satisfies readonly WorkflowStage[]
export type FlowStage = (typeof FLOW_STAGES)[number]
export const flowIndex = (s: WorkflowStage): number => Math.max(0, FLOW_STAGES.indexOf((s === 'spec' || s === 'tickets' ? 'grill' : s) as FlowStage))

export type OpenSpecStep = 'setup' | 'propose' | 'validate' | 'apply' | 'verify' | 'archive' | 'ship' | 'done'
export const OPENSPEC_STEPS: Exclude<OpenSpecStep, 'done'>[] = ['setup', 'propose', 'validate', 'apply', 'verify', 'archive', 'ship']
export const OPENSPEC_STEP_LABEL: Record<OpenSpecStep, string> = { setup: 'Set up', propose: 'Propose', validate: 'Validate', apply: 'Apply', verify: 'Verify', archive: 'Archive', ship: 'Ship', done: 'Done' }

export interface OpenSpecRun {
  step: OpenSpecStep
  change: string | null
  waitAfterPropose: boolean
  awaitingReview?: boolean
  proposalApproved?: boolean
  tasks?: { done: number; total: number } | null
  pr?: string | null
  startedAt: number
}

export interface OpenSpecStepReport {
  step: OpenSpecStep
  change: string | null
  summary: string
  tasks?: { done: number; total: number } | null
  pr?: string | null
}

export interface SpecWorkflow {
  kind: 'spec-ship'
  stage: WorkflowStage
  slug: string | null
  autoContinue?: boolean
  base?: string
  squadId?: string | null
  refusals?: number
}

export type FindingAxis = 'standards' | 'spec' | 'break' | 'safety'
export const FINDING_AXES: FindingAxis[] = ['spec', 'break', 'safety', 'standards']

export interface ReviewFinding {
  axis: FindingAxis
  fix: boolean
  title: string
  where?: string
  proof?: { command: string; observed: string; expected?: string }
  status?: 'open' | 'fixed'
}

export const openFix = (f: ReviewFinding): boolean => f.fix && f.status !== 'fixed'

export interface QuestionRound {
  round: number
  questions: { title: string; context?: string; recommendation: string }[]
  recorded?: string
}

export interface StageGate {
  stage: Exclude<WorkflowStage, 'done'>
  summary: string[]
  findings?: ReviewFinding[]
  rounds?: number
  attention?: string[]
  files?: string[]
  problems?: string[]
  ignores?: string[]
}

export interface PlanFileChange {
  path: string
  change: 'add' | 'change' | 'remove'
}

export interface PlanProposal {
  title: string
  goal?: string
  steps: string[]
  files?: PlanFileChange[]
  notes?: string
  diagram?: string
  file?: string
}
