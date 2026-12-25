export type McpRule = 'allow' | 'ask' | 'off'

export interface McpRules {
  read: McpRule
  change: McpRule
}

export interface McpClientConfig {
  id: string
  name: string
  transport?: 'stdio' | 'http'
  command: string
  args: string[]
  env: Record<string, string>
  url?: string
  headers?: Record<string, string>
  oauth?: { clientId?: string; clientSecret?: string; callbackPort?: number; scope?: string }
  enabled: boolean
  defaultOn: boolean
  approval: 'ask' | 'auto'
  rules?: McpRules
}

export type McpPreset = Omit<McpClientConfig, 'id'> & {
  about?: string
  needsToken?: boolean
  tokenQuery?: string
}

export function mcpToolName(server: string, tool: string): string {
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]+/g, '_')
  return `mcp__${clean(server)}__${clean(tool)}`.slice(0, 64)
}

export const isMcpTool = (name: string): boolean => name.startsWith('mcp__')

export interface McpClientStatus {
  id: string
  state: 'off' | 'starting' | 'ready' | 'error' | 'auth'
  error: string | null
  signedIn?: boolean
  tools: { name: string; description: string; inputSchema?: Record<string, unknown>; readOnly?: boolean }[]
  knownTools: { name: string; description: string; readOnly?: boolean }[]
}
