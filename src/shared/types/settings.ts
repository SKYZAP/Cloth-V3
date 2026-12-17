import type { ThinkingLevel } from './chat'
import type { McpClientConfig } from './mcp-servers'
import type { Permissions } from './projects'
import type { ContainerRuntime, ModelRef } from './providers'
import type { WebEngine } from './tools'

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
  chatThemes: import('../chat-themes').ChatTheme[]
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
  codeChecks: import('../formatters').CodeChecks
  /** The folder new chats open in when nothing else picks one (null = they ask). */
  defaultWorkspace: string | null
  /** Languages the user works in (first-run setup): language servers found on this PC run only for these. Empty = any found. */
  languages: import('../onboarding').LanguageId[]
  /** First-run setup's progress; null = never opened. */
  onboarding: import('../onboarding').OnboardingState | null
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
  maxAccess?: import('../access').AgentAccess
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
