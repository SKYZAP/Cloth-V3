import { flowIndex, type OpenSpecRun, type PendingApproval, type PendingQuestion, type SpecWorkflow, type ToolTrace, type UiMessage } from '@shared/types'
import { plural } from '@shared/text'
import { activityStats, changedFiles } from './activity'
import type { ChatMode } from './permissions'
import { currentTurn, type WorkBar } from './workbar'

export type StripTone = 'idle' | 'work' | 'ask' | 'done'
export type StripAction = 'request' | 'changes' | 'plan' | 'apply' | 'agree' | null

export interface StripStep {
  key: string
  text: string
  status: 'done' | 'now' | 'next' | 'failed'
  you?: boolean
}

export interface Strip {
  tone: StripTone
  title: string
  detail: string
  steps: StripStep[]
  progress: number | null
  action: StripAction
  oneStep?: boolean
  halted?: boolean
}

export interface Finished {
  ms: number
  error?: string
  failed?: boolean
}

export interface StripInput {
  mode: ChatMode
  running: boolean
  messages: UiMessage[]
  approvals: PendingApproval[]
  questions: PendingQuestion[]
  plan: { title: string; steps: number } | null
  workflow: SpecWorkflow | null
  openspec: OpenSpecRun | null
  bar: WorkBar | null
  finished: Finished | null
  toReview: number
  container: { waiting: number } | null
  now: string
  autonomous?: boolean
}

export const finishedOf = (end: { error?: string; failed?: boolean }, ms: number): Finished => ({ ms, ...(end.error ? { error: end.error } : {}), ...(end.failed ? { failed: true } : {}) })

const APPROVE = 'You approve it'
const APPLY = 'You apply it'

export function traces(messages: UiMessage[]): ToolTrace[] {
  const turn = currentTurn(messages)
  return turn ? turn.blocks.flatMap((b) => (b.type === 'tool' ? [b.trace] : [])) : []
}

