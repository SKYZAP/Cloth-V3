export type TrackerKind = 'plane' | 'jira' | 'cloth'

export const TRACKER_NAMES: Record<TrackerKind, string> = { plane: 'Plane', jira: 'Jira', cloth: 'Cloth' }

export type GitMode = 'none' | 'commit' | 'pr'

export const STAGES = ['new', 'req', 'rev', 'build', 'pr'] as const
export type Stage = (typeof STAGES)[number]
export type MappedStage = Stage | 'merged'
export const MAPPED_STAGES: MappedStage[] = [...STAGES, 'merged']

export const STAGE_LABELS: Record<MappedStage, string> = {
  new: 'New',
  req: 'Requirements',
  rev: 'Review',
  build: 'Building',
  pr: 'PR open',
  merged: 'Merged'
}

export function goalOf(description: string): string {
  const m = /##\s*Goal\s*\n([\s\S]*?)(\n##\s|\nWritten by Cloth agents\.|$)/.exec(description)
  return (m ? m[1] : description).trim()
}

export function stageLabel(stage: MappedStage, s: Pick<BoardProjectSettings, 'git'> | null | undefined): string {
  if (s && s.git !== 'pr') {
    if (stage === 'pr') return 'Ready'
    if (stage === 'merged') return 'Done'
  }
  return STAGE_LABELS[stage]
}

export interface TrackerConnectInput {
  kind: TrackerKind
  baseUrl?: string
  workspace?: string
  email?: string
  token?: string
}

export interface TrackerConnection {
  kind: TrackerKind
  baseUrl: string
  workspace?: string
  email?: string
  label: string
}

export interface BoardProject {
  id: string
  key: string
  name: string
}

export interface TrackerState {
  id: string
  name: string
  group: 'backlog' | 'unstarted' | 'started' | 'completed' | 'cancelled'
  custom: boolean
}

export interface BoardAgents {
  planner: string | null
  reviewer: string | null
  implementer: string | null
}

export interface BoardProjectSettings {
  repo: string | null
  stateMap: Record<MappedStage, string | null>
  git: GitMode
  trackerUpdates: boolean
  approveRequirements: boolean
  reviewRounds: number
  checkFixes: number
  feedbackRounds: number
  prReplies: boolean
  autoMerge: boolean
  agents: BoardAgents
  commands: string[]
}

export interface LocalResult {
  mode: 'none' | 'commit' | 'copy'
  base: string
  dir?: string
  branch?: string
  applied?: boolean
}

export interface TicketComment {
  at: number
  text: string
}

export type TicketPriority = 'urgent' | 'high' | 'medium' | 'low' | 'none'

export type PipelineStatus = 'queued' | 'running' | 'paused' | 'needsYou' | 'error' | 'done'

export interface TicketPipeline {
  stage: Stage
  status: PipelineStatus
  activity?: string
  note?: string
  goal: string
  requirements: string[]
  outOfScope: string[]
  review?: { verdict: 'approve' | 'revise'; notes: string }
  sendBacks: number
  agents: BoardAgents
  branch?: string
  files?: number
  pr?: {
    number: number
    url: string
    checks: 'pending' | 'pass' | 'fail' | 'none'
    merging: boolean
    failing?: string[]
    fixes?: number
    fixedSha?: string
    review?: PrReview
    confidence?: PrConfidence
    feedbackAt?: number
    responses?: number
  }
  fixing?: boolean
  responding?: boolean
  research?: { notes: string[]; assumptions: string[] }
  commit?: { type: string; subject: string }
  built?: { summary: string; testing: string[] }
  fixLog?: { rootCause: string; fix: string }[]
  local?: LocalResult
  updatedAt: number
}

export interface BoardTicket {
  id: string
  key: string
  title: string
  priority: TicketPriority
  stateId: string
  stateName: string
  stage: Stage
  url: string
  description: string
  pipeline: TicketPipeline | null
  comments?: TicketComment[]
  linkedPr?: LinkedPr | null
}

