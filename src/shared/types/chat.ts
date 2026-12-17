import type { ComputerTrace, GeneratedImage, SubagentRun } from './agent-activity'
import type { SkillMode } from './agents'
import type { ContainerSettings } from './containers'
import type { WorkflowStage, OpenSpecRun, OpenSpecStepReport, SpecWorkflow, QuestionRound, StageGate, PlanFileChange, PlanProposal } from './flows'
import type { FileAccess, AutoApprove, Permissions } from './projects'
import type { ModelRef } from './providers'
import type { RagHit } from './rag'

/** 'off' is only for models that don't reason; 'minimal' is read as 'low' (see shared/effort.ts). */
export type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface ChatSession {
  id: string
  title: string
  model: ModelRef | null
  systemPrompt: string
  /** Empty = every collection (when knowledgeEnabled). */
  collectionIds: string[]
  knowledgeEnabled: boolean
  skillsEnabled: boolean
  webEnabled: boolean
  customTools: boolean
  workspace: string | null
  /**
   * What the agent may do and what it asks first: auto (nothing asks, risky actions included),
   * manual (changes and commands run, risky actions ask) or plan (read-only until a plan is approved).
   */
  permissions: Permissions
  /**
   * The access (auto or manual) the chat works with outside Plan mode: the same as `permissions` then,
   * and what a chat in Plan mode goes back to. Missing on older chats (manual).
   */
  access?: 'auto' | 'manual'
  /** The Spec → Ship workflow this chat is running, or null for a plain chat. */
  workflow?: SpecWorkflow | null
  /** OpenSpec mode: the change it takes from proposal to a committed local branch (null = not in OpenSpec mode). */
  openspec?: OpenSpecRun | null
  /** Derived from `permissions` (permissionCaps); read-only, kept for older screens. */
  fileAccess: FileAccess
  /** Derived from `permissions`: a shell tool (bash, or PowerShell on Windows) in the workspace. */
  shell: boolean
  /** Derived from `permissions`: which actions run without asking first. */
  autoApprove: AutoApprove
  /** Let the agent delegate work to subagents with the `task` tool. */
  subagents: boolean
  /** Language servers (TypeScript, Python) for the `lsp` tool and type checks after edits. */
  codeIntel: boolean
  /** Offer generate_image (needs an image model in Settings). */
  imagesEnabled: boolean
  /** Offer the computer tool: screenshots, mouse and keyboard (needs a model that sees images). */
  computerUse: boolean
  /** The user allowed computer use for this chat (asked on its first action). */
  computerConsent?: boolean
  thinking: ThinkingLevel
  /** Where the title came from: the first message, a model's summary, or the user (never overwritten). */
  titleSource?: 'first-message' | 'ai' | 'user'
  /** How many user messages the AI title was written from. */
  titleTurns?: number
  /** The project this chat is filed under (null = not in a project). */
  projectId: string | null
  /** Work in a Linux container on a private copy of the workspace (null = directly on this PC). */
  container: ContainerSettings | null
  /** Working in its own git worktree on a branch of its own (null = in the folder itself). `workspace` is then the worktree. */
  worktree?: ChatWorktree | null
  /** External MCP servers whose tools this chat may use; null = every switched-on server (see shared/mcp-select). */
  mcpServers: string[] | null
  /** Tools switched off for this chat, by name (built-in, custom and mcp__server__tool). */
  disabledTools: string[]
  /** Skills this chat never lists or loads by itself (/name still invokes them). */
  skillsOff: string[]
  /** Skills whose instructions go with every request. */
  skillsAlways: string[]
  /** The saved agent this chat was set up from (its instructions apply); null = Cloth's default assistant. */
  agentId: string | null
  /** The agent picks a tier (model and effort) for each job it delegates with `task`. */
  autoTiers: boolean
  /**
   * Tokens to treat as the chat's context window instead of the model's own (null = the model's).
   * Summarising, the context meter and the request budget all follow it.
   */
  contextLimit: number | null
  /** What made this chat when it wasn't the user (an automation's report). */
  origin?: ChatOrigin
  /** When the chat was archived: hidden from its project in the list, every message kept (null = not archived). */
  archivedAt?: number | null
  /** Its place in its group of the chat list, set by dragging (lower first); unset chats come first, newest first. */
  sortOrder?: number | null
  /** Secondary read-only workspace folders linked to this chat (multi-root monorepo/microservice context). */
  extraWorkspaces?: string[]
  /** The start of the latest message (the reply, else what was asked), for the chat list. */
  preview?: string
  createdAt: number
  updatedAt: number
}

export type ChatOrigin =
  | { kind: 'automation'; workflowId: string }
  /**
   * A background job another chat's agent started with `task` (background): its report goes back to that chat when
   * a run here ends. `access` is the most the job may do, whatever this chat's mode.
   */
  | { kind: 'job'; parentId: string; toolCallId: string; job: string; access: import('../access').AgentAccess }

