// Domain types shared by the main process and the renderer.
import type { AgentLook } from './agent-look'

// ─── Providers ────────────────────────────────────────────────────────────────

export type ProviderKind =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'google-vertex'
  | 'amazon-bedrock'
  | 'azure'
  | 'mistral'
  | 'openai-codex'
  | 'openai-compatible'

export interface ModelInfo {
  id: string
  name: string
  contextWindow: number
  maxTokens: number
  reasoning: boolean
  vision: boolean
  /** Model produces embeddings rather than chat completions. */
  embedding: boolean
  /** Model generates images (OpenAI Images API, or OpenRouter image output). */
  image?: boolean
  /** User-set price in USD per 1M tokens; overrides the provider's list and the built-in catalogue. Cache prices
   *  left out come from the list. */
  pricing?: { input: number; output: number; cacheRead?: number; cacheWrite?: number } | null
  /** The price the provider itself lists for the model (OpenRouter's /models), USD per 1M tokens. */
  listPrice?: { input: number; output: number; cacheRead: number; cacheWrite: number }
  /** Where contextWindow came from: reported by the server, the built-in catalogue, or a default guess. */
  contextSource?: 'server' | 'catalog' | 'guess'
  /** The only reasoning efforts it accepts, when it doesn't take them all (e.g. Bonsai 2: low, medium, xhigh). */
  efforts?: ('low' | 'medium' | 'high' | 'xhigh')[]
  /** What to send as reasoning_effort when thinking is off: 'none', or null for nothing (the server's default).
   *  Unset: 'none' for reasoning models (local servers honour it). A LiteLLM proxy says which its models take. */
  offEffort?: 'none' | null
}

/** The context size is a default guess (older model lists don't say where it came from; 32,768 was the default). */
export function contextIsGuess(m: Pick<ModelInfo, 'contextSource' | 'contextWindow'>): boolean {
  return m.contextSource === 'guess' || (!m.contextSource && m.contextWindow === 32_768)
}

export interface Provider {
  id: string
  name: string
  kind: ProviderKind
  baseUrl: string
  hasApiKey: boolean
  headers: Record<string, string>
  models: ModelInfo[]
  enabled: boolean
  createdAt: number
  /** Served on this PC by a runner on the Run page: free (no cost), not saved, gone when it stops. */
  local?: boolean
  /** The runner serving it (Run page); such a provider can't be edited on the Models page. */
  runnerId?: string
  /** Underlying pi-ai built-in provider id when connected via OAuth or native built-in provider. */
  builtinProviderId?: string
  /** How this provider authenticates ('api_key', 'oauth', 'ambient', or 'none'). */
  authType?: 'api_key' | 'oauth' | 'ambient' | 'none'
}

export interface ProviderInput {
  name: string
  kind: ProviderKind
  baseUrl: string
  /** undefined = keep existing key, '' = clear it. */
  apiKey?: string
  headers?: Record<string, string>
  enabled?: boolean
}

export type ContainerRuntime = 'auto' | 'docker' | 'rancher'

export interface ModelRef {
  providerId: string
  modelId: string
}

export interface ProviderPreset {
  id: string
  label: string
  kind: ProviderKind
  baseUrl: string
  needsKey: boolean
  hint: string
  /** Built-in pi-ai provider id for catalog, auth & OAuth integration. */
  builtinProviderId?: string
  /** Supports interactive OAuth / subscription login through ModelRuntime. */
  oauth?: boolean
  /** Grouping hint for the Add Provider modal. */
  category?: 'cloud' | 'local' | 'gateway'
}

export interface DetectedProvider {
  id: string
  name: string
  kind: ProviderKind
  baseUrl: string
  source: 'local-server' | 'environment' | 'oauth'
  detail: string
  modelCount?: number
  builtinProviderId?: string
  alreadyConnected: boolean
}

export interface OAuthProviderInfo {
  id: string
  name: string
  loginLabel?: string
  isSubscription?: boolean
  connected: boolean
}

export type ProviderEvent =
  | {
      type: 'oauth'
      providerId: string
      status: 'auth_url' | 'device_code' | 'progress' | 'info' | 'prompt' | 'done' | 'error'
      message?: string
      url?: string
      userCode?: string
      verificationUri?: string
      promptId?: string
      placeholder?: string
      secret?: boolean
    }
  /** A provider that lives in memory (a running local model, Lemonade Server) appeared, changed or went away. */
  | { type: 'changed'; providerId: string }

export interface ProviderTestResult {
  ok: boolean
  latencyMs: number
  message: string
  models?: ModelInfo[]
}

// ─── RAG ──────────────────────────────────────────────────────────────────────

export interface Collection {
  id: string
  name: string
  description: string
  embedding: ModelRef | null
  embeddingDim: number | null
  docCount: number
  chunkCount: number
  createdAt: number
}

export type SourceType = 'file' | 'url' | 'text'
export type DocStatus = 'pending' | 'indexing' | 'ready' | 'error'

export interface RagDocument {
  id: string
  collectionId: string
  sourceType: SourceType
  source: string
  title: string
  status: DocStatus
  error: string | null
  chunkCount: number
  bytes: number
  embedded: boolean
  updatedAt: number
}

export interface RagHit {
  chunkId: string
  docId: string
  collectionId: string
  title: string
  source: string
  sourceType: SourceType
  headingPath: string
  text: string
  score: number
  bm25Rank: number | null
  vectorRank: number | null
}

export type RagMode = 'hybrid' | 'keyword' | 'vector' | 'agentic'

export interface RagSearchInput {
  query: string
  collectionIds?: string[]
  k?: number
  mode?: RagMode
  /** Model used for agentic query planning and for reranking when no local reranker runs; falls back to settings.defaultModel. */
  model?: ModelRef
  /** Hybrid only: rerank the results (default true). A local cross-encoder is used when one is running, else the model. */
  rerank?: boolean
}

export interface RagSearchResult {
  hits: RagHit[]
  mode: RagMode
  /** Sub-queries issued in agentic mode. */
  queries: string[]
  notes: string[]
  tookMs: number
}

export interface RagAskResult {
  /** Null when no model is configured or nothing relevant was retrieved. */
  answer: string | null
  model: string | null
  search: RagSearchResult
  error: string | null
  tookMs: number
}

export interface IngestUrlInput {
  collectionId: string
  url: string
  crawl?: boolean
  maxPages?: number
  sameOrigin?: boolean
  /** auto = render with the bundled browser only when the page is a JavaScript shell. */
  render?: 'auto' | 'always' | 'never'
}

export interface IngestProgress {
  collectionId: string
  docId?: string
  message: string
  done: boolean
  error?: string
}

// ─── Skills ───────────────────────────────────────────────────────────────────

export interface SkillSource {
  registry: 'skills.sh'
  /** owner/repo/skill */
  id: string
  hash: string | null
  installedAt: number
  url: string
  /** How the link was made: installed through Cloth, matched from the `skills` CLI lock file, or linked by the user. Absent means 'install'. */
  linkedBy?: 'install' | 'lock' | 'user'
}

export type SkillAuditStatus = 'pass' | 'warn' | 'fail' | 'pending' | 'unknown'

/** Security audits skills.sh shows for a registry skill. */
export interface SkillAudits {
  fetchedAt: number
  /** 'page' = parsed from the skill's skills.sh page; 'api' = from the audit API fallback. */
  source: 'page' | 'api'
  audits: { provider: string; status: SkillAuditStatus; reportUrl: string; analyzedAt?: string; alerts?: number }[]
}

/** A hub skill's link to skills.sh and whether a newer snapshot exists. */
export interface SkillRegistryStatus {
  linked: SkillSource | null
  updateAvailable: boolean
  latest: string | null
}

/** A skills.sh entry that may be where a local skill came from. */
export interface SkillLinkCandidate {
  id: string
  installs: number
  /** Every file in the snapshot equals the local file (ignoring CRLF and BOM). */
  identical: boolean
}

export interface SkillUpdateFile {
  path: string
  kind: 'added' | 'changed' | 'removed'
  diff: string
}

