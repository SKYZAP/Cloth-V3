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
  embedding: boolean
  image?: boolean
  pricing?: { input: number; output: number; cacheRead?: number; cacheWrite?: number } | null
  listPrice?: { input: number; output: number; cacheRead: number; cacheWrite: number }
  contextSource?: 'server' | 'catalog' | 'guess'
  efforts?: ('low' | 'medium' | 'high' | 'xhigh')[]
  offEffort?: 'none' | null
}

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
  local?: boolean
  runnerId?: string
  builtinProviderId?: string
  authType?: 'api_key' | 'oauth' | 'ambient' | 'none'
}

export interface ProviderInput {
  name: string
  kind: ProviderKind
  baseUrl: string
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
  builtinProviderId?: string
  oauth?: boolean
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
      options?: { id: string; label: string }[]
    }
  | { type: 'changed'; providerId: string }

export interface ProviderTestResult {
  ok: boolean
  latencyMs: number
  message: string
  models?: ModelInfo[]
}
