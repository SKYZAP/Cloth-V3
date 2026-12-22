import type { ThinkingLevel } from './chat'
import type { McpClientConfig } from './mcp-servers'
import type { Permissions } from './projects'
import type { ContainerRuntime, ModelRef } from './providers'
import type { WebEngine } from './tools'

export interface AgentTier {
  id: string
  name: string
  model: ModelRef | null
  thinking: ThinkingLevel | null
  purpose: string
  instructions: string
}

const TIER_BASE_RULES = [
  "- Do exactly the job in the brief. Don't widen the scope, refactor neighbouring code or \"improve\" unrelated things.",
  "- Don't make visual or UX design decisions the brief doesn't settle: report the open question instead of guessing.",
  '- Verify before reporting: build, run the tests or exercise the code path when the project allows it, and say which command you ran and what it showed.'
].join('\n')

export const DEFAULT_TIER_INSTRUCTIONS: Record<string, string> = {
  light: TIER_BASE_RULES,
  medium: TIER_BASE_RULES,
  careful: `${TIER_BASE_RULES}\n- Before editing, list the invariants and edge cases the change must keep; check each one after the change.`,
  heavy: `${TIER_BASE_RULES}\n- For bugs: reproduce first, confirm the root cause, then fix the cause, not the symptom. If you can't reproduce it, say so and give your strongest hypothesis with its evidence.`
}

export interface Settings {
  defaultModel: ModelRef | null
  defaultDesignId: string | null
  embeddingModel: ModelRef | null
  webEngine: WebEngine
  searxngUrl: string
  obscuraPath: string
  webCaCertPath: string
  webResults: number
  webAllowPrivate: boolean
  examplesLoaded: boolean
  examplesHash: string
  mcpEnabled: boolean
  mcpPort: number
  mcpRequireToken: boolean
  mcpClients: McpClientConfig[]
  chunkSize: number
  chunkOverlap: number
  autoCompact: boolean
  aiTitles: boolean
  titleModel: ModelRef | null
  starredModels: string[]
  imageModel: ModelRef | null
  containerRuntime: ContainerRuntime
  remoteEnabled: boolean
  remotePort: number
  remoteKeepAwake: boolean
  swatchNetwork: boolean
  swatchPort: number
  chatTheme: string
  chatThemes: import('../chat-themes').ChatTheme[]
  chatThemeStrength: number
  chartModelSlots: Record<string, number>
  subagents: SubagentSettings
  agentTiers: AgentTier[]
  defaultPermissions: Permissions
  codeChecks: import('../formatters').CodeChecks
  defaultWorkspace: string | null
  languages: import('../onboarding').LanguageId[]
  onboarding: import('../onboarding').OnboardingState | null
  spendGuardrails?: { dailyLimitUsd: number | null; runLimitUsd: number | null }
  hfToken?: string
  toolkit3d?: Toolkit3dSettings
}

export interface Toolkit3dSettings {
  local3dUrl: string
  localAudioUrl: string
}

export interface SubagentSettings {
  enabledByDefault: boolean
  model: ModelRef | null
  thinking: ThinkingLevel | 'inherit'
  maxTurns: number
  maxParallel: number
  allowWorkers: boolean
  maxAccess?: import('../access').AgentAccess
  reviewModel?: ModelRef | null
  autoResolveConflicts?: boolean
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
  suggestedPort: number | null
  apps: McpApp[]
}

export interface McpApp {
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
  direction?: 'in' | 'out'
  peer?: string
}

export interface AppInfo {
  version: string
  dataDir: string
  configDir: string
  skillsDir: string
  rulesDir: string
  configProblems: { file: string; message: string }[]
  platform: string
  electron: string
  node: string
}

export interface UpdateStatus {
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'
  current: string
  supported: boolean
  version?: string
  size?: number
  progress?: { transferred: number; total: number }
  error?: string
  checkedAt?: number
}