export interface RegistrySkill {
  id: string
  source: string
  skillId: string
  name: string
  installs: number
  url: string
  /** Local hub name when already installed. */
  installedAs: string | null
}

export interface RegistryPreview {
  id: string
  name: string
  description: string
  body: string
  files: { path: string; bytes: number }[]
  hash: string | null
  url: string
  installedAs: string | null
}

export interface Skill {
  name: string
  description: string
  body: string
  frontmatter: Record<string, unknown>
  dir: string
  files: string[]
  updatedAt: number
  /** Set when the skill was installed from the skills.sh registry. */
  source: SkillSource | null
}

/** Hub skills that came from the same GitHub repository (owner/repo). */
export interface SkillGroup {
  repo: string
  url: string
  skills: string[]
}

/** Which skills chats use: the shared setup's skill switches (new chats and every chat not set up from an agent). */
export interface SharedSkills {
  enabled: boolean
  off: string[]
  always: string[]
}

/** How a skill has been used: from the usage log. */
export interface SkillUsage {
  total: number
  /** auto (the agent loaded it), slash, mcp, workflow. */
  byVia: Record<string, number>
  /** Loads per week, oldest first (last six weeks). */
  weeks: number[]
  /** Chats it was used in. */
  chats: number
  lastUsedAt: number | null
}

export interface SkillCheck {
  id: string
  level: 'ok' | 'note' | 'warn'
  title: string
  detail?: string
}

/** A line worth reading before trusting an imported skill. */
export interface SkillSafetyFinding {
  kind: 'network' | 'shell' | 'files' | 'injection'
  file: string
  line: number
  text: string
}

/** A request and whether the skill should load for it. */
export interface SkillTrigger {
  prompt: string
  should: boolean
}

export interface SkillTriggerRun {
  model: string
  at: number
  ms: number
  results: (SkillTrigger & { picked: string | null; ok: boolean; error?: string })[]
}

export interface SkillInsight {
  usage: SkillUsage
  checks: SkillCheck[]
  safety: { findings: SkillSafetyFinding[]; reviewed: boolean; reviewedAt: number | null }
  triggers: SkillTrigger[]
  lastTrigger: SkillTriggerRun | null
  /** Skills whose descriptions compete with this one's. */
  overlaps: string[]
}

export interface SkillInput {
  name: string
  description: string
  body: string
  frontmatter?: Record<string, unknown>
}

// ─── Chat ─────────────────────────────────────────────────────────────────────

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
  | { kind: 'job'; parentId: string; toolCallId: string; job: string; access: import('./access').AgentAccess }

/** A background job's report, waiting for (or delivered to) the chat that started it. */
export interface JobReport {
  chatId: string
  title: string
  status: 'done' | 'failed' | 'stopped'
  /** Its own branch, when it worked in a worktree. */
  branch?: string | null
}

export type SkillMode = 'off' | 'auto' | 'always'

/** What an agent may use: the same switches a chat has. */
export interface AgentSetup {
  skillsEnabled: boolean
  skillsOff: string[]
  skillsAlways: string[]
  webEnabled: boolean
  customTools: boolean
  subagents: boolean
  codeIntel: boolean
  imagesEnabled: boolean
  knowledgeEnabled: boolean
  /** Empty = every collection. */
  collectionIds: string[]
  /** null = every switched-on server (see shared/mcp-select). */
  mcpServers: string[] | null
  disabledTools: string[]
  /** The most it may do in the chat's folder (a chat with less access keeps its own). */
  fileAccess: FileAccess
  shell: boolean
  autoApprove: AutoApprove
}

export const DEFAULT_AGENT_SETUP: AgentSetup = {
  skillsEnabled: true,
  skillsOff: [],
  skillsAlways: [],
  webEnabled: false,
  customTools: true,
  subagents: true,
  codeIntel: true,
  imagesEnabled: true,
  knowledgeEnabled: true,
  collectionIds: [],
  mcpServers: null,
  disabledTools: [],
  fileAccess: 'read',
  shell: false,
  autoApprove: 'none'
}

/** The built-in agents, editable but not deletable. (Scout and worker are access modes of a plain `task` job, not agents.) */
export type AgentBuiltin = 'designer' | 'researcher' | 'reviewer' | 'merger'

/** The skills the built-in Designer always applies. */
export const DESIGNER_SKILLS = ['ui-ux-pro-max', 'frontend-design', 'web-design-guidelines']

/** A saved agent: who it is, what it's for, and what it may use. */
export interface Agent extends AgentSetup {
  id: string
  name: string
  /** How other agents decide to hand it work, and what the user sees in pickers. */
  purpose: string
  /** Its system prompt (added after Cloth's own). */
  instructions: string
  /** null = the model of the chat it works in. */
  model: ModelRef | null
  /** null = the chat's effort. */
  thinking: ThinkingLevel | null
  /** The tier (an AgentTier id) whose model and effort it uses when it has none of its own; null = none. */
  tier: string | null
  /** How it's drawn: a pattern in its own colour, with eyes (shared/agent-look). null = one from its id. */
  look: AgentLook | null
  /** Keeps notes across chats (the `remember` tool) and starts every job with them. */
  memory: boolean
  builtin: AgentBuiltin | null
  createdAt: number
  updatedAt: number
}

export type AgentInput = Partial<Omit<Agent, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>>

/** What one agent did over the last seven days, and what it is doing now. */
export interface AgentActivity {
  jobs: number
  failed: number
  lastAt: number
  /** Jobs per local day, oldest first; the last entry is today. */
  days: number[]
  /** Jobs running right now. */
  running: number
  /** The latest running job's description, while one runs. */
  current?: string
}

/** Who made a change to an agent: Cloth's own pages, a chat's agent, an app through Cloth's MCP server, a hand edit of its file, or Cloth itself. */
export type AgentChangeSource = 'app' | 'chat' | 'mcp' | 'file' | 'cloth'

/** An agent as one version saved it: everything that defines it, without its id and dates. */
export type AgentSnapshot = Omit<Agent, 'id' | 'createdAt' | 'updatedAt'>

/** One entry in an agent's history: what happened, who did it, and the agent as it was afterwards. */
export interface AgentVersion {
  id: string
  agentId: string
  /** 1 for the oldest version kept, counting up. */
  version: number
  at: number
  /** 'saved' is the first version of an agent made before history was kept. 'deleted' keeps the agent as it was. */
  action: 'created' | 'saved' | 'edited' | 'rolled back' | 'deleted' | 'restored'
  source: AgentChangeSource
  /** The app (for 'mcp') or the chat title (for 'chat') that made it, when known. */
  by: string | null
  /** The settings this version changed from the one before it (name, purpose, instructions, model, …). */
  changes: string[]
  /** Why: given by whoever made the change, or Cloth's own ("Rolled back to version 3"). */
  note: string | null
  snapshot: AgentSnapshot
}

/** Who is making a change, for the agent's history. */
export interface AgentChangeOrigin {
  source: AgentChangeSource
  by?: string | null
  note?: string | null
}

/** A job Cloth handed an agent started or ended. */
export type AgentJobEvent = { type: 'job'; agentId: string; state: 'start' | 'done' | 'failed'; description: string }

/** Starting points for a new agent. */
export const AGENT_TEMPLATES: { id: string; name: string; summary: string; agent: AgentInput }[] = [
  {
    id: 'ui-reviewer',
    name: 'UI reviewer',
    summary: 'Design skills, a real browser, read and edit',
    agent: {
      name: 'UI reviewer',
      purpose: "Reviews and fixes interfaces against the project's design system, and checks the result in a real browser.",
      instructions:
        `You review and fix user interfaces.

- Start from the project's design system (DESIGN.md or its tokens) and use its colours, type and spacing; never hard-code new values.
- Check contrast, focus states, keyboard use and small screens as well as looks.
- When a browser tool is available, open the page at phone and desktop widths, in light and dark themes, and fix what is off before reporting.
- Keep changes small and say what you changed and why.`,
      fileAccess: 'write',
      shell: false
    }
  },
  {
    id: 'release-helper',
    name: 'Release helper',
    summary: 'Git and shell, asks before every command',
    agent: {
      name: 'Release helper',
      purpose: 'Prepares releases: changelogs, version bumps, tags and checks, asking before each command.',
      instructions:
        `You help prepare releases.

- Read the git history and the changelog before writing anything.
- Explain each command before running it; never push, publish or delete without the user saying so.
- Run the tests and build before calling a release ready.
- Report the version, what changed and anything that blocks the release.`,
      fileAccess: 'write',
      shell: true,
      autoApprove: 'none'
    }
  },
  {
    id: 'code-tour',
    name: 'Code tour guide',
    summary: 'Read-only, code intelligence',
    agent: {
      name: 'Code tour guide',
      purpose: 'Explains how a codebase is organised and how a feature works, with file references; read-only.',
      instructions:
        `You explain codebases.

- Start with the big picture (what it does, how it is laid out), then go as deep as asked.
- Use definitions and references to follow the code rather than guessing.
- Refer to files with paths and line numbers.
- Do not change anything.`,
      fileAccess: 'read',
      codeIntel: true
    }
  }
]