/** A background job's report, waiting for (or delivered to) the chat that started it. */
export interface JobReport {
  chatId: string
  title: string
  status: 'done' | 'failed' | 'stopped'
  /** Its own branch, when it worked in a worktree. */
  branch?: string | null
}
/** What a chat's setup adds to every request, item by item (token counts are estimates). */
export interface ChatSetup {
  /** Every tool the chat could have with its folder settings, on or off. */
  tools: { name: string; description: string; tokens: number; on: boolean }[]
  skills: { name: string; description: string; mode: SkillMode; /** Its line in the skill list. */ listedTokens: number; /** Its instructions, sent each time when Always. */ fullTokens: number }[]
  /** The knowledge section of the system prompt. */
  knowledgeTokens: number
}
/** A chat's own git worktree: a separate checkout of the folder's repository on a new branch. */
export interface ChatWorktree {
  /** The repository's top folder (the original checkout). */
  root: string
  /** The worktree's top folder. */
  dir: string
  /** The chat's branch, and the branch it started from and merges back into. */
  branch: string
  base: string
  /** The chat's folder before it moved into the worktree, where it goes back to. */
  origin: string
  /** The pull request opened from the branch, if any. */
  prUrl?: string
}

/** Where a worktree chat's branch stands. */
export interface WorktreeStatus {
  branch: string
  base: string
  /** Commits on the branch that its base doesn't have. */
  ahead: number
  /** Files changed and not committed yet. */
  uncommitted: number
  /** Commits on the base since the branch started. */
  behind: number
  prUrl: string | null
  /** What the branch changes against its base, committed or not. */
  files: PlanFileChange[]
}

/** What finishing a worktree chat did. */
export interface WorktreeFinish {
  action: 'merge' | 'pr' | 'keep' | 'discard'
  ok: boolean
  /** In words, for the chat: merged, the PR's address, the branch kept, or why it didn't merge. */
  message: string
  prUrl?: string
  /** The branch the work is kept on, when it is. */
  branch?: string
}

/** A plan saved in the plans folder. */
export interface PlanFile {
  file: string
  title: string
  /** The chat that presented it. */
  chatId: string | null
  createdAt: number
  steps: number
}

/** One file changed by a write/edit tool call; undoable from its checkpoint. */
export interface FileChange {
  path: string
  kind: 'create' | 'modify'
  /** Unified diff, workspace-relative paths. */
  diff: string
  added: number
  removed: number
  undone?: boolean
}

/** A write, edit or shell command waiting for the user's go-ahead. */
export interface PendingApproval {
  id: string
  sessionId: string
  toolCallId: string | null
  kind: 'write' | 'edit' | 'command' | 'tool' | 'computer'
  /** For external tools: which one (server and tool), with its arguments in `command`. */
  tool?: { server: string; name: string }
  path?: string
  command?: string
  diff?: string
  added?: number
  removed?: number
  /** Why this needs a look in Manual mode ("Pushes to a remote", "Installs packages"…); absent for routine asks. */
  risk?: string
  createdAt: number
}

export type ApprovalDecision = 'allow' | 'deny' | 'always'

/** A question the agent asked with `ask_user`; the chat waits for the answer. */
export interface PendingQuestion {
  id: string
  sessionId: string
  toolCallId: string | null
  question: string
  /** Suggested answers (may be empty: free text only). */
  options: string[]
  /** Several options may be picked. */
  multiple: boolean
  /** A typed answer is accepted besides the options. */
  allowOther: boolean
  createdAt: number
}

export interface ToolTrace {
  id: string
  name: string
  /** An OpenSpec step it reported (openspec_step). */
  openspecStep?: OpenSpecStepReport
  args: unknown
  status: 'running' | 'ok' | 'error'
  /** The model is still writing this call (its arguments are streaming in); it hasn't started running. */
  writing?: boolean
  /** When the reply that made this call began (ms): where live timers count from, so they survive a redraw. */
  startedAt?: number
  /** When its result came back (ms): with `startedAt`, the wall-clock span a finished stretch of steps took. */
  endedAt?: number
  result: string
  durationMs: number | null
  references: RagHit[]
  /** Files written or edited by this call. */
  changes?: FileChange[]
  /** For `task` calls: the subagent's own run. */
  subagent?: SubagentRun
  /** For `generate_image` calls. */
  image?: GeneratedImage
  /** For `publish_swatch` calls: the swatch it made or updated. */
  swatch?: import('../swatches').SwatchTrace
  /** For `computer` calls: what was done and a small copy of the screenshot it returned. */
  computer?: ComputerTrace
  /** For `present_plan` calls: the plan waiting for the user's approval. */
  plan?: PlanProposal
  /** For `ask_questions` calls: a grilling round waiting for answers. */
  questions?: QuestionRound
  /** For `finish_stage` calls: a Spec → Ship stage waiting for the user's OK. */
  stageGate?: StageGate
  /** For `merge_confidence` calls: the score and every signal behind it. */
  merge?: import('../merge').MergeConfidence
}

export type UiBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool'; trace: ToolTrace }

