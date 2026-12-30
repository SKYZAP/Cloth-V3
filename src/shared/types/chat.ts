import type { ComputerTrace, GeneratedImage, SubagentRun } from './agent-activity'
import type { SkillMode } from './agents'
import type { ContainerSettings } from './containers'
import type { WorkflowStage, OpenSpecRun, OpenSpecStepReport, SpecWorkflow, QuestionRound, StageGate, PlanFileChange, PlanProposal } from './flows'
import type { FileAccess, AutoApprove, Permissions } from './projects'
import type { ModelRef } from './providers'
import type { RagHit } from './rag'

export type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface ChatSession {
  id: string
  title: string
  model: ModelRef | null
  systemPrompt: string
  collectionIds: string[]
  knowledgeEnabled: boolean
  skillsEnabled: boolean
  webEnabled: boolean
  customTools: boolean
  workspace: string | null
  permissions: Permissions
  access?: 'auto' | 'manual'
  privateChat?: boolean
  workflow?: SpecWorkflow | null
  openspec?: OpenSpecRun | null
  fileAccess: FileAccess
  shell: boolean
  autoApprove: AutoApprove
  subagents: boolean
  codeIntel: boolean
  imagesEnabled: boolean
  computerUse: boolean
  computerConsent?: boolean
  thinking: ThinkingLevel
  titleSource?: 'first-message' | 'ai' | 'user'
  titleTurns?: number
  projectId: string | null
  container: ContainerSettings | null
  worktree?: ChatWorktree | null
  leftWorktrees?: ChatWorktree[]
  mcpServers: string[] | null
  disabledTools: string[]
  skillsOff: string[]
  skillsAlways: string[]
  agentId: string | null
  autoTiers: boolean
  contextLimit: number | null
  origin?: ChatOrigin
  archivedAt?: number | null
  pinnedAt?: number | null
  sortOrder?: number | null
  extraWorkspaces?: string[]
  preview?: string
  createdAt: number
  updatedAt: number
}

export type ChatOrigin =
  | { kind: 'automation'; workflowId: string }
  | { kind: 'job'; parentId: string; toolCallId: string; job: string; access: import('../access').AgentAccess }

export interface JobReport {
  chatId: string
  title: string
  status: 'done' | 'failed' | 'stopped'
  branch?: string | null
}
export interface ChatSetup {
  tools: { name: string; description: string; tokens: number; on: boolean; later?: boolean }[]
  skills: { name: string; description: string; mode: SkillMode; builtIn?: boolean; listedTokens: number; fullTokens: number }[]
  knowledgeTokens: number
}
export interface ChatWorktree {
  root: string
  dir: string
  branch: string
  base: string
  origin: string
  prUrl?: string
}

export interface WorktreeStatus {
  branch: string
  base: string
  ahead: number
  uncommitted: number
  behind: number
  prUrl: string | null
  files: PlanFileChange[]
}

export interface WorktreeFinish {
  action: 'merge' | 'pr' | 'keep' | 'discard'
  ok: boolean
  message: string
  prUrl?: string
  branch?: string
}

export interface PlanFile {
  file: string
  title: string
  chatId: string | null
  createdAt: number
  steps: number
}

export interface BuildFolder {
  slug: string
  title: string | null
  at: number
  built: boolean
  done: number
  total: number
}

export interface FileChange {
  path: string
  kind: 'create' | 'modify'
  diff: string
  added: number
  removed: number
  undone?: boolean
}

export interface PendingApproval {
  id: string
  sessionId: string
  toolCallId: string | null
  kind: 'write' | 'edit' | 'command' | 'tool' | 'computer'
  tool?: { server: string; name: string }
  path?: string
  command?: string
  diff?: string
  added?: number
  removed?: number
  risk?: string
  risks?: ApprovalRisk[]
  safePart?: SafePart
  createdAt: number
}

export interface ApprovalRisk {
  id: string
  title: string
  detail: string
  commands?: string[]
  serious?: boolean
}

export interface SafePart {
  command: string
  rest: string
}

export interface StrongerModel {
  ref: ModelRef
  name: string
  provider: string
  host: string
  local: boolean
}

export interface StuckOffer {
  id: string
  sessionId: string
  title: string
  model: StrongerModel
  others: StrongerModel[]
  files: string[]
  withError: boolean
  tokens: number
  sent: string
}

