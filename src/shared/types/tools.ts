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
