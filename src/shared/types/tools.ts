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
  createdBy: ToolOrigin
  waitingFrom?: string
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
  where: ToolWhere
  schema: unknown
}

export interface ToolWhere {
  chats: boolean
  subagents: boolean
  flows: boolean
  apps: boolean
}

export interface ToolPackCost {
  id: string
  tokens: number
  tools: { name: string; description: string; tokens: number }[]
}

export interface ToolPackReport {
  packs: ToolPackCost[]
  custom: number
  start: { tools: number; instructions: number; folder: string | null }
  model: { name: string; window: number } | null
}

export interface ToolUsage {
  calls: number
  errors: number
  lastAt: number
  daily: number[]
}

export interface ToolRunResult {
  ok: boolean
  output: string
  durationMs: number
  error?: string
}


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