export interface UiUsage {
  /** New (uncached) input tokens. */
  input: number
  output: number
  /** Input tokens read from the provider's cache. */
  cached?: number
  cost: number
  /** Time the model spent writing (from its first output to the end of each step), and the output tokens those steps
   * wrote: their ratio is the reply's speed. Absent for replies saved before it was measured. */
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
  /** Skills the user invoked with /name for this message. */
  skills?: string[]
  /** Saved agents the user tagged with @name for this message (their names). */
  agents?: string[]
  /** Files and images the user attached to this message. */
  attachments?: UiAttachment[]
  /** Set on the first message after a compaction: the summary of everything before it. */
  summary?: string
  /** Turns that were summarised away — shown for reference, no longer sent to the model. */
  archived?: boolean
  /** Set on the user message that approved a plan: the mode the chat switched to. */
  planApproval?: 'auto' | 'manual'
  /** Set on the user message that moved a Spec → Ship chat to a new stage: that stage. */
  workflowStage?: WorkflowStage
  /** Set on the message that brought background jobs' reports back: which jobs (their text goes to the model only). */
  jobReports?: JobReport[]
  /** Set on a background job's brief: the chat whose agent started the job. */
  jobFrom?: string
}

/** An attachment as the chat shows it: images carry their bytes, files only what was read from them. */
export type UiAttachment = { kind: 'image'; mimeType: string; data: string } | { kind: 'file'; name: string; chars: number; truncated?: boolean }

/** A file or image the user attaches to a message (bytes as base64). */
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
  /** Estimated tokens the next request will carry (history + system prompt). */
  tokens: number
  /** The model's context window, when known. */
  window: number | null
  /** The window is a default guess — the provider doesn't report this model's size. */
  estimated?: boolean
  /** Tokens at which Cloth summarises automatically. */
  threshold: number | null
  /** What the tokens are spent on (estimates, scaled to `tokens`). */
  breakdown: ContextSlice[]
  /** USD spent in this chat so far, including agents it handed work to. */
  cost: number
}

export type ContextSliceKey = 'system' | 'tools' | 'skills' | 'summary' | 'user' | 'assistant' | 'toolResults'

export interface ContextSlice {
  key: ContextSliceKey
  label: string
  tokens: number
}

/** A command a chat started with run_in_background: a dev server, a watcher, a long build. */
export interface BackgroundCommand {
  id: string
  sessionId: string
  command: string
  /** The folder it runs in, relative to the chat's folder ('.' for the folder itself). */
  cwd: string
  /** The shell tool that started it (bash, powershell). */
  shell: string
  status: 'running' | 'exited' | 'failed' | 'stopped'
  exitCode: number | null
  startedAt: number
  endedAt: number | null
}

export type ChatEvent =
  | { sessionId: string; type: 'start' }
  | { sessionId: string; type: 'message'; message: UiMessage }
  | { sessionId: string; type: 'end'; error?: string }
  | { sessionId: string; type: 'title'; title: string }
  /** A setup change in this chat was applied to the other chats too: lists holding chats should reload. */
  | { sessionId: string; type: 'setup' }
  | { sessionId: string; type: 'approval'; approval: PendingApproval }
  | { sessionId: string; type: 'approval-done'; id: string }
  | { sessionId: string; type: 'question'; question: PendingQuestion }
  | { sessionId: string; type: 'question-done'; id: string }
  | { sessionId: string; type: 'compacting' }
  | { sessionId: string; type: 'compacted'; error?: string }
  /** Spec → Ship ended a run on its own: finished, waiting for the person, or stopped (shown as a desktop notification). */
  | { sessionId: string; type: 'report'; title: string; body: string }
  /** Nudges waiting for the running agent's next step changed. `returned` are ones the run ended (or was stopped)
   * before taking: they go back to the chat's queue and are sent like any queued message. */
  | { sessionId: string; type: 'nudges'; pending: PendingNudge[]; returned?: NudgeInput[] }
  /** OS notification clicked: focus this exact chat session in the renderer. */
  | { sessionId: string; type: 'focus' }

/** A certificate file chosen in Settings → Network, as read: its first certificate, or why it can't be used. */
export type CertificateInfo = { subject: string; issuer: string; validTo: number; count: number; ca: boolean } | { error: string }

/** One site's HTTPS, as the network check saw it: the site's own certificate, or re-signed on the way (by `issuer`). */
export interface NetworkProbe {
  host: string
  state: 'direct' | 'inspected' | 'untrusted' | 'error'
  issuer?: string
  error?: string
}

/**
 * Whether connections reach sites directly, are inspected by something Cloth trusts (antivirus, a company proxy), or
 * by something it doesn't yet. `candidate`: a certificate with the inspector's name in the system store (`store`).
 */
export interface NetworkCheck {
  state: 'direct' | 'inspected' | 'untrusted' | 'offline'
  issuer: string | null
  store: string
  candidate: { subject: string; validTo: number; fingerprint: string } | null
  probes: NetworkProbe[]
  checkedAt: number
}

/** A message sent while the chat works: handed to the agent between steps instead of stopping it. */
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
