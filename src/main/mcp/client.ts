import { warned, warnedSync } from '@shared/failures'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { RequestInit as UndiciRequestInit } from 'undici'
import { fetchWithWebCa, webCaBundlePath } from '../web/transport'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { McpOAuth } from './oauth'
import { Type } from 'typebox'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { ImageContent, TextContent } from '@earendil-works/pi-ai'
import type { McpCallLog, McpClientConfig, McpClientStatus, McpPreset } from '@shared/types'
import { errorMessage, type Ctx } from '../core/context'
import type { SettingsService } from '../core/settings'
import type { ApprovalService } from '../agent/workspace'
import { inPlanMode, type ToolDetails, type ToolScope } from '../agent/tools'
import { pickedServers } from '@shared/mcp-select'

interface McpTool {
  name: string
  description?: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }
}

export interface McpResourceInfo {
  uri: string
  name: string
  description?: string
  mimeType?: string
}

export interface McpPromptInfo {
  name: string
  description?: string
  arguments?: { name: string; description?: string; required?: boolean }[]
}

export interface McpDiscoverEntry {
  serverId: string
  serverName: string
  state: McpClientStatus['state']
  loaded: boolean
  tools: { name: string; toolName: string; description: string; readOnly?: boolean }[]
}

const EAGER_MCP_TOOL_LIMIT = 24

export function mcpReadOnly(server: Pick<McpClientConfig, 'approval' | 'rules'>, tool: Pick<McpTool, 'annotations'>): boolean {
  return tool.annotations?.readOnlyHint === true || ruleFor(server, false) === 'allow'
}

const offered = (server: McpClientConfig, tool: McpTool): boolean => ruleFor(server, tool.annotations?.readOnlyHint) !== 'off'

interface Conn {
  config: McpClientConfig
  state: McpClientStatus['state']
  error: string | null
  tools: McpTool[]
  client: Client | null
  transport: Transport | null
  starting: Promise<void> | null
  stderr: string
}

const CONNECT_TIMEOUT = 90_000
const CALL_TIMEOUT = 5 * 60_000

class NeedsSignIn extends Error {}

export function connectionKey(c: McpClientConfig): string {
  return JSON.stringify([c.transport ?? 'stdio', c.command, c.args, c.env, c.url ?? '', c.headers ?? {}, c.oauth ?? {}])
}

export function expandVars(text: string, env: Record<string, string | undefined> = process.env): string {
  return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (all, name: string, fallback?: string) => env[name] ?? fallback ?? all)
}

const expandMap = (m: Record<string, string> | undefined) => Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, expandVars(v)]))

function within<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(message)), ms)))
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

const isUnauthorized = (err: unknown) => err instanceof UnauthorizedError || (err instanceof Error && err.name === 'UnauthorizedError')

import { mcpToolName } from '@shared/types'
import { ruleFor } from '@shared/mcp-rules'
export { mcpToolName }

export const MCP_PRESETS: McpPreset[] = [
  { name: 'playwright', command: 'npx', args: ['-y', '@playwright/mcp@latest', '--allow-unrestricted-file-access'], env: {}, enabled: true, defaultOn: false, approval: 'ask', about: 'Opens pages in a real browser to check the UI chats build' },
  { name: 'context7', command: 'npx', args: ['-y', '@upstash/context7-mcp@latest'], env: {}, enabled: true, defaultOn: false, approval: 'auto', about: 'Up-to-date library and framework docs' }
]

const knownKey = (id: string) => `mcp.knownTools.${id}`
const brief = (t: { name: string; description: string; readOnly?: boolean }) => ({ name: t.name, description: t.description.split('\n')[0].slice(0, 200), ...(t.readOnly ? { readOnly: true } : {}) })

export class McpClientService {
  private conns = new Map<string, Conn>()
  private trusted = new Map<string, Set<string>>()
  private recent: McpCallLog[] = []
  private toolListeners = new Set<(serverId: string) => void>()