/** What a chat's setup adds to every request, item by item (token counts are estimates). */
export interface ChatSetup {
  /** Every tool the chat could have with its folder settings, on or off. */
  tools: { name: string; description: string; tokens: number; on: boolean }[]
  skills: { name: string; description: string; mode: SkillMode; /** Its line in the skill list. */ listedTokens: number; /** Its instructions, sent each time when Always. */ fullTokens: number }[]
  /** The knowledge section of the system prompt. */
  knowledgeTokens: number
}

export interface ContainerSettings {
  /** Docker image, e.g. node:22 or python:3.12. */
  image: string
  /** Let commands reach the internet (package installs). */
  network: boolean
}

export const DEFAULT_CONTAINER: ContainerSettings = { image: 'node:22', network: true }

/** Docker on this PC, as Cloth sees it. */
export interface ContainerStatus {
  available: boolean
  /** Docker Engine version when it is running. */
  version: string | null
  /** Why containers can't run right now (not installed, not started, …). */
  error: string | null
}

/** A file that differs between a chat's container copy and the real folder. */
export interface ContainerChange {
  path: string
  kind: 'create' | 'modify' | 'delete'
  diff: string
  added: number
  removed: number
  /** The real folder's file also changed since the copy was made: applying would overwrite that. */
  conflict: boolean
  binary?: boolean
}

export interface ContainerChanges {
  /** The real folder the copy came from (null = the chat has no folder; nothing to apply to). */
  folder: string | null
  changes: ContainerChange[]
}

/** A server listening inside a chat's container, opened on this PC. */
export interface ContainerPort {
  /** Port inside the container. */
  port: number
  /** Port on this PC's 127.0.0.1 (null when it couldn't be opened). */
  hostPort: number | null
  url: string | null
  error?: string
}

/** Chat settings a project gives the chats started in it. */
export type ProjectDefaults = Partial<
  Pick<ChatSession, 'model' | 'collectionIds' | 'knowledgeEnabled' | 'skillsEnabled' | 'webEnabled' | 'customTools' | 'permissions' | 'fileAccess' | 'shell' | 'autoApprove' | 'subagents' | 'codeIntel' | 'imagesEnabled' | 'thinking' | 'container' | 'mcpServers'>
>

/** A group of chats that share a folder (optional), instructions and starting settings. */
export interface Project {
  id: string
  name: string
  /** Workspace for the project's chats; null = the project only groups chats. */
  folder: string | null
  /** Accent for the sidebar, as a hex colour. */
  color: string
  /** Added to every chat's system prompt (with the folder's AGENTS.md / CLAUDE.md, if any). */
  instructions: string
  defaults: ProjectDefaults
  /** Design system the project's chats follow (its DESIGN.md joins their instructions). */
  designId: string | null
  /** Set on a project Cloth keeps itself (the Automation folder): it can be edited but not deleted. */
  builtin?: 'automation'
  createdAt: number
  updatedAt: number
}

/** Sidebar accents for projects (new ones take the next in turn). */
export const PROJECT_COLORS = ['#dc2645', '#6b9cf0', '#3fb97a', '#e0a43a', '#c084fc', '#fb923c', '#22b8cf', '#f472b6']

export type ProjectInput = Partial<Pick<Project, 'name' | 'folder' | 'color' | 'instructions' | 'defaults' | 'designId'>>

export type FileAccess = 'read' | 'write'
export type AutoApprove = 'none' | 'edits' | 'all'
/** A chat's permission mode (see ChatSession.permissions). */
export type Permissions = 'auto' | 'manual' | 'plan'

/** A plan the agent proposed with `present_plan` (Plan mode). */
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
  swatch?: import('./swatches').SwatchTrace
  /** For `computer` calls: what was done and a small copy of the screenshot it returned. */
  computer?: ComputerTrace
  /** For `present_plan` calls: the plan waiting for the user's approval. */
  plan?: PlanProposal
  /** For `ask_questions` calls: a grilling round waiting for answers. */
  questions?: QuestionRound
  /** For `finish_stage` calls: a Spec → Ship stage waiting for the user's OK. */
  stageGate?: StageGate
  /** For `merge_confidence` calls: the score and every signal behind it. */
  merge?: import('./merge').MergeConfidence
}

export interface ComputerTrace {
  action: string
  coordinate?: number[]
  display: number
  /** JPEG data URL. */
  thumbnail?: string
  width?: number
  height?: number
}

export type ImageStatus = 'queued' | 'generating' | 'refining' | 'complete' | 'error'

/** A generated image; files live in the app's data folder and load via cloth-image://<id>. */
export interface GeneratedImage {
  id?: string
  status: ImageStatus
  prompt: string
  revisedPrompt?: string
  size: string
  width?: number
  height?: number
  model?: string
  error?: string
  startedAt?: number
}

export type ImageSize = 'auto' | '1024x1024' | '1536x1024' | '1024x1536'

export interface SubagentRun {
  /** scout: reads only; worker: changes files; verifier: runs the work to prove it (in a throwaway copy when it can). */
  role: 'scout' | 'worker' | 'verifier'
  /** What the job could do (Reader, Writer, Operator); older runs have only the role. */
  access?: import('./access').AgentAccess
  /** The saved agent that ran, when the main agent delegated to one by name. */
  agent?: string
  description: string
  blocks: UiBlock[]
  running: boolean
  /** Waiting for a free slot (too many agents running at once); it hasn't started. */
  queued?: boolean
  /** The model it ran on (resolved: tier, agent, settings or the chat's). */
  model?: string
  /** Input/output/cached tokens and cost so far (updated while it runs, final when done). */
  usage?: UiUsage
  /** The tier it ran at (AgentTier id) and that tier's name at the time. */
  tier?: string
  tierName?: string
  /** Which step of the chat's todo list it worked on (1-based) and that step's text at the time. */
  step?: number
  stepText?: string
  /** While running: the tool it is executing now, with a short summary of its arguments. */
  current?: SubagentActivity
  /** Workspace files it has changed so far (kept when it finishes). */
  files?: string[]
  /** What its report says it achieved (its `Result:` line), once finished. */
  outcome?: 'done' | 'partial' | 'blocked'
  /** A verifier's verdict; gap: its report was missing or didn't follow the format, so it proves nothing. */
  verdict?: 'pass' | 'issues' | 'blocked' | 'gap'
  /** A verifier's findings that came with a command and its output. */
  proven?: number
  /** Started in the background: it runs as this chat of its own and reports back when it ends. */
  chatId?: string
  /** It works on this branch in a worktree of its own. */
  branch?: string
}