export type ApprovalDecision = 'allow' | 'deny' | 'always' | 'safe'

export interface PendingQuestion {
  id: string
  sessionId: string
  toolCallId: string | null
  question: string
  options: string[]
  multiple: boolean
  allowOther: boolean
  createdAt: number
}

export interface ToolTrace {
  id: string
  name: string
  openspecStep?: OpenSpecStepReport
  args: unknown
  status: 'running' | 'ok' | 'error'
  writing?: boolean
  startedAt?: number
  endedAt?: number
  result: string
  durationMs: number | null
  references: RagHit[]
  changes?: FileChange[]
  subagent?: SubagentRun
  image?: GeneratedImage
  swatch?: import('../swatches').SwatchTrace
  computer?: ComputerTrace
  plan?: PlanProposal
  questions?: QuestionRound
  stageGate?: StageGate
  merge?: import('../merge').MergeConfidence
}

export type UiBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool'; trace: ToolTrace }

export interface UiUsage {
  input: number
  output: number
  cached?: number
  cost: number
  genMs?: number
  genOutput?: number
}

export interface UiMessage {
  id: string
  role: 'user' | 'assistant'
  blocks: UiBlock[]
  createdAt: number
  model?: string
  usage?: UiUsage
  error?: string
  stopped?: boolean
  skills?: string[]
  agents?: string[]
  attachments?: UiAttachment[]
  summary?: string
  archived?: boolean
  planApproval?: 'auto' | 'manual'
  workflowStage?: WorkflowStage
  jobReports?: JobReport[]
  jobFrom?: string
}

export type UiAttachment = { kind: 'image'; mimeType: string; data: string } | { kind: 'file'; name: string; chars: number; truncated?: boolean }

export interface ChatAttachment {
  name: string
  mimeType: string
  data: string
}

export interface TodoItem {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
}

export interface ContextUsage {
  tokens: number
  window: number | null
  estimated?: boolean
  threshold: number | null
  breakdown: ContextSlice[]
  cost: number
}

export type ContextSliceKey = 'system' | 'tools' | 'skills' | 'summary' | 'user' | 'assistant' | 'toolResults'

export interface ContextSlice {
  key: ContextSliceKey
  label: string
  tokens: number
}

export interface BackgroundCommand {
  id: string
  sessionId: string
  command: string
  cwd: string
  shell: string
  status: 'running' | 'exited' | 'failed' | 'stopped'
  exitCode: number | null
  startedAt: number
  endedAt: number | null
}

export type ChatEvent =
  | { sessionId: string; type: 'start' }
  | { sessionId: string; type: 'message'; message: UiMessage }
  | { sessionId: string; type: 'end'; error?: string; failed?: boolean }
  | { sessionId: string; type: 'stuck'; offer: StuckOffer | null }
  | { sessionId: string; type: 'title'; title: string }
  | { sessionId: string; type: 'setup' }
  | { sessionId: string; type: 'approval'; approval: PendingApproval }
  | { sessionId: string; type: 'approval-done'; id: string }
  | { sessionId: string; type: 'question'; question: PendingQuestion }
  | { sessionId: string; type: 'question-done'; id: string }
  | { sessionId: string; type: 'compacting' }
  | { sessionId: string; type: 'compacted'; error?: string }
  | { sessionId: string; type: 'report'; title: string; body: string }
  | { sessionId: string; type: 'nudges'; pending: PendingNudge[]; returned?: NudgeInput[] }
  | { sessionId: string; type: 'focus' }

export type CertificateInfo = { subject: string; issuer: string; validTo: number; count: number; ca: boolean } | { error: string }

export interface NetworkProbe {
  host: string
  state: 'direct' | 'inspected' | 'untrusted' | 'error'
  issuer?: string
  error?: string
}

export interface NetworkCheck {
  state: 'direct' | 'inspected' | 'untrusted' | 'offline'
  issuer: string | null
  store: string
  candidate: { subject: string; validTo: number; fingerprint: string } | null
  probes: NetworkProbe[]
  checkedAt: number
}

export interface NudgeInput {
  text: string
  skills: string[]
  agents: string[]
  attachments: ChatAttachment[]
}

export interface PendingNudge {
  id: string
  text: string
  attachments: number
}