export function runningFor(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function took(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  return s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 60)} min`
}

export function approvalText(a: PendingApproval): string {
  if (a.risks?.length) return a.risks.map((r) => r.title).join(', ')
  if (a.kind === 'command') return `Run ${(a.command ?? '').split('\n')[0]}`
  if (a.kind === 'tool' && a.tool) return `Use ${a.tool.name} from ${a.tool.server}`
  if (a.kind === 'computer') return 'Use your computer'
  return `Change ${a.path ?? 'a file'}`
}

function lookedAt(list: ToolTrace[]): string {
  const paths = new Set(list.filter((t) => ['read', 'read_file'].includes(t.name)).map((t) => String((t.args as { path?: unknown } | null)?.path ?? '')).filter(Boolean))
  return paths.size > 1 ? `Looked at ${plural(paths.size, 'file')}` : ''
}

function specSteps(input: StripInput, waiting: boolean): StripStep[] {
  const { workflow, container } = input
  const at = workflow ? (workflow.stage === 'done' ? 3 : flowIndex(workflow.stage)) : -1
  const applied = !!workflow && workflow.stage === 'done' && !container?.waiting
  const status = (i: number): StripStep['status'] => (at > i ? 'done' : at === i ? 'now' : 'next')
  const steps: StripStep[] = [
    { key: 'spec', text: workflow ? 'Spec' : 'Write the spec', status: at === 0 && waiting ? 'done' : status(0) },
    ...(input.autonomous && !waiting ? [] : [{ key: 'approve', text: APPROVE, status: at > 0 ? ('done' as const) : at === 0 && waiting ? ('now' as const) : ('next' as const), you: true }]),
    { key: 'build', text: 'Build', status: status(1) },
    { key: 'review', text: 'Review', status: status(2) }
  ]
  if (container) steps.push({ key: 'apply', text: APPLY, status: applied ? 'done' : at === 3 ? 'now' : 'next', you: true })
  return steps
}

function openspecSteps(run: OpenSpecRun): StripStep[] {
  const at = run.step === 'done' ? 3 : ['archive', 'ship'].includes(run.step) ? 2 : ['apply', 'verify'].includes(run.step) ? 1 : 0
  return ['Proposal', 'Build', 'Commit'].map((text, i) => ({ key: text, text, status: at > i ? 'done' : at === i ? 'now' : 'next' }))
}

const share = (steps: StripStep[]) => (steps.length ? steps.filter((s) => s.status === 'done').length / steps.length : null)

function todoSteps(bar: WorkBar): StripStep[] {
  return bar.rows.map((r) => ({
    key: r.key,
    text: r.text,
    status: r.status === 'completed' ? 'done' : r.status === 'in_progress' ? 'now' : r.status === 'failed' ? 'failed' : 'next'
  }))
}

function stageSteps(input: StripInput): StripStep[] {
  if (input.openspec && input.openspec.step !== 'done') return openspecSteps(input.openspec)
  if (input.mode === 'spec' || input.mode === 'squads') return specSteps(input, false)
  return []
}

export function waitingGate(messages: UiMessage[], workflow: SpecWorkflow | null | undefined, running: boolean): 'spec' | 'build' | 'review' | null {
  if (running || !workflow || workflow.stage === 'done') return null
  const gate = traces(messages).findLast((t) => t.stageGate && t.status !== 'error')?.stageGate
  if (!gate || gate.problems?.length) return null
  return flowIndex(workflow.stage) === 0 ? 'spec' : workflow.stage === 'review' ? 'review' : 'build'
}

const GATE_TITLE = { spec: 'Spec ready for you', build: 'Build ready for you', review: 'Review ready for you' }

const base = (tone: StripTone, title: string, detail = '', extra: Partial<Strip> = {}): Strip => ({ tone, title, detail, steps: [], progress: null, action: null, ...extra })

export function buildStrip(input: StripInput): Strip {
  const { approvals, questions, running, workflow, openspec, plan, bar, finished, container, mode } = input
  const flow = workflow && workflow.stage !== 'done' ? workflow : null
  const list = traces(input.messages)

  if (approvals.length) return base('ask', 'Needs your OK', approvals.length > 1 ? `${approvalText(approvals[0])}, and ${approvals.length - 1} more` : approvalText(approvals[0]), { action: 'request' })
  if (questions.length) return base('ask', 'Has a question', questions[0].question, { action: 'request' })

  if (running) {
    const steps = stageSteps(input)
    const count = bar?.mode === 'todos' ? `${bar.done} of ${bar.total}` : bar ? plural(bar.runCount, 'agent') : ''
    if (steps.length) return base('work', input.now || 'Working', flow || openspec ? [bar?.current ?? '', count].filter(Boolean).join(' · ') : '', { steps, progress: share(steps) })
    const todos = bar?.mode === 'todos' ? todoSteps(bar) : []
    if (todos.some((s) => s.status === 'now')) return base('work', input.now || 'Working', '', { steps: todos, oneStep: true })
    return base('work', input.now || 'Working', todos.length ? `${count} done` : count || lookedAt(list))
  }

  if (plan) return base('ask', 'Plan ready', `${plan.title}, ${plural(plan.steps, 'step')}`, { action: 'plan' })

  if (openspec && openspec.step !== 'done') {
    const steps = openspecSteps(openspec)
    if (openspec.awaitingReview) return base('ask', 'Proposal ready', 'Read it above, then agree or say what to change', { steps, action: 'agree' })
    return base('idle', 'Next', 'Describe the change you want', { steps, progress: share(steps) })
  }

  if (flow) {
    const round = list.findLast((t) => t.questions)?.questions
    const gate = waitingGate(input.messages, flow, false)
    const steps = specSteps(input, gate === 'spec')
    const progress = share(steps)
    if (gate) return base('ask', GATE_TITLE[gate], '', { steps, progress, action: 'request' })
    if (round) return base('ask', `Spec: ${plural(round.questions.length, 'question')}`, '', { steps, progress, action: 'request' })
    return base('idle', 'Paused', '', { steps, progress, halted: true })
  }

  if (container?.waiting) return base('ask', APPLY, `${plural(container.waiting, 'file')} changed in the container`, { action: 'apply', steps: workflow ? specSteps(input, false) : [] })

  if (finished) {
    if (finished.error) return base('idle', /abort/i.test(finished.error) ? 'Stopped' : 'Stopped with a problem', /abort/i.test(finished.error) ? '' : finished.error, { halted: true })
    if (finished.failed) return base('idle', 'Stopped with a problem', 'The message above says what to do', { halted: true })
    const files = changedFiles(list).files.filter((f) => !f.undone).length
    const changed = files ? `${plural(files, 'file')} changed` : ''
    const action: StripAction = files && input.toReview ? 'changes' : null
    if (workflow?.stage === 'done' && input.messages.at(-2)?.workflowStage === 'done') return base('done', 'Built and checked', changed, { action })
    const todos = bar?.mode === 'todos' ? `${bar.done} of ${plural(bar.total, 'step')}` : ''
    const approved = !!input.messages.at(-2)?.planApproval
    if (approved && bar?.mode === 'todos' && bar.done === bar.total) return base('done', 'Plan finished', [todos, changed].filter(Boolean).join(', '), { action })
    const failed = !files && activityStats(list).failed > 0
    return base('done', `Done in ${took(finished.ms)}`, [todos, changed].filter(Boolean).join(', ') || (failed ? 'Some steps failed' : ''), { action })
  }

  if (mode === 'spec' || mode === 'squads') return base('idle', 'Next', '', { steps: specSteps({ ...input, workflow: null }, false) })
  const review = input.toReview ? { action: 'changes' as const } : {}
  const left = input.toReview ? `${plural(input.toReview, 'file')} changed` : ''
  if (mode === 'plan') return base('idle', 'Ready', 'Plan mode only looks. It changes nothing', review)
  return base('idle', 'Ready', left || 'Nothing is running', review)
}

export function stepWindow(steps: StripStep[], size: number): { before: number; shown: StripStep[]; after: number } {
  if (steps.length <= size) return { before: 0, shown: steps, after: 0 }
  const now = steps.findIndex((s) => s.status === 'now')
  const at = now >= 0 ? now : steps.findLastIndex((s) => s.status === 'done') + 1
  const start = Math.max(0, Math.min(size > 1 ? at - 1 : at, steps.length - size))
  return { before: start, shown: steps.slice(start, start + size), after: steps.length - start - size }
}

export interface PlaceholderInput {
  model: boolean
  running: boolean
  approvals: number
  questions: number
  mode: ChatMode
  armed: boolean
  plan: 'shown' | 'folded' | 'asking' | null
  gate: 'spec' | 'build' | 'review' | null
  apply: boolean
  built: boolean
  squad?: string
}

export function placeholderFor(p: PlaceholderInput): string {
  if (!p.model) return 'Pick a model below to start'
  if (p.approvals) return 'Or type what to do instead and press Enter'
  if (p.questions) return 'Or type your answer and press Enter'
  if (p.running) return 'Add something and press Enter. Cloth reads it after this step'
  if (p.plan === 'asking') return 'Say what to change in the plan'
  if (p.plan === 'shown') return 'Approve the plan above, or type a change'
  if (p.plan === 'folded') return 'Approve the plan, or type a change'
  if (p.gate === 'spec') return 'Or type what to change in the spec'
  if (p.gate || p.apply) return 'Or type what to change first'
  if (p.squad) return p.squad
  if (p.armed && p.mode === 'squads') return 'Describe the feature for the squad'
  if (p.mode === 'openspec') return 'Reply, or ask for changes to the proposal'
  if (p.mode === 'spec') return p.armed ? 'Describe what to build' : 'Reply to Cloth'
  if (p.built) return 'Describe what to build next'
  if (p.mode === 'plan') return 'Describe what to plan'
  return 'Ask a question, or describe a small fix'
}