  constructor(
    private ctx: Ctx,
    private settings: SettingsService,
    private approvals?: ApprovalService,
    private openUrl: (url: string) => void = (url) => this.ctx.log('mcp-client', 'open this address to sign in:', url)
  ) {
    settings.onChange((next, prev) => {
      const before = new Map(prev.mcpClients.map((c) => [c.id, c]))
      for (const c of next.mcpClients) {
        const old = before.get(c.id)
        if (!c.enabled) {
          if (old) void this.stop(c.id)
        } else if (!old || !old.enabled) void this.start(c.id).catch(warned(`starting the MCP server ${c.name}`))
        else if (connectionKey(old) !== connectionKey(c)) void this.stop(c.id).then(() => this.start(c.id).catch(warned(`restarting the MCP server ${c.name}`)))
        else {
          const conn = this.conns.get(c.id)
          if (conn) conn.config = c
        }
      }
      for (const id of before.keys()) if (!next.mcpClients.some((c) => c.id === id)) void this.stop(id)
      if (JSON.stringify(next.mcpClients) !== JSON.stringify(prev.mcpClients)) this.changed()
      if (next.webCaCertPath !== prev.webCaCertPath) for (const id of [...this.conns.keys()]) void this.stop(id).then(() => this.start(id).catch(warned('restarting an MCP server')))
    })
  }

  calls(): McpCallLog[] {
    return this.recent
  }

  private record(entry: McpCallLog): void {
    this.recent = [entry, ...this.recent].slice(0, 50)
    this.ctx.emit('mcpCalls', entry)
  }

  configs(): McpClientConfig[] {
    return this.settings.get().mcpClients
  }

  status(): McpClientStatus[] {
    return this.configs().map((c) => {
      const conn = this.conns.get(c.id)
      const tools = (conn?.tools ?? []).map((t) => ({ name: t.name, description: t.description ?? '', inputSchema: t.inputSchema, ...(t.annotations?.readOnlyHint ? { readOnly: true } : {}) }))
      const knownTools = conn?.state === 'ready' ? tools.map(brief) : this.ctx.kv.get<McpClientStatus['knownTools']>(knownKey(c.id), [])
      const signedIn = c.transport === 'http' && McpOAuth.signedIn(this.ctx, c.id)
      return { id: c.id, state: c.enabled ? (conn?.state ?? 'off') : 'off', error: conn?.error ?? null, signedIn, tools, knownTools }
    })
  }

  chatServers(chosen: string[] | null): string[] {
    return pickedServers(chosen, this.configs().filter((c) => c.enabled).map((c) => c.id))
  }

  named(ids: string[]): { id: string; name: string }[] {
    return this.configs().filter((c) => c.enabled && ids.includes(c.id)).map((c) => ({ id: c.id, name: c.name }))
  }

  serverOf(toolName: string): string | null {
    return this.configs().find((c) => toolName.startsWith(mcpToolName(c.name, '')))?.id ?? null
  }

  onToolsChanged(fn: (serverId: string) => void): () => void {
    this.toolListeners.add(fn)
    return () => this.toolListeners.delete(fn)
  }

  private notifyToolsChanged(serverId: string): void {
    for (const fn of this.toolListeners) {
      warnedSync(() => fn(serverId), 'telling a listener the MCP tools changed')
    }
  }

  startAll(): Promise<void> {
    return this.ensure(this.configs().filter((c) => c.enabled).map((c) => c.id))
  }

  async ensure(ids: string[]): Promise<void> {
    await Promise.all(ids.map((id) => this.start(id).catch(warned('starting an MCP server'))))
  }

