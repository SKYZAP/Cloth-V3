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