/** What a running subagent is doing: e.g. { tool: 'read', summary: 'src/auth/refresh.ts' }. */
export interface SubagentActivity {
  tool: string
  summary: string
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

// ─── Workflows ────────────────────────────────────────────────────────────────

export type WorkflowNodeType =
  | 'trigger'
  | 'llm'
  | 'agent'
  | 'rag'
  | 'web'
  | 'skill'
  | 'tool'
  | 'http'
  | 'transform'
  | 'condition'
  | 'loop'
  | 'approval'
  | 'subworkflow'
  | 'output'

export interface WorkflowNode {
  id: string
  type: WorkflowNodeType
  position: { x: number; y: number }
  data: Record<string, any> & { key: string; label?: string }
}

export interface WorkflowEdge {
  id: string
  source: string
  target: string
  sourceHandle?: string | null
  targetHandle?: string | null
}

export interface Workflow {
  id: string
  name: string
  description: string
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  cron: string | null
  cronEnabled: boolean
  nextRunAt: number | null
  /** Folder the flow works in: agent nodes and JavaScript tools can create files here. */
  workspace: string | null
  /** Set when the flow is an automation: written as a prompt and edited on the automation screen. */
  automation: Automation | null
  createdAt: number
  updatedAt: number
}

/** @deprecated The automation's agent now decides how to report (report_in_chat, notify, save_to_knowledge). Kept so old data reads. */
export type AutomationDelivery = 'chat' | 'notify' | 'knowledge'

/** A flow written as a prompt: one agent step with exactly the tools, servers, knowledge and skills it may use. */
export interface Automation {
  prompt: string
  /** The saved agent it runs as (its instructions and model); null = Cloth. */
  agentId: string | null
  /** Built-in and custom tools, by name. */
  tools: string[]
  /** External MCP servers by id, each with the tools it may call (null = all of them). */
  servers: { id: string; tools: string[] | null }[]
  collectionIds: string[]
  skills: string[]
  /** @deprecated Ignored: the agent picks how to report with its reporting tools. Kept so old data reads. */
  deliver?: AutomationDelivery
  /** @deprecated Ignored (was where results went when `deliver` was 'knowledge'); save_to_knowledge uses `collectionIds`. */
  collectionId?: string | null
  /** Also run when this changes (null = only on its schedule or when run by hand). */
  watch: AutomationWatch | null
  /** May run commands: in a container on a copy of its folder, or here but only these commands (null = no commands). */
  commands: AutomationCommands | null
}

/** What an automation watches: a cheap check (a web page, an MCP tool's answer) every few minutes. (Watching a folder's files was retired.) */
export type AutomationWatch =
  | { kind: 'url'; url: string; everyMinutes: number }
  | { kind: 'mcp'; serverId: string; tool: string; args: Record<string, unknown>; everyMinutes: number }
  | { kind: 'file'; path: string; everyMinutes: number }
  | { kind: 'git'; repo: string; event: 'commits' | 'pr_review' | 'ci_failed'; everyMinutes: number }

/**
 * container: a Linux container on a copy of its folder; with `empty`, on a folder of its own that starts empty
 * (kept between runs, under Cloth's data folder) instead of one on this PC.
 */
export type AutomationCommands = { mode: 'container'; image: string; network: boolean; empty?: boolean } | { mode: 'allowlist'; allow: string[] }

/** A command an allowlisted automation may run: it starts with an allowed command and chains nothing else. */
export function commandAllowed(command: string, allow: string[]): boolean {
  const c = command.trim().replace(/\s+/g, ' ')
  if (!c || /[;&|`<>\n]|\$\(/.test(c)) return false
  return allow.some((a) => {
    const p = a.trim().replace(/\s+/g, ' ')
    return !!p && (c === p || c.startsWith(`${p} `))
  })
}

/** An automation drafted from a plain description, for the user to check before saving (nothing is saved). */
export interface AutomationDraft {
  /** 2–5 words, sentence case. */
  name: string
  /** The prompt rewritten as a clear instruction, and what it may use (only things that exist). */
  automation: Automation
  /** 5-field cron in local time (e.g. "30 8 * * 1-5"); null = only on changes or by hand. */
  cron: string | null
  /** A folder named in the description that exists on disk; else null. */
  workspace: string | null
}

export interface AutomationInput {
  name?: string
  automation?: Automation
  cron?: string | null
  cronEnabled?: boolean
  workspace?: string | null
}

export type NodeRunStatus = 'pending' | 'running' | 'waiting' | 'ok' | 'error' | 'skipped'

export interface NodeRunTrace {
  nodeId: string
  key: string
  type: WorkflowNodeType
  status: NodeRunStatus
  input?: unknown
  output?: unknown
  error?: string
  startedAt?: number
  durationMs?: number
  /** Loop nodes: iterations run. Body nodes: times the node ran across iterations. */
  iterations?: number
  /** Retry attempts performed before succeeding or failing. */
  retries?: number
}

export interface WorkflowRun {
  id: string
  workflowId: string
  trigger: 'manual' | 'cron' | 'mcp' | 'change' | 'webhook' | 'file'
  status: 'running' | 'waiting' | 'ok' | 'error'
  input: unknown
  output: unknown
  nodes: NodeRunTrace[]
  error: string | null
  /** Saved completed-node outputs for resuming paused approval nodes or failed runs. */
  checkpoint?: { results: Record<string, { output: unknown; branch?: string }>; waitingNodeId?: string }
  /** The workspace this run used, and the files it created or changed there (absolute paths). */
  workspace?: string | null
  files?: string[]
  /** How an automation's run reported, set when it ends (empty: it had nothing to report). Absent on older runs. */
  reports?: WorkflowRunReport[]
  startedAt: number
  finishedAt: number | null
}

/** One way an automation's run reported: a chat it opened, a notification, or a note saved to Knowledge. */
export type WorkflowRunReport = { kind: 'chat'; chatId: string; title: string } | { kind: 'notify'; title?: string } | { kind: 'knowledge'; collection: string; title: string }

/** A run at a glance, for the Flows overview. */
export interface WorkflowRunSummary {
  id: string
  workflowId: string
  trigger: WorkflowRun['trigger']
  status: WorkflowRun['status']
  startedAt: number
  durationMs: number | null
  /** Steps that ran. */
  steps: number
  error: string | null
  /** Label of the step that failed. */
  failedStep: string | null
}

export interface WorkflowOverview {
  /** Per flow: its last 10 runs (newest first) and its scheduled runs in the next 7 days. */
  flows: { id: string; runs: WorkflowRunSummary[]; upcoming: number[] }[]
  /** The latest runs across every flow, newest first. */
  recent: WorkflowRunSummary[]
}

export type WorkflowEvent =
  | { type: 'run'; run: WorkflowRun }
  /**
   * An automation finished (`chatId` when its agent reported in a chat). `notify` when its agent asked for a desktop
   * notification (then `title` and `summary` are that notification's) or the run failed.
   */
  | { type: 'automation'; workflowId: string; name: string; runId: string; ok: boolean; summary: string; chatId: string | null; notify: boolean; title?: string }
  | { type: 'schedule'; workflowId: string; nextRunAt: number | null }

// ─── Settings & MCP ───────────────────────────────────────────────────────────

/** A level of model and effort the chat agent can pick for delegated work. */
export interface AgentTier {
  /** Stable id: the defaults' are light/medium/careful/heavy; new ones are tier_<random>. */
  id: string
  name: string
  /** null = the model of the chat that delegates. */
  model: ModelRef | null
  /** null = the chat's effort. */
  thinking: ThinkingLevel | null
  /** When to pick it (shown to the agent choosing a tier). */
  purpose: string
  /** Extra rules every job at this tier follows (added to the subagent's system prompt). */
  instructions: string
}

const TIER_BASE_RULES = [
  "- Do exactly the job in the brief. Don't widen the scope, refactor neighbouring code or \"improve\" unrelated things.",
  "- Don't make visual or UX design decisions the brief doesn't settle: report the open question instead of guessing.",
  '- Verify before reporting: build, run the tests or exercise the code path when the project allows it, and say which command you ran and what it showed.'
].join('\n')

/** The default tiers' instructions, by tier id. */
export const DEFAULT_TIER_INSTRUCTIONS: Record<string, string> = {
  light: TIER_BASE_RULES,
  medium: TIER_BASE_RULES,
  careful: `${TIER_BASE_RULES}\n- Before editing, list the invariants and edge cases the change must keep; check each one after the change.`,
  heavy: `${TIER_BASE_RULES}\n- For bugs: reproduce first, confirm the root cause, then fix the cause, not the symptom. If you can't reproduce it, say so and give your strongest hypothesis with its evidence.`
}

export interface Settings {
  defaultModel: ModelRef | null
  /** The design system new projects follow (null = none). */
  defaultDesignId: string | null
  embeddingModel: ModelRef | null
  webEngine: WebEngine
  /** External SearXNG base URL; empty = use the bundled sidecar. */
  searxngUrl: string
  /** Custom Obscura binary; empty = use the bundled one. */
  obscuraPath: string
  /** PEM CA certificate path trusted by web search/fetch; empty uses defaults. */
  webCaCertPath: string
  webResults: number
  /** Let web_fetch reach localhost / private network addresses. */
  webAllowPrivate: boolean
  examplesLoaded: boolean
  /** A hash of the bundled example docs last loaded, so a release's updated docs are loaded once. */
  examplesHash: string
  mcpEnabled: boolean
  mcpPort: number
  mcpRequireToken: boolean
  /** External MCP servers Cloth connects to as a client (their tools go to chats). */
  mcpClients: McpClientConfig[]
  chunkSize: number
  chunkOverlap: number
  /** Summarise older chat turns automatically when a conversation nears the model's context window. */
  autoCompact: boolean
  /** Name chats with a short AI-written summary of what they're about. */
  aiTitles: boolean
  /** Model that writes chat titles; null = the chat's own model. */
  titleModel: ModelRef | null
  /** Models pinned at the top of the model picker ("providerId::modelId"). */
  starredModels: string[]
  /** Model used by the generate_image tool and the image playground. */
  imageModel: ModelRef | null
  /** Which container program container chats use: whichever answers first, Docker Desktop's, or Rancher Desktop's (docker or nerdctl). */
  containerRuntime: ContainerRuntime
  /** Let paired phones connect over the network (home Wi-Fi / Tailscale). */
  remoteEnabled: boolean
  remotePort: number
  /** Keep the PC from sleeping while a phone is connected. */
  remoteKeepAwake: boolean
  /** Swatches (pages chats make) open on other devices on the network, not only this PC. */
  swatchNetwork: boolean
  swatchPort: number
  /** The chat background: a theme id, or 'none'. */
  chatTheme: string
  /** Themes added in Settings or by the chat agent (the built-in ones aren't stored). */
  chatThemes: import('./chat-themes').ChatTheme[]
  /** How much of the background shows through behind the chat: 0.1 (faint) to 1. */
  chatThemeStrength: number
  /** Dashboard: the chart colour slot each model got first ("providerId/modelId" → slot), kept so colours never move. */
  chartModelSlots: Record<string, number>
  /** Subagents (the chat agent's `task` tool). */
  subagents: SubagentSettings
  /** Tiers the chat agent picks from when it delegates (cheapest first). */
  agentTiers: AgentTier[]
  /** The permission mode new chats start in (a project's defaults win). */
  defaultPermissions: Permissions
  /** Formatters and linters run on the code agents change (Settings → Chat). */
  codeChecks: import('./formatters').CodeChecks
  /** The folder new chats open in when nothing else picks one (null = they ask). */
  defaultWorkspace: string | null
  /** Languages the user works in (first-run setup): language servers found on this PC run only for these. Empty = any found. */
  languages: import('./onboarding').LanguageId[]
  /** First-run setup's progress; null = never opened. */
  onboarding: import('./onboarding').OnboardingState | null
  /** Optional spend guardrails (USD): warn when daily spend crosses dailyLimitUsd, pause auto-continue when a chat run crosses runLimitUsd. */
  spendGuardrails?: { dailyLimitUsd: number | null; runLimitUsd: number | null }
  /** Optional Hugging Face access token for downloading gated local models. */
  hfToken?: string
}

export interface SubagentSettings {
  /** New chats start with subagents on. */
  enabledByDefault: boolean
  /** null = the same model as the chat that delegates. */
  model: ModelRef | null
  /** 'inherit' = the delegating chat's thinking level. */
  thinking: ThinkingLevel | 'inherit'
  /** Agent turns a subagent may take before it has to report. */
  maxTurns: number
  /** Subagents running at once across all chats; extra tasks wait their turn. */
  maxParallel: number
  /** @deprecated Read through maxDelegatedAccess: false = delegated jobs are Readers. Kept in step with maxAccess. */
  allowWorkers: boolean
  /** The most a delegated job may do: read, also edit files, or also run commands (the chat's own access still caps it). */
  maxAccess?: import('./access').AgentAccess
  /** The model verifiers (Spec → Ship's checks) run on; ideally another family than the one that built. null = as other subagents. */
  reviewModel?: ModelRef | null
  /** Automatically dispatch a scoped conflict-resolver worker when a parallel worktree merge hits conflicts (default true). */
  autoResolveConflicts?: boolean
  /** Extra instructions every subagent gets. */
  instructions: string
}

export interface McpStatus {
  running: boolean
  url: string
  port: number
  token: string
  requireToken: boolean
  error: string | null
  tools: { name: string; description: string }[]
  recent: McpCallLog[]
  /** When the port is taken: the next free one to offer instead. */
  suggestedPort: number | null
  /** Apps that have connected to Cloth's server, most recent first. */
  apps: McpApp[]
}

export interface McpApp {
  /** What the app calls itself in the MCP handshake (e.g. "claude-code"). */
  name: string
  lastSeen: number
  calls: number
}

export interface McpCallLog {
  at: number
  tool: string
  args: unknown
  ok: boolean
  durationMs: number
  error?: string
  /** "in": an app called Cloth's server; "out": Cloth called an external server. */
  direction?: 'in' | 'out'
  /** The app (in) or the server (out). */
  peer?: string
}

export interface AppInfo {
  version: string
  dataDir: string
  /** The user's config folder (~/.cloth): settings.json, mcp.json, agents/, rules/, AGENTS.md. */
  configDir: string
  /** Where skills live, shared with other tools (~/.agents/skills). */
  skillsDir: string
  /** ast-grep rule files here are checked after every edit, in every folder. */
  rulesDir: string
  /** Files in the config folder that couldn't be read (Cloth keeps using their last good version). */
  configProblems: { file: string; message: string }[]
  platform: string
  electron: string
  node: string
}

/** Where Cloth stands on updates from its GitHub releases. */
export interface UpdateStatus {
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'
  current: string
  /** False in a dev build or a platform that can't update itself: checking only says so. */
  supported: boolean
  /** The newer version, once one is found. */
  version?: string
  /** Bytes to download for it. */
  size?: number
  progress?: { transferred: number; total: number }
  error?: string
  /** When the last check finished (ms). */
  checkedAt?: number
}

// ─── Tools ────────────────────────────────────────────────────────────────────

export type ToolParamType = 'string' | 'number' | 'boolean' | 'json'

export interface ToolParam {
  name: string
  type: ToolParamType
  description: string
  required: boolean
}

export type CustomToolKind = 'http' | 'javascript' | 'command' | 'prompt'

export interface CustomTool {
  id: string
  name: string
  description: string
  kind: CustomToolKind
  params: ToolParam[]
  config: Record<string, any>
  enabled: boolean
  /** Who made it: the user on the Tools page, or a model (chat `tool_create` / MCP). */
  createdBy: ToolOrigin
  createdAt: number
  updatedAt: number
}

export type ToolOrigin = 'user' | 'chat' | 'mcp'

export type CustomToolInput = Pick<CustomTool, 'name' | 'description' | 'kind' | 'params' | 'config'> & { enabled?: boolean }

export interface BuiltinToolInfo {
  name: string
  label: string
  description: string
  group: 'knowledge' | 'skills' | 'web' | 'workspace' | 'planning' | 'modeling' | 'tools' | 'hub'
  availability: string
  /** Where an agent can call it: chats, subagents, flow Agent steps, and apps connected to Cloth over MCP. */
  where: ToolWhere
  schema: unknown
}

export interface ToolWhere {
  chats: boolean
  subagents: boolean
  flows: boolean
  apps: boolean
}

/** Calls of one tool over the last 30 days, from every source (chats, flows, MCP…). */
export interface ToolUsage {
  calls: number
  errors: number
  lastAt: number
  /** Calls per day for the last 14 days, oldest first. */
  daily: number[]
}

export interface ToolRunResult {
  ok: boolean
  output: string
  durationMs: number
  error?: string
}

// ─── Web search ───────────────────────────────────────────────────────────────

export type WebEngine = 'searxng' | 'obscura'

export interface WebResult {
  title: string
  url: string
  snippet: string
  engine?: string
}

export interface WebSearchResult {
  engine: WebEngine
  query: string
  results: WebResult[]
  tookMs: number
}

export interface WebStatus {
  engine: WebEngine
  searxng: { bundled: boolean; external: string | null; running: boolean; starting: boolean; url: string | null; error: string | null; version: string | null }
  obscura: { available: boolean; path: string | null; version: string | null; error: string | null }
}

// ─── Usage & dashboard ────────────────────────────────────────────────────────

/** Where a model call / tool call / skill use came from. */
export type UsageSource = 'chat' | 'workflow' | 'skills' | 'knowledge' | 'mcp' | 'builder' | 'tools' | 'other'
export type UsageRange = '24h' | '7d' | '30d' | '90d' | 'all'

export interface DashboardTotals {
  calls: number
  errors: number
  inputTokens: number
  outputTokens: number
  cacheTokens: number
  embedTokens: number
  /** input + output (+ cache) tokens of model calls, plus embedding tokens. */
  tokens: number
  cost: number
  /** Tokens from models with no known price (local models, or pricing not set). */
  unpricedTokens: number
  avgLatencyMs: number | null
  toolCalls: number
  toolErrors: number
  skillUses: number
}

export interface DashboardStats {
  range: UsageRange
  since: number | null
  generatedAt: number
  totals: DashboardTotals
  /** Same totals for the preceding period of equal length (null for "all"). */
  previous: DashboardTotals | null
  bucket: 'hour' | 'day'
  /** Per bucket; bySource and byModel split the same tokens (by UsageSource, and by "providerId/modelId" for model calls). */
  timeline: { t: number; input: number; output: number; calls: number; errors: number; cost: number; bySource: Partial<Record<UsageSource, number>>; byModel: Record<string, number> }[]
  models: {
    providerId: string
    provider: string
    modelId: string
    calls: number
    errors: number
    input: number
    output: number
    cost: number
    priced: boolean
    avgLatencyMs: number | null
    lastUsed: number
  }[]
  tools: { name: string; kind: string; calls: number; errors: number; avgMs: number | null; lastUsed: number }[]
  skills: { name: string; uses: number; via: Record<string, number>; lastUsed: number }[]
  sources: { source: UsageSource; calls: number; tokens: number; cost: number }[]
  /** Model + tool calls by local hour of day, 0–23. */
  hours: number[]
  workflows: {
    runs: number
    ok: number
    errors: number
    avgMs: number | null
    scheduled: number
    top: { id: string; name: string; runs: number; errors: number; avgMs: number | null; lastRun: number }[]
  }
  inventory: { providers: number; models: number; collections: number; documents: number; chunks: number; skills: number; customTools: number; workflows: number; chats: number }
  recent: { at: number; kind: 'llm' | 'embed' | 'tool' | 'skill'; source: UsageSource; label: string; detail: string; ok: boolean }[]
}

// ─── Remote (phone app) ───────────────────────────────────────────────────────

export interface RemoteDevice {
  id: string
  name: string
  platform: string
  createdAt: number
  lastSeenAt: number | null
  /** Paired but has not connected yet (the QR code is still valid). */
  pending: boolean
  connected: boolean
}

export interface RemoteHostAddress {
  address: string
  /** 'Wi-Fi / LAN', 'Tailscale', or the adapter name. */
  label: string
  kind: 'lan' | 'tailscale' | 'other'
}

export interface RemoteStatus {
  enabled: boolean
  running: boolean
  port: number
  error: string | null
  hosts: RemoteHostAddress[]
  devices: RemoteDevice[]
  keepAwake: boolean
}

export interface RemotePairing {
  deviceId: string
  /** cloth://pair?d=… — encoded in the QR code. */
  link: string
  expiresAt: number
  hosts: RemoteHostAddress[]
}

export interface RemoteDirEntry {
  name: string
  path: string
  dir: boolean
  size?: number
}

// ─── Chat side panel: terminals, files, git ───────────────────────────────────

export interface TerminalInfo {
  id: string
  sessionId: string
  title: string
  /** Where the shell started (inside the container for container chats). */
  cwd: string
  container: boolean
  running: boolean
  exitCode: number | null
  /** A command the agent started with run_in_background: output only, and Stop ends it. */
  background?: boolean
  command?: string
}

export type TerminalEvent = { type: 'data'; id: string; data: string } | { type: 'exit'; id: string; code: number | null } | { type: 'opened'; terminal: TerminalInfo } | { type: 'closed'; id: string; sessionId: string }

export interface WorkspaceEntry {
  name: string
  /** Relative to the workspace root, '/'-separated. */
  path: string
  dir: boolean
  size: number
  /** Matched by .gitignore (or a dependency/build folder): shown dimmed. */
  ignored: boolean
}

export interface WorkspaceFile {
  path: string
  size: number
  kind: 'text' | 'image' | 'binary'
  text?: string
  truncated?: boolean
  mimeType?: string
  /** Base64, for images. */
  data?: string
}

export interface WorkspaceRoot {
  /** The folder the panel shows: the chat's folder, or its container copy. */
  path: string | null
  container: boolean
  /** The chat's own folder on this PC (git works here). */
  folder: string | null
}

export interface GitFile {
  path: string
  /** For renames: the old path. */
  from?: string
  /** Index and worktree status letters (porcelain: M A D R C U ?, '.' = unchanged). */
  index: string
  worktree: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  conflicted: boolean
}

export interface GitStatus {
  repo: boolean
  root: string | null
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  files: GitFile[]
}

/** A repository in a chat's folder, for the Git panel's switcher. */
export interface GitRepo {
  /** Relative to the chat's folder, with forward slashes; '' for the folder's own repository. */
  path: string
  name: string
  /** Its top folder, absolute. */
  root: string
  branch: string | null
  /** Changed files (staged or not). */
  changes: number
  ahead: number
  behind: number
}

export interface GitCommit {
  hash: string
  subject: string
  author: string
  when: string
}

/** A branch for the Git panel's switcher: local ones, then remote ones with no local branch yet. */
export interface GitBranch {
  /** `feature/x`, or `origin/feature/x` for a remote one. */
  name: string
  current: boolean
  remote: boolean
  /** The remote branch a local one tracks. */
  upstream: string | null
  /** Its last commit, relative ("2 days ago"). */
  when: string
}

/** A git worktree checked out for the repository (main checkout or a linked worktree). */
export interface GitWorktree {
  /** Absolute path to the worktree directory. */
  path: string
  /** Short branch name (without `refs/heads/`), or null when detached. */
  branch: string | null
  /** Short HEAD commit hash (7 chars), or empty string if unborn/bare. */
  head: string
  /** True for the repository's primary (main) checkout. */
  main: boolean
  /** True when this worktree is the chat's currently active checkout. */
  current: boolean
  /** True when the entry is a bare repository. */
  bare?: boolean
  /** True when the worktree folder is missing/prunable. */
  prunable?: boolean
}

// ─── External MCP servers (Cloth as a client) ─────────────────────────────────

export interface McpClientConfig {
  id: string
  /** Short name; also the prefix of its tools (mcp__name__tool). */
  name: string
  /** How Cloth reaches it: a program it starts (stdio, the default) or a server at a web address (HTTP). */
  transport?: 'stdio' | 'http'
  /** stdio: the program and its arguments. */
  command: string
  args: string[]
  env: Record<string, string>
  /** http: the server's address, and headers sent with every request (e.g. Authorization). */
  url?: string
  headers?: Record<string, string>
  /**
   * http: OAuth sign-in. Servers that support it (Datadog, Linear, Notion, …) need nothing here: Cloth discovers
   * the sign-in and registers itself. Set a client id (and secret) for servers that need one made by hand, and a
   * fixed callback port when that client only accepts one redirect address.
   */
  oauth?: { clientId?: string; clientSecret?: string; callbackPort?: number; scope?: string }
  /** On: every chat, agent and automation may use it (a chat can still turn it off for itself). Off: never started. */
  enabled: boolean
  /** No longer used (every switched-on server is in every chat); kept so older settings still load. */
  defaultOn: boolean
  /** Ask before each tool call, or let calls run. */
  approval: 'ask' | 'auto'
}

/** A server Cloth knows how to set up (the MCP page's "Add …" buttons): its config, plus what it still needs. */
export type McpPreset = Omit<McpClientConfig, 'id'> & {
  /** One line on what it gives chats. */
  about?: string
  /** It needs an access token (sent as Authorization: Bearer …): adding it opens the form to paste one. */
  needsToken?: boolean
  /** The token goes in this query parameter of the address instead of a header (e.g. `userToken`). */
  tokenQuery?: string
}

/** The name an agent sees for an external server's tool. */
export function mcpToolName(server: string, tool: string): string {
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]+/g, '_')
  return `mcp__${clean(server)}__${clean(tool)}`.slice(0, 64)
}

export interface McpClientStatus {
  id: string
  /** 'auth': the server wants the user to sign in (Sign in on the MCP page opens the browser). */
  state: 'off' | 'starting' | 'ready' | 'error' | 'auth'
  error: string | null
  /** Cloth holds a sign-in (OAuth tokens) for this server. */
  signedIn?: boolean
  /** readOnly: the server marks the tool as one that only reads (MCP's readOnlyHint). */
  tools: { name: string; description: string; inputSchema?: Record<string, unknown>; readOnly?: boolean }[]
  /** The tools it listed when it last ran (kept between runs), so a server not running yet still shows what it offers. */
  knownTools: { name: string; description: string; readOnly?: boolean }[]
}

// ─── Run (local models with llama.cpp's llama-server) ────────────────────────

export type RunnerBuiltin = 'bonsai-2-27b' | 'bonsai-2.5-27b' | 'qwen4-35b-a3b'

export interface RunnerSampling {
  temp?: number
  topP?: number
  topK?: number
  minP?: number
}

export interface Runner {
  id: string
  name: string
  builtin: RunnerBuiltin | null
  /** llama-server(.exe), or the folder holding it. */
  serverPath: string | null
  /** The .gguf model file. */
  modelPath: string | null
  /** Vision projector (.gguf), if any. */
  mmprojPath: string | null
  /** e.g. 'ROCm0', 'Vulkan0'; null = llama.cpp's default. */
  device: string | null
  gpuLayers: number
  contextSize: number
  port: number
  flashAttention: boolean
  sampling: RunnerSampling
  /** More llama-server arguments; quotes group words ("a b" or 'a b'). */
  extraArgs: string
  /** The model id the server answers to (and chats use). */
  alias: string
  /** Offer it in the chat model picker while it runs. */
  useInChats: boolean
  /**
   * How much the model thinks before answering, for models whose template allows it: 'default' leaves
   * it to the model; 'off'/'on' for models that can turn thinking off; 'low'/'medium'/'high'/'xhigh' for
   * those with a reasoning effort.
   */
  reasoning: RunnerReasoning
  /** Runner role: 'chat' (default), 'embedding' (--embedding), or 'reranking' (--reranking). */
  mode?: 'chat' | 'embedding' | 'reranking'
  /** Concurrent request slots (--parallel) and continuous batching. */
  parallel?: number
  /** KV cache quantization (-ctk / -ctv), e.g. 'q8_0' or 'q4_0'. */
  kvQuant?: 'f16' | 'q8_0' | 'q4_0'
  /** Prompt cache reuse minimum chunk size (--cache-reuse). */
  cacheReuse?: number
  /** Optional smaller draft GGUF model for speculative decoding (-md). */
  draftModelPath?: string | null
  /** Max draft tokens per step for speculative decoding (--draft-max). */
  draftMax?: number
  /** Automatically stop this runner after N idle minutes to reclaim GPU VRAM (0 = never). */
  idleMinutes?: number
  /** Automatically start this runner on demand when selected by a chat or workflow. */
  autoStart?: boolean
  /** CPU threads for layers not on the GPU (-t); unset lets llama.cpp decide. */
  threads?: number
  /** Logical batch size (-b); unset keeps llama.cpp's default. */
  batchSize?: number
  /** Most tokens spent thinking per reply (--reasoning-budget); unset or -1 is unlimited. Ignored when reasoning is off. */
  reasoningBudget?: number
  /** Where the model came from, when added from Hugging Face. */
  source: { repo: string; quant: string } | null
  createdAt: number
  updatedAt: number
}

export type RunnerReasoning = 'default' | 'off' | 'on' | 'low' | 'medium' | 'high' | 'xhigh'

/**
 * Built-in models that accept only some reasoning levels, in order: the runner offers just these, starts on
 * the last, and chats that use the model pick from the same ones. Bonsai 2 takes low, medium and xhigh.
 */
export const RUNNER_LEVELS: Partial<Record<RunnerBuiltin, ('low' | 'medium' | 'xhigh')[]>> = {
  'bonsai-2-27b': ['low', 'medium', 'xhigh'],
  'bonsai-2.5-27b': ['low', 'medium', 'xhigh']
}
/** What a model's chat template allows: an effort level, thinking on/off, or nothing to set. */
export type ReasoningKind = 'levels' | 'toggle' | null
/** An effort level a chat template can take, lowest first. */
export type ReasoningLevel = 'low' | 'medium' | 'high' | 'xhigh'
export const REASONING_LEVELS: readonly ReasoningLevel[] = ['low', 'medium', 'high', 'xhigh']

export type RunnerInput = Partial<Omit<Runner, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>> & { name: string }
export type RunnerPatch = Partial<Omit<Runner, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>>

export interface RunnerStatus {
  id: string
  state: 'stopped' | 'starting' | 'running' | 'error'
  pid?: number
  /** http://127.0.0.1:<port> while starting or running. */
  url?: string
  error?: string
  startedAt?: number
  lastTokensPerSecond?: number
}

/** A device from `llama-server --list-devices`. */
export interface RunDevice {
  /** What --device takes, e.g. 'ROCm0'. */
  id: string
  description: string
  totalMiB: number
  freeMiB: number
}

export interface RunDetection {
  runtime: { found: boolean; path: string | null; version?: string }
  model: { found: boolean; path: string | null; mmprojPath: string | null }
}

export type RuntimeBackend = 'hip-radeon' | 'vulkan' | 'cuda-12.4' | 'cpu'

export interface RuntimeOptions {
  /** Release tag, e.g. 'b6500'. */
  tag: string
  /** Where the files come from (the release page). */
  source: string
  assets: { backend: RuntimeBackend; name: string; size: number; url: string }[]
}

export interface ModelDownloadInfo {
  /** Folder the files go into. */
  dir: string
  source: string
  files: {
    name: string
    url: string
    /** Bytes; 0 when the server didn't say. */
    size: number
    /** Bytes already downloaded (a partial download resumes from here). */
    present: number
    /** The vision projector: downloaded when it exists. */
    optional: boolean
  }[]
}

export type RunEvent =
  | { type: 'status'; status: RunnerStatus }
  | { type: 'log'; id: string; lines: string[] }
  | {
      type: 'progress'
      kind: 'runtime' | 'model' | 'engine'
      id: string
      /** File being fetched or unpacked. */
      file?: string
      received: number
      total: number
      state: 'downloading' | 'extracting' | 'done' | 'error' | 'cancelled'
      error?: string
    }

// ─── Run: engines, hardware, model search ─────────────────────────────────────

/** Which llama.cpp: the official ggml-org builds or PrismML's fork (needed for ternary models like Bonsai). */
export type EngineFlavour = 'official' | 'prism'
/** The kind of build: what hardware it uses. */
export type EngineBackend = 'vulkan' | 'rocm' | 'cuda' | 'cpu' | 'metal'

export interface EngineBuild {
  flavour: EngineFlavour
  /** Release tag, e.g. 'b11755' or 'prism-b10787-73bfe6c'. */
  tag: string
  backend: EngineBackend
  /** llama-server(.exe). */
  path: string
  installedAt: number
}

export interface EngineRelease {
  flavour: EngineFlavour
  tag: string
  publishedAt: string
  /** The release page. */
  url: string
  /** Download size per backend this release has for this PC. */
  sizes: Partial<Record<EngineBackend, number>>
}

export interface EnginesState {
  installed: EngineBuild[]
  /** The build new models use. */
  current: { flavour: EngineFlavour; backend: EngineBackend } | null
  /** Latest releases, once checked (null when not checked or offline). */
  latest: Partial<Record<EngineFlavour, EngineRelease>> | null
  checkedAt: number | null
  /** Why the last check found no releases (GitHub's hourly limit, offline), if it failed. */
  checkError?: string | null
  autoCheck: boolean
}

/** What this PC is using right now: the Models page's meter. */
export interface SystemUsage {
  cpuPct: number
  cores: number
  ramUsedMiB: number
  ramTotalMiB: number
  /** The main GPU's memory: its total, and about how much Cloth's running local models take (from their files and context). */
  gpu: { name: string; totalMiB: number; usedMiB: number } | null
  /** Runners loaded now, with about how much memory each takes. */
  loaded: { id: string; name: string; aboutMiB: number }[]
}

/** A .gguf file in Cloth's models folder, for adding from disk. */
export interface LocalModelFile {
  path: string
  name: string
  size: number
  /** A vision projector (mmproj) rather than a model. */
  projector: boolean
}

export interface Hardware {
  gpus: { name: string; totalMiB: number; freeMiB: number | null; vendor: 'amd' | 'nvidia' | 'intel' | 'apple' | 'other' }[]
  ramMiB: number
  /** The build that suits the main GPU. */
  recommendedBackend: EngineBackend
  /** Where the GPU numbers came from: llama.cpp's own device list, or Windows. */
  source: 'llama' | 'system' | 'none'
}

export interface HubModel {
  /** e.g. 'unsloth/Qwen3-8B-GGUF'. */
  id: string
  author: string
  name: string
  downloads: number
  likes: number
  gated: boolean
  /** Parameter count, when known. */
  params: number | null
  architecture: string | null
  contextLength: number | null
  reasoning: ReasoningKind
  /** It makes pictures (a diffusion model): Lemonade runs it, not llama.cpp. */
  image?: boolean
}

export type HubFit = 'gpu' | 'ram' | 'too-big'

export interface HubFileGroup {
  /** e.g. 'Q4_K_M'. */
  quant: string
  /** One file, or the shards of a split model in order. */
  files: { path: string; size: number }[]
  size: number
  fit: HubFit
  /** GB of memory it needs with a 32K context (estimate). */
  needGB: number
  recommended: boolean
}

export interface HubFiles {
  repo: string
  groups: HubFileGroup[]
  /** Vision projectors in the repo (mmproj). */
  projectors: { path: string; size: number }[]
}

/** What a runner's model file says about itself (read from the GGUF header). */
export interface ModelMeta {
  architecture: string | null
  name: string | null
  /** The context it was trained for. */
  trainedContext: number | null
  /** Bytes the context cache needs per token (f16), when the header says enough to work it out. */
  kvBytesPerToken: number | null
  fileBytes: number
  projectorBytes: number
  reasoning: ReasoningKind
  /** The effort levels its chat template accepts (Bonsai 2.5: low, medium, xhigh); absent when it doesn't say. */
  reasoningLevels?: ReasoningLevel[]
  /** The level the template uses when none is set (Bonsai 2.5: xhigh). */
  reasoningDefault?: ReasoningLevel
  /** Its template can turn thinking off (`enable_thinking`). */
  thinkingOff?: boolean
}

// ─── Lemonade Server (local multi-backend model manager) ─────────────────────

export type LemonadeState = 'stopped' | 'starting' | 'running' | 'external' | 'error'

export interface LemonadeLoadedModel {
  model_name: string
  checkpoint?: string
  type?: string
  device?: string
  backend_url?: string
  last_use?: number
  recipe?: string
  recipe_options?: Record<string, unknown>
}

export interface LemonadeStatus {
  state: LemonadeState
  installed: boolean
  binaryPath: string | null
  version: string | null
  port: number
  url: string
  managed: boolean
  pid?: number
  error?: string
  loadedModels: LemonadeLoadedModel[]
  maxLoadedModels?: Record<string, number>
}

export interface LemonadeModel {
  id: string
  checkpoint?: string
  recipe?: string
  sizeGB?: number
  downloaded: boolean
  loaded: boolean
  suggested?: boolean
  labels: string[]
  mmproj?: string
  /** The context it runs with: its saved ctx_size, else Lemonade's default. */
  contextWindow?: number
  /** The most context the model takes (its trained length). */
  maxContextWindow?: number
  /** The options Lemonade loads it with: what was saved for it, else what it was registered with. */
  recipeOptions?: Record<string, unknown>
}

export interface LemonadeSystemInfo {
  osVersion?: string
  processor?: string
  physicalMemory?: string
  devices?: Record<string, unknown>
  recipes?: Record<string, unknown>
  raw?: Record<string, unknown>
}

export interface LemonadePullInput {
  modelName: string
  checkpoint?: string
  /** Every checkpoint by role (`main`, `text_encoder`, `vae`, ...), for a `user.*` model of several files. */
  checkpoints?: Record<string, string>
  /** `local_path` when the checkpoints are absolute paths of files already on disk. */
  source?: 'local_path'
  labels?: string[]
  /** The model's own recipe options, such as an image model's steps and CFG scale. */
  recipeOptions?: Record<string, string | number>
  recipe?: string
  mmproj?: string
  reasoning?: boolean
  vision?: boolean
  embedding?: boolean
  reranking?: boolean
}

export interface LemonadeLoadInput {
  modelName: string
  ctxSize?: number
  llamacppBackend?: string
  llamacppArgs?: string
  /** An image (sd-cpp) model's settings: denoising steps, guidance, sampler, flow shift and default size. */
  steps?: number
  cfgScale?: number
  samplingMethod?: string
  flowShift?: number
  width?: number
  height?: number
  /** Extra stable-diffusion.cpp arguments. */
  sdcppArgs?: string
  saveOptions?: boolean
}

export interface LemonadeConfig {
  port: number
  binaryPath: string | null
  autoStart: boolean
  ctxSize?: number
  maxLoadedModels?: number
}

export type LemonadeEvent =
  | { type: 'status'; status: LemonadeStatus }
  | { type: 'log'; lines: string[] }
  | {
      type: 'progress'
      kind: 'install' | 'pull'
      id: string
      file?: string
      received: number
      total: number
      percent?: number
      state: 'downloading' | 'extracting' | 'done' | 'cancelled' | 'error'
      error?: string
    }

/** Curated local model preset offered in Add local model › Featured (and pinned in Local when PrismML). */
export interface FeaturedLocalModel {
  id: RunnerBuiltin
  name: string
  /** 'prism' runs on Cloth's managed PrismML llama.cpp backend; 'lemonade' pulls directly into Lemonade Server. */
  backend: 'prism' | 'lemonade'
  /** Pinned directly in Models › Local even before its weights are downloaded. */
  pinned: boolean
  repo: string
  quant: string
  /** Relative filename inside the HF repo (first shard for split GGUFs), used for Lemonade pulls. */
  modelFile: string
  /** Optional relative vision projector filename inside the HF repo. */
  mmprojFile: string | null
  weightsGB: number
  visionGB: number
  kvPer32K: number
  contextSize: number
  estSpeed: string
  note: string
  /** Tuned Lemonade llamacpp_args when `backend === 'lemonade'`. */
  llamacppArgs?: string
}

/** Result of automatically registering legacy non-PrismML llama.cpp runners into Lemonade on upgrade. */
export interface LemonadeMigrationResult {
  migrated: { runnerName: string; lemonadeName: string }[]
  skipped: number
}

/** Result of importing a local `.gguf` file from disk (auto-routed to Lemonade or PrismML). */
export type LocalImportResult =
  | { backend: 'lemonade'; name: string }
  | { backend: 'prism'; runner: Runner }