export type PrReview = 'approved' | 'changes' | 'pending' | 'none'

export interface PrConfidence {
  score: number
  verdict: 'high' | 'medium' | 'low'
  sha: string
  signals?: import('./merge').MergeSignal[]
  summary?: import('./merge').MergeConfidence['summary']
}

export interface LinkedPr {
  number: number
  url: string
  title: string
  branch: string
  checks: 'pending' | 'pass' | 'fail' | 'none'
  failing?: string[]
  review: PrReview
  draft: boolean
}

export type DetailSource = 'tracker' | 'inferred' | 'you'

export interface Detail<T> {
  value: T
  source: DetailSource
  from?: string
}

export interface TicketDetails {
  goal: Detail<string>
  acceptance: Detail<string[]>
  links: Detail<string[]>
  specs: Detail<string[]>
  files: Detail<string[]>
}

export type TicketDetailsEdit = Partial<{ goal: string; acceptance: string[]; specs: string[]; files: string[] }>

export type CardState = 'todo' | 'building' | 'review' | 'failing' | 'done'

export const CARD_STATE_LABELS: Record<CardState, string> = { todo: 'To do', building: 'Building', review: 'In review', failing: 'Failing', done: 'Done' }

export function cardState(t: Pick<BoardTicket, 'stage' | 'pipeline' | 'linkedPr'>): CardState {
  const p = t.pipeline
  if (p) {
    if (p.status === 'error' || p.pr?.checks === 'fail') return 'failing'
    if (p.status === 'done') return 'done'
    if (p.stage === 'pr') return p.pr ? (p.pr.checks === 'pass' && p.pr.review === 'approved' ? 'done' : 'review') : 'done'
    if (p.status === 'needsYou' && p.stage === 'rev') return 'review'
    return p.status === 'queued' && p.stage === 'new' ? 'todo' : 'building'
  }
  const pr = t.linkedPr
  if (pr) return pr.checks === 'fail' ? 'failing' : pr.checks === 'pass' && pr.review === 'approved' ? 'done' : 'review'
  return t.stage === 'new' ? 'todo' : t.stage === 'pr' ? 'review' : 'building'
}

export type BoardColumn = 'todo' | 'working' | 'you'

export function boardColumn(t: Pick<BoardTicket, 'stage' | 'pipeline' | 'linkedPr'>): BoardColumn {
  const p = t.pipeline
  if (p) return p.status === 'needsYou' || p.status === 'error' || p.status === 'paused' ? 'you' : 'working'
  return t.stage === 'new' && !t.linkedPr ? 'todo' : 'working'
}

export function askWord(t: Pick<BoardTicket, 'pipeline'>): string {
  const p = t.pipeline
  if (!p) return 'Open'
  if (p.status === 'paused') return 'Resume'
  if (p.status === 'error') return 'See why'
  if (p.stage === 'pr') return p.pr?.checks === 'fail' ? 'Fix' : 'Review'
  return p.review?.verdict === 'approve' ? 'Approve' : 'Answer'
}

export interface DoneTicket {
  id: string
  key: string
  title: string
  url: string
  at: number | null
  how: 'merged' | 'applied' | 'done'
  agent: string | null
}

export interface BoardLink {
  kind: TrackerKind
  projectId: string
  name: string
}

export interface BoardOverview {
  connection: TrackerConnection | null
  projects: BoardProject[]
  projectId: string | null
  states: TrackerState[]
  settings: BoardProjectSettings | null
  repoGit: boolean | null
  tickets: BoardTicket[]
  done: DoneTicket[]
  syncedAt: number | null
  chatProjectId: string | null
  error?: string
}

export interface NewTicketInput {
  title: string
  goal: string
  auto: boolean
  agents?: Partial<BoardAgents>
}

export type BoardEvent = { type: 'changed' }
