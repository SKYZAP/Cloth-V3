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
