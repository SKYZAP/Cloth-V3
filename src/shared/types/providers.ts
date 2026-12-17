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