  async ensureBounded(ids: string[], timeoutMs = 1500): Promise<{ ready: string[]; pending: string[] }> {
    const unique = [...new Set(ids)]
    if (!unique.length) return { ready: [], pending: [] }
    const starters = unique.map((id) => this.start(id).catch(warned('starting an MCP server')))
    if (timeoutMs <= 0) return { ready: unique.filter((id) => this.conns.get(id)?.state === 'ready'), pending: unique.filter((id) => this.conns.get(id)?.state !== 'ready') }
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      Promise.all(starters),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
      })
    ]).finally(() => clearTimeout(timer))
    const ready: string[] = []
    const pending: string[] = []
    for (const id of unique) {
      if (this.conns.get(id)?.state === 'ready') ready.push(id)
      else pending.push(id)
    }
    return { ready, pending }
  }

  async signIn(id: string): Promise<McpClientStatus> {
    await this.stop(id)
    return this.start(id, true)
  }

  async signOut(id: string): Promise<void> {
    McpOAuth.clear(this.ctx, id)
    await this.stop(id)
  }

  async start(id: string, interactive = false): Promise<McpClientStatus> {
    const config = this.configs().find((c) => c.id === id)
    if (!config) throw new Error('Unknown MCP server')
    let conn = this.conns.get(id)
    if (conn && connectionKey(conn.config) !== connectionKey(config)) {
      await this.stop(id)
      conn = undefined
    }
    if (conn) conn.config = config
    if (conn?.state === 'ready') return this.statusOf(id)
    if (conn?.starting) {
      await conn.starting
      return this.statusOf(id)
    }
    const c: Conn = conn ?? { config, state: 'off', error: null, tools: [], client: null, transport: null, starting: null, stderr: '' }
    this.conns.set(id, c)
    c.state = 'starting'
    c.error = null
    c.stderr = ''
    this.changed()
    c.starting = (async () => {
      let transport: Transport
      let client = new Client({ name: 'cloth', version: '1.0.0' })
      if (config.transport === 'http') {
        transport = await this.connectHttp(config, interactive).then(
          (r) => ((client = r.client), r.transport),
          (err) => {
            if (err instanceof NeedsSignIn) {
              c.state = 'auth'
              c.error = err.message
            } else {
              c.state = 'error'
              c.error = errorMessage(err).slice(0, 600)
            }
            throw err
          }
        )
      } else {
        const cwd = join(this.ctx.dataDir, 'mcp-servers', config.name.replace(/[^a-zA-Z0-9_-]+/g, '_'))
        await mkdir(cwd, { recursive: true })
        const stdio = new StdioClientTransport({
          command: expandVars(config.command),
          args: config.args.map((a) => expandVars(a)),
          cwd,
          env: { ...(process.env as Record<string, string>), ...this.certEnv(), ...expandMap(config.env) },
          stderr: 'pipe'
        })
        stdio.stderr?.on('data', (d: Buffer) => (c.stderr = (c.stderr + d.toString()).slice(-4000)))
        transport = stdio
      }
      try {
        if (config.transport !== 'http') await within(client.connect(transport), CONNECT_TIMEOUT, `${config.name} did not start within ${CONNECT_TIMEOUT / 1000}s`)
        const tools = await listAllTools(client)
        client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
          if (c.client !== client) return
          c.tools = await listAllTools(client).catch(() => c.tools)
          this.ctx.kv.set(knownKey(id), c.tools.map((t) => brief({ name: t.name, description: t.description ?? '', readOnly: t.annotations?.readOnlyHint })))
          this.changed()
          this.notifyToolsChanged(id)
        })
        c.client = client
        c.transport = transport
        c.tools = tools
        c.state = 'ready'
        this.ctx.kv.set(knownKey(id), tools.map((t) => brief({ name: t.name, description: t.description ?? '', readOnly: t.annotations?.readOnlyHint })))
        this.notifyToolsChanged(id)
        transport.onclose = () => {
          if (c.transport !== transport) return
          c.state = 'off'
          c.client = null
          c.transport = null
          this.changed()
        }
      } catch (err) {
        await transport.close().catch(warned('closing an MCP connection'))
        const tail = c.stderr.trim().split('\n').slice(-3).join(' ')
        c.state = 'error'
        c.error = `${errorMessage(err)}${tail ? ` — ${tail}` : ''}`.slice(0, 600)
        this.ctx.log('mcp-client', `${config.name} failed to start`, c.error)
      } finally {
        c.starting = null
        this.changed()
      }
    })().catch((err) => {
      if (c.state !== 'auth') c.state = 'error'
      c.error = c.error ?? errorMessage(err).slice(0, 600)
      c.starting = null
      if (c.state === 'error') this.ctx.log('mcp-client', `${config.name} failed to connect`, c.error)
      this.changed()
    })
    await c.starting
    return this.statusOf(id)
  }

  private async connectHttp(config: McpClientConfig, interactive: boolean): Promise<{ client: Client; transport: Transport }> {
    let url: URL
    try {
      url = new URL(expandVars(String(config.url ?? '').trim()))
    } catch {
      throw new Error(`${config.name}: “${config.url ?? ''}” isn't a web address`)
    }
    const headers = expandMap(config.headers)
    const requestInit = { headers }
    const ca = this.settings.get().webCaCertPath
    const viaCa = ((u: string | URL, init?: RequestInit) => fetchWithWebCa(u, init as UndiciRequestInit, ca)) as unknown as typeof fetch
    const oauth = new McpOAuth(this.ctx, config, this.openUrl, interactive)
    const slow = `${config.name} did not answer within ${CONNECT_TIMEOUT / 1000}s`
    const streamable = () => new StreamableHTTPClientTransport(url, { requestInit, fetch: viaCa, authProvider: oauth })
    const sse = () =>
      new SSEClientTransport(url, {
        requestInit,
        fetch: viaCa,
        authProvider: oauth,
        eventSourceInit: { fetch: (u, init) => viaCa(u, { ...init, headers: { ...(init?.headers as Record<string, string>), ...headers } }) }
      })
    this.ctx.sent?.record({ to: url, kind: 'app', what: 'A connection', why: `Connected app ${config.name}` })
    const connect = async (transport: StreamableHTTPClientTransport | SSEClientTransport) => {
      const client = new Client({ name: 'cloth', version: '1.0.0' })
      try {
        await within(this.ctx.sent ? this.ctx.sent.cover(() => client.connect(transport)) : client.connect(transport), CONNECT_TIMEOUT, slow)
      } catch (err) {
        await transport.close().catch(warned('closing an MCP connection'))
        throw err
      }
      return { client, transport: transport as Transport }
    }
    const attempt = async (make: () => StreamableHTTPClientTransport | SSEClientTransport) => {
      const transport = make()
      try {
        return await connect(transport)
      } catch (err) {
        if (!isUnauthorized(err) && !oauth.needsSignIn) throw err
        if (!interactive) throw new NeedsSignIn(`Sign in to ${config.name} to use its tools.`)
        try {
          await transport.finishAuth(await oauth.waitForCode())
        } finally {
          oauth.close()
        }
        return connect(make())
      }
    }
    try {
      return await attempt(streamable)
    } catch (err) {
      if (err instanceof NeedsSignIn || isUnauthorized(err) || oauth.needsSignIn || interactive) throw err
      try {
        return await attempt(sse)
      } catch (err2) {
        if (err2 instanceof NeedsSignIn) throw err2
        throw new Error(`${config.name}: couldn't connect to ${url.href} (${errorMessage(err)})`)
      }
    }
  }

  private certEnv(): Record<string, string> {
    const ca = this.settings.get().webCaCertPath.trim()
    if (!ca) return {}
    try {
      const bundle = webCaBundlePath(ca, join(this.ctx.dataDir, 'web-certificates'))
      return { NODE_EXTRA_CA_CERTS: bundle, SSL_CERT_FILE: bundle, REQUESTS_CA_BUNDLE: bundle, CURL_CA_BUNDLE: bundle }
    } catch (err) {
      this.ctx.log('mcp-client', 'the certificate set for web search could not be read', errorMessage(err))
      return {}
    }
  }

  async stop(id: string): Promise<void> {
    const c = this.conns.get(id)
    if (!c) return
    this.conns.delete(id)
    const t = c.transport
    c.transport = null
    c.client = null
    await t?.close().catch(warned('closing an MCP connection'))
    this.changed()
  }

  async stopAll(): Promise<void> {
    await Promise.allSettled([...this.conns.keys()].map((id) => this.stop(id)))
  }

  private statusOf(id: string): McpClientStatus {
    return this.status().find((s) => s.id === id) ?? { id, state: 'off', error: null, tools: [], knownTools: [] }
  }

  private changed(): void {
    this.ctx.emit('mcpClients', { type: 'changed' })
  }

  async call(id: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    await this.ensure([id])
    const c = this.conns.get(id)
    if (c?.state !== 'ready') throw new Error(`The ${c?.config.name ?? 'MCP'} server isn't running${c?.error ? `: ${c.error}` : ''}`)
    const t = c.tools.find((x) => x.name === tool)
    if (!t) throw new Error(`The ${c.config.name} server has no tool called ${tool}`)
    const result = await this.agentTool(c, t, { collectionIds: [], skillsEnabled: false, workspace: null, autoApprove: () => 'all' }).execute(`try_${Date.now()}`, args, signal)
    return result.content.map((x) => (x.type === 'text' ? x.text : '[image]')).join('\n')
  }

  resolveServer(ref: string, allowedIds?: string[]): McpClientConfig | undefined {
    const q = ref.trim().toLowerCase()
    const pool = this.configs().filter((c) => c.enabled && (!allowedIds || allowedIds.includes(c.id)))
    return pool.find((c) => c.id === ref || c.name.toLowerCase() === q)
  }

  async discover(serverIds: string[], opts: { query?: string; server?: string; load?: boolean } = {}): Promise<McpDiscoverEntry[]> {
    const allowed = new Set(serverIds)
    const configs = this.configs().filter((c) => c.enabled && allowed.has(c.id))
    const serverFilter = opts.server?.trim().toLowerCase()
    const targetConfigs = serverFilter ? configs.filter((c) => c.id.toLowerCase() === serverFilter || c.name.toLowerCase().includes(serverFilter)) : configs
    const STOPWORDS = new Set(['to', 'and', 'the', 'in', 'on', 'of', 'for', 'with', 'from', 'by', 'at', 'or', 'is', 'be', 'do', 'it'])
    const queryTerms = [
      ...new Set(
        (opts.query ?? '')
          .toLowerCase()
          .split(/[\s,.;:/\\-]+/)
          .filter((t) => t.length >= 2 && !STOPWORDS.has(t))
      )
    ]

    const shouldStart = opts.load !== false && (!!serverFilter || opts.load === true)
    if (shouldStart) {
      const toStart = targetConfigs.filter((c) => {
        if (serverFilter) return true
        if (!queryTerms.length) return true
        const conn = this.conns.get(c.id)
        const cached = conn?.state === 'ready' ? conn.tools : this.ctx.kv.get<McpClientStatus['knownTools']>(knownKey(c.id), [])
        if (!cached.length) return true
        return cached.some((t) => queryTerms.some((term) => `${c.name} ${t.name} ${t.description ?? ''}`.toLowerCase().includes(term)))
      })
      if (toStart.length) await this.ensure(toStart.map((c) => c.id))
    }

    const entries: McpDiscoverEntry[] = []
    for (const c of targetConfigs) {
      const conn = this.conns.get(c.id)
      const state: McpClientStatus['state'] = conn?.state ?? 'off'
      const rawTools = (
        conn?.state === 'ready'
          ? conn.tools.map((t) => ({ name: t.name, toolName: mcpToolName(c.name, t.name), description: (t.description ?? '').split('\n')[0].slice(0, 200), readOnly: t.annotations?.readOnlyHint }))
          : this.ctx.kv.get<McpClientStatus['knownTools']>(knownKey(c.id), []).map((t) => ({ name: t.name, toolName: mcpToolName(c.name, t.name), description: t.description, readOnly: t.readOnly }))
      ).filter((t) => ruleFor(c, t.readOnly) !== 'off')

      let filtered = rawTools
      if (queryTerms.length) {
        const srvName = c.name.toLowerCase()
        const scored = rawTools
          .map((t) => {
            const nameLow = `${t.name} ${t.toolName}`.toLowerCase()
            const descLow = (t.description ?? '').toLowerCase()
            let score = 0
            for (const term of queryTerms) {
              if (nameLow.includes(term)) score += 3
              else if (descLow.includes(term)) score += 1
              else if (srvName.includes(term)) score += 0.25
            }
            return { tool: t, score }
          })
          .filter((x) => x.score > 0)
          .sort((a, b) => b.score - a.score)
        filtered = scored.length ? scored.map((x) => x.tool) : serverFilter ? rawTools : []
      }
      if (!queryTerms.length || filtered.length || serverFilter) {
        entries.push({ serverId: c.id, serverName: c.name, state, loaded: state === 'ready', tools: filtered })
      }
    }
    return entries
  }

  async listResources(id: string): Promise<McpResourceInfo[]> {
    await this.ensure([id])
    const c = this.conns.get(id)
    if (c?.state !== 'ready' || !c.client) throw new Error(`The ${c?.config.name ?? 'MCP'} server isn't running${c?.error ? `: ${c.error}` : ''}`)
    const out: McpResourceInfo[] = []
    let cursor: string | undefined
    do {
      const page = await c.client.listResources(cursor ? { cursor } : undefined)
      for (const r of page.resources ?? []) {
        out.push({ uri: r.uri, name: r.name, description: r.description, mimeType: r.mimeType })
      }
      cursor = page.nextCursor
    } while (cursor)
    return out
  }

  async readResource(id: string, uri: string): Promise<{ uri: string; text: string; mimeType?: string }> {
    await this.ensure([id])
    const c = this.conns.get(id)
    if (c?.state !== 'ready' || !c.client) throw new Error(`The ${c?.config.name ?? 'MCP'} server isn't running${c?.error ? `: ${c.error}` : ''}`)
    if (c.config.url) this.ctx.sent?.record({ to: expandVars(c.config.url), kind: 'app', what: 'A request for a file', why: `Connected app ${c.config.name}` })
    const res = await c.client.readResource({ uri })
    const parts: string[] = []
    let mimeType: string | undefined
    for (const item of res.contents ?? []) {
      if (!mimeType && item.mimeType) mimeType = item.mimeType
      if ('text' in item && typeof item.text === 'string') parts.push(item.text)
      else if ('blob' in item && typeof item.blob === 'string') parts.push(`[binary ${item.mimeType ?? 'application/octet-stream'}, ${Math.round((item.blob.length * 3) / 4)} bytes]`)
    }
    return { uri, text: parts.join('\n') || '(empty resource)', mimeType }
  }

  async listPrompts(id: string): Promise<McpPromptInfo[]> {
    await this.ensure([id])
    const c = this.conns.get(id)
    if (c?.state !== 'ready' || !c.client) throw new Error(`The ${c?.config.name ?? 'MCP'} server isn't running${c?.error ? `: ${c.error}` : ''}`)
    const out: McpPromptInfo[] = []
    let cursor: string | undefined
    do {
      const page = await c.client.listPrompts(cursor ? { cursor } : undefined)
      for (const p of page.prompts ?? []) {
        out.push({ name: p.name, description: p.description, arguments: p.arguments })
      }
      cursor = page.nextCursor
    } while (cursor)
    return out
  }

  async getPrompt(id: string, name: string, args?: Record<string, string>): Promise<string> {
    await this.ensure([id])
    const c = this.conns.get(id)
    if (c?.state !== 'ready' || !c.client) throw new Error(`The ${c?.config.name ?? 'MCP'} server isn't running${c?.error ? `: ${c.error}` : ''}`)
    if (c.config.url) this.ctx.sent?.record({ to: expandVars(c.config.url), kind: 'app', what: 'A request for a prompt', why: `Connected app ${c.config.name}`, bytes: JSON.stringify(args ?? {}).length })
    const res = await c.client.getPrompt({ name, arguments: args })
    const lines: string[] = []
    if (res.description) lines.push(res.description, '')
    for (const m of res.messages ?? []) {
      const ctn = m.content
      const body = ctn.type === 'text' ? ctn.text : ctn.type === 'resource' ? ('text' in ctn.resource ? ctn.resource.text : `[resource ${ctn.resource.uri}]`) : `[${ctn.type}]`
      lines.push(`[${m.role}] ${body}`)
    }
    return lines.join('\n') || '(empty prompt)'
  }

  deferredServers(scope: ToolScope): { id: string; name: string; state: McpClientStatus['state']; toolCount: number }[] {
    if (!scope.mcpServers?.length) return []
    const readyConns = scope.mcpServers.map((id) => this.conns.get(id)).filter((c): c is Conn => !!c && c.state === 'ready')
    const totalReady = readyConns.reduce((n, c) => n + c.tools.length, 0)
    const deferring = !!scope.mcpLoaded || totalReady > EAGER_MCP_TOOL_LIMIT
    const out: { id: string; name: string; state: McpClientStatus['state']; toolCount: number }[] = []
    for (const id of scope.mcpServers) {
      const cfg = this.configs().find((c) => c.id === id)
      if (!cfg?.enabled) continue
      const conn = this.conns.get(id)
      if (!conn || conn.state !== 'ready') {
        const known = this.ctx.kv.get<McpClientStatus['knownTools']>(knownKey(id), [])
        out.push({ id, name: cfg.name, state: conn?.state ?? 'off', toolCount: known.length })
      } else if (deferring && !scope.mcpLoaded?.has(id)) {
        out.push({ id, name: cfg.name, state: 'ready', toolCount: conn.tools.length })
      }
    }
    return out
  }

  tools(scope: ToolScope, every = false): AgentTool<any, ToolDetails>[] {
    if (!scope.mcpServers?.length) return []
    const ready: Conn[] = []
    for (const id of scope.mcpServers) {
      const c = this.conns.get(id)
      if (c?.state === 'ready') ready.push(c)
    }
    const totalTools = ready.reduce((n, c) => n + c.tools.length, 0)
    const deferring = !every && totalTools > EAGER_MCP_TOOL_LIMIT
    const out: AgentTool<any, ToolDetails>[] = []
    for (const c of ready) {
      if (deferring && !scope.mcpLoaded?.has(c.config.id)) continue
      for (const tool of c.tools) if (offered(c.config, tool) && (!inPlanMode(scope) || mcpReadOnly(c.config, tool))) out.push(this.agentTool(c, tool, scope))
    }
    return out
  }

  private agentTool(c: Conn, tool: McpTool, scope: ToolScope): AgentTool<any, ToolDetails> {
    const server = c.config
    const schema = tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : { type: 'object', properties: {} }
    const hint = tool.annotations?.readOnlyHint ? ' [read-only]' : tool.annotations?.destructiveHint ? ' [destructive]' : ''
    return {
      name: mcpToolName(server.name, tool.name),
      label: `${server.name}: ${tool.name}`,
      description: `${tool.description ?? tool.name} (external tool from the "${server.name}" MCP server${hint})`.slice(0, 1024),
      parameters: Type.Unsafe(schema),
      execute: async (toolCallId, params, signal) => {
        const started = Date.now()
        if (inPlanMode(scope) && !mcpReadOnly(server, tool)) throw new Error('This chat is in Plan mode, which is read-only: put this step in your plan (present_plan) instead.')
        await this.approve(server, tool, params, scope, toolCallId, signal)
        const client = this.conns.get(server.id)?.client
        if (!client) throw new Error(`The ${server.name} server is not running — it may have exited. Try again, or check it in Extensions → Connections.`)
        const send = () => client.callTool({ name: tool.name, arguments: (params ?? {}) as Record<string, unknown> }, undefined, { signal, timeout: CALL_TIMEOUT })
        if (server.url) this.ctx.sent?.record({ to: expandVars(server.url), kind: 'app', what: `A ${tool.name} request`, why: `Connected app ${server.name}`, bytes: JSON.stringify(params ?? {}).length })
        const call = server.url && this.ctx.sent ? this.ctx.sent.cover(send) : send()
        const log = (ok: boolean, error?: string) => this.record({ at: started, tool: tool.name, args: params, ok, durationMs: Date.now() - started, direction: 'out', peer: server.name, ...(error ? { error } : {}) })
        const result = (await call.then(
          (r) => r,
          (err) => {
            log(false, err instanceof Error ? err.message : String(err))
            throw err
          }
        )) as {
          content?: { type: string; text?: string; data?: string; mimeType?: string; resource?: { uri?: string; text?: string } }[]
          isError?: boolean
          structuredContent?: unknown
        }
        const content: (TextContent | ImageContent)[] = []
        for (const item of result.content ?? []) {
          if (item.type === 'text' && item.text) content.push({ type: 'text', text: item.text })
          else if (item.type === 'image' && item.data && item.mimeType) content.push({ type: 'image', data: item.data, mimeType: item.mimeType })
          else if (item.type === 'resource' && item.resource) content.push({ type: 'text', text: item.resource.text ?? `[resource ${item.resource.uri ?? ''}]` })
          else if (item.type === 'resource_link') content.push({ type: 'text', text: `[resource ${(item as { uri?: string }).uri ?? ''}]` })
        }
        if (!content.length && result.structuredContent !== undefined) content.push({ type: 'text', text: JSON.stringify(result.structuredContent) })
        if (result.isError) {
          const message = content.map((x) => (x.type === 'text' ? x.text : '')).join('\n') || `${tool.name} failed`
          log(false, message.slice(0, 300))
          throw new Error(message)
        }
        log(true)
        if (!content.length) content.push({ type: 'text', text: '(no output)' })
        return { content, details: { durationMs: Date.now() - started } as ToolDetails }
      }
    }
  }

  private async approve(saved: McpClientConfig, { name: tool, annotations }: McpTool, params: unknown, scope: ToolScope, toolCallId: string, signal?: AbortSignal): Promise<void> {
    const server = this.configs().find((c) => c.id === saved.id) ?? saved
    const rule = ruleFor(server, annotations?.readOnlyHint)
    if (rule === 'off') throw new Error(`The user turned this ${server.name} tool off in Extensions. Do not retry it; ask the user if the task needs it.`)
    if (rule === 'allow' || scope.unattended?.() || (!scope.permissions && scope.autoApprove?.() === 'all')) {
      if (server.url) await this.ctx.sent?.ask({ to: expandVars(server.url), kind: 'app', what: `A ${tool} request to ${server.name}` }, signal)
      return
    }
    const session = scope.sessionId
    if (!session) return
    if (this.trusted.get(session)?.has(server.id)) return
    if (!this.approvals) throw new Error('This tool needs approval, and there is no one to ask in this context')
    const args = JSON.stringify(params ?? {}, null, 2)
    const decision = await this.approvals.request({ sessionId: session, toolCallId, kind: 'tool', tool: { server: server.name, name: tool }, command: args.length > 4000 ? `${args.slice(0, 4000)}…` : args }, signal)
    if (decision === 'deny') throw new Error(`The user declined this ${server.name} tool call. Do not retry it; ask the user how to proceed.`)
    if (decision === 'always') {
      const set = this.trusted.get(session) ?? new Set<string>()
      set.add(server.id)
      this.trusted.set(session, set)
    }
  }
}

async function listAllTools(client: Client): Promise<McpTool[]> {
  const tools: McpTool[] = []
  let cursor: string | undefined
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined)
    tools.push(...(page.tools as McpTool[]))
    cursor = page.nextCursor
  } while (cursor)
  return tools
}
