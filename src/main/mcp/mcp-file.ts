import type { McpClientConfig } from '@shared/types'
import { mapSecrets, mapUrlSecrets } from '../core/secret-fields'
import { newId } from '../core/context'

/*
 * ~/.cloth/mcp.json: the MCP servers Cloth uses, in the `mcpServers` shape Claude Code, Cursor and GitHub
 * Copilot use, plus Cloth's own fields (`disabled`, `approval`, `oauth`). Secrets never go in the file: each is
 * written as `${secret:<server>.<where>.<name>}` and its value is kept encrypted in Cloth's data folder. A plain
 * value someone types into the file works too; Cloth moves it out of the file the next time it saves.
 */

export interface McpFileEntry {
  type?: 'stdio' | 'http' | 'streamable-http' | 'sse'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  /** Cloth: the server is never started. */
  disabled?: boolean
  /** Cloth: "auto" runs its tools without asking; the default asks first. */
  approval?: 'ask' | 'auto'
  /** Cloth: OAuth sign-in details, for servers that need a client made by hand. */
  oauth?: McpClientConfig['oauth']
}

export interface McpFile {
  mcpServers: Record<string, McpFileEntry>
}

const SECRET_REF = /^\$\{secret:([^}]+)\}$/
const isRef = (v: string) => SECRET_REF.test(v)

/** The file for these servers; each secret goes to `stash` under the name the file refers to it by. */
export function toMcpFile(clients: McpClientConfig[], stash: (key: string, value: string) => void): McpFile {
  const mcpServers: Record<string, McpFileEntry> = {}
  for (const c of clients) {
    const hide = (where: string) => (value: string, name: string) => {
      if (!value || isRef(value)) return value
      const key = `${c.name}.${where}.${name}`
      stash(key, value)
      return `\${secret:${key}}`
    }
    const entry: McpFileEntry = {}
    if (c.transport === 'http' || (!c.command && c.url)) {
      entry.type = 'http'
      entry.url = readableRefs(mapUrlSecrets(c.url ?? '', hide('url')))
      if (c.headers && Object.keys(c.headers).length) entry.headers = mapSecrets(c.headers, hide('headers'))
    } else {
      entry.command = c.command
      if (c.args?.length) entry.args = c.args
    }
    if (c.env && Object.keys(c.env).length) entry.env = mapSecrets(c.env, hide('env'))
    if (!c.enabled) entry.disabled = true
    if (c.approval === 'auto') entry.approval = 'auto'
    const oauth = c.oauth && Object.fromEntries(Object.entries(c.oauth).filter(([, v]) => v !== undefined && v !== ''))
    if (oauth && Object.keys(oauth).length) entry.oauth = { ...oauth, ...(oauth.clientSecret ? { clientSecret: hide('oauth')(String(oauth.clientSecret), 'clientSecret') } : {}) }
    mcpServers[c.name] = entry
  }
  return { mcpServers }
}

/**
 * The servers in a file. `ids` keeps each server's id by name (chats remember servers by id); a server new to
 * the file gets one. `secret` gives the value a `${secret:…}` stands for ('' when there is none).
 */
export function fromMcpFile(file: unknown, ids: Record<string, string>, secret: (key: string) => string): { clients: McpClientConfig[]; ids: Record<string, string> } {
  const obj = (file ?? {}) as { mcpServers?: unknown; servers?: unknown }
  const map = (obj.mcpServers ?? obj.servers ?? {}) as Record<string, unknown>
  const nextIds: Record<string, string> = {}
  const clients: McpClientConfig[] = []
  const fill = (v: string) => {
    const m = SECRET_REF.exec(v)
    return m ? secret(m[1]) : v
  }
  for (const [name, raw] of Object.entries(map)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const e = raw as McpFileEntry
    const strings = (rec: unknown) =>
      rec && typeof rec === 'object' ? Object.fromEntries(Object.entries(rec as Record<string, unknown>).map(([k, v]) => [k, fill(String(v ?? ''))])) : {}
    const http = typeof e.url === 'string' && !!e.url && !e.command
    const id = ids[name] ?? newId('mcp_')
    nextIds[name] = id
    clients.push({
      id,
      name,
      transport: http ? 'http' : 'stdio',
      command: http ? '' : String(e.command ?? ''),
      args: Array.isArray(e.args) ? e.args.map(String) : [],
      env: strings(e.env),
      ...(http ? { url: mapUrlSecrets(String(e.url), (v) => fill(v)), headers: strings(e.headers) } : {}),
      ...(e.oauth && typeof e.oauth === 'object' ? { oauth: { ...e.oauth, ...(e.oauth.clientSecret ? { clientSecret: fill(String(e.oauth.clientSecret)) } : {}) } } : {}),
      enabled: e.disabled !== true,
      defaultOn: false,
      approval: e.approval === 'auto' ? 'auto' : 'ask'
    })
  }
  return { clients, ids: nextIds }
}

/** An address keeps `${secret:…}` readable instead of percent-encoded. */
function readableRefs(url: string): string {
  return url.replace(/%24%7Bsecret%3A(.+?)%7D/g, (_, key: string) => `\${secret:${decodeURIComponent(key)}}`)
}
