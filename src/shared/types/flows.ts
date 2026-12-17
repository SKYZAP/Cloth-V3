/** The stages of Spec → Ship; `done` once the review is accepted. `spec` and `tickets` are only where older chats may
 * still be: Grill now writes the spec (and tickets, when the work splits). */
export type WorkflowStage = 'grill' | 'spec' | 'tickets' | 'build' | 'review' | 'done'
/** The stages every Spec → Ship change walks through, in order. */
export const FLOW_STAGES = ['grill', 'build', 'review'] as const satisfies readonly WorkflowStage[]
export type FlowStage = (typeof FLOW_STAGES)[number]
/** Where a stage sits in the flow, 0-based; an older chat's Spec or Tickets stage counts as Grill. */
export const flowIndex = (s: WorkflowStage): number => Math.max(0, FLOW_STAGES.indexOf((s === 'spec' || s === 'tickets' ? 'grill' : s) as FlowStage))

/** OpenSpec mode's steps, in order: the openspec CLI takes a change from proposal to a committed local branch on its own (a pull request only when asked). */
export type OpenSpecStep = 'setup' | 'propose' | 'validate' | 'apply' | 'verify' | 'archive' | 'ship' | 'done'
export const OPENSPEC_STEPS: Exclude<OpenSpecStep, 'done'>[] = ['setup', 'propose', 'validate', 'apply', 'verify', 'archive', 'ship']
export const OPENSPEC_STEP_LABEL: Record<OpenSpecStep, string> = { setup: 'Set up', propose: 'Propose', validate: 'Validate', apply: 'Apply', verify: 'Verify', archive: 'Archive', ship: 'Ship', done: 'Done' }

/** A chat in OpenSpec mode: where it is, the change it works on, and whether it waits for the person after the proposal. */
export interface OpenSpecRun {
  step: OpenSpecStep
  /** The change's folder name under openspec/changes (null until Propose names it). */
  change: string | null
  /** Stop after Propose and Validate for the person to read the proposal. */
  waitAfterPropose: boolean
  /** Waiting for the person to read the proposal (only with waitAfterPropose). */
  awaitingReview?: boolean
  /** The person has read the proposal; Apply may start. */
  proposalApproved?: boolean
  /** tasks.md progress, as last reported. */
  tasks?: { done: number; total: number } | null
  /** The pull request it opened, when the person asked for one. */
  pr?: string | null
  startedAt: number
}

/** What one `openspec_step` call reported, for its card in the chat. */
export interface OpenSpecStepReport {
  step: OpenSpecStep
  change: string | null
  summary: string
  tasks?: { done: number; total: number } | null
  pr?: string | null
}

/** A chat running Spec → Ship: grill, write the spec, cut tickets, build them, review against the spec. */
export interface SpecWorkflow {
  kind: 'spec-ship'
  stage: WorkflowStage
  /** The feature's folder name under docs/specs/, set once the spec is written. */
  slug: string | null
  /** Go on without waiting for the person when nothing needs them (on unless switched off): Build to Review, and a
   * review that leaves nothing to fix to Done. The spec always waits for their OK. */
  autoContinue?: boolean
  /** The commit the Build stage started from (git folders only): the review diffs against it. */
  base?: string
  /** Talking to a squad (shared/squads): each stage is led by its roles, on their model. */
  squadId?: string | null
}

/**
 * Where a review finding came from: the repo's standards (a read-only judgement), the spec (a criterion missing or
 * behaving wrongly), an adversary that broke the change, or the blast-radius check (what else the change could break).
 */
export type FindingAxis = 'standards' | 'spec' | 'break' | 'safety'
export const FINDING_AXES: FindingAxis[] = ['spec', 'break', 'safety', 'standards']

/** One review finding. */
export interface ReviewFinding {
  axis: FindingAxis
  /** The reviewer recommends fixing it before this ships (otherwise it's optional). */
  fix: boolean
  /** What is wrong, in one or two sentences (quoting the criterion on the spec axis). */
  title: string
  /** Where: a file and line, or a criterion. */
  where?: string
  /** How it was proven: the command that shows it, and what it printed against what was required. */
  proof?: { command: string; observed: string; expected?: string }
  /** fixed: the review amended it itself and the proof now passes. */
  status?: 'open' | 'fixed'
}

/** A finding that still needs the person: one to fix before shipping that the review didn't fix itself. */
export const openFix = (f: ReviewFinding): boolean => f.fix && f.status !== 'fixed'

/** One grilling round: the decisions that can be settled now, each with a recommended answer. */
export interface QuestionRound {
  round: number
  questions: { title: string; context?: string; recommendation: string }[]
  /** What was written down this round (glossary terms, decision records), for the card's footer. */
  recorded?: string
}

/** A stage that's finished and waits for the user's OK before the next one starts. */
export interface StageGate {
  stage: Exclude<WorkflowStage, 'done'>
  summary: string[]
  /** The review's findings (Review only). */
  findings?: ReviewFinding[]
  /** Review only: how many rounds of fixes the review made itself. */
  rounds?: number
  /** Review only: what a second reviewer (another model) flagged in the decisions and evidence, one line each. */
  attention?: string[]
  /** Files this stage wrote, relative to the workspace. */
  files?: string[]
}

/** A file a plan will add, change or remove, as a path relative to the chat's folder. */
export interface PlanFileChange {
  path: string
  change: 'add' | 'change' | 'remove'
}

export interface PlanProposal {
  title: string
  /** What the change achieves for the user, in a sentence or two. */
  goal?: string
  steps: string[]
  /** The files it will add, change or remove. */
  files?: PlanFileChange[]
  notes?: string
  /** A Mermaid stateDiagram-v2 of the states the change adds or touches, when it has any. */
  diagram?: string
  /** Its file in the plans folder (~/.cloth/plans), once saved. */
  file?: string
}
