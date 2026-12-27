import type { McpClientConfig } from './types'

export type McpServerEntry = Pick<McpClientConfig, 'name' | 'transport' | 'command' | 'args' | 'env' | 'url' | 'headers' | 'oauth'>

const NAME = /^[a-zA-Z0-9_-]{1,32}$/

export function mcpServerJson(c: McpServerEntry): string {
  const body: Record<string, unknown> =
    c.transport === 'http'
      ? { type: 'http', url: c.url ?? '', ...(c.headers && Object.keys(c.headers).length ? { headers: c.headers } : {}), ...(c.oauth && Object.keys(c.oauth).length ? { oauth: c.oauth } : {}) }
      : { type: 'stdio', command: c.command, args: c.args, ...(Object.keys(c.env ?? {}).length ? { env: c.env } : {}) }
  return JSON.stringify({ [c.name]: body }, null, 2)
}

export type McpConfigDocEntry = McpServerEntry & { disabled?: boolean }

export function mcpAllServersJson(configs: readonly McpClientConfig[]): string {
  const mcpServers: Record<string, Record<string, unknown>> = {}
  for (const c of configs) {
    const body: Record<string, unknown> =
      c.transport === 'http'
        ? { type: 'http', url: c.url ?? '', ...(c.headers && Object.keys(c.headers).length ? { headers: c.headers } : {}), ...(c.oauth && Object.keys(c.oauth).length ? { oauth: c.oauth } : {}) }
        : { type: 'stdio', command: c.command, args: c.args, ...(Object.keys(c.env ?? {}).length ? { env: c.env } : {}) }
    if (!c.enabled) body.disabled = true
    mcpServers[c.name] = body
  }
  return JSON.stringify({ mcpServers }, null, 2)
}

export function parseMcpConfigDocument(text: string): { entries: McpConfigDocEntry[]; error: null } | { entries: []; error: string } {
  const fail = (error: string) => ({ entries: [] as [], error })
  const src = text.trim()
  if (!src) return fail('Write a JSON object, like { "mcpServers": {} }.')
  let data: unknown
  try {
    data = JSON.parse(src)
  } catch (err) {
    return fail(`That isn’t valid JSON: ${err instanceof Error ? err.message.replace(/^JSON\.parse: /, '') : String(err)}`)
  }
  if (!isObject(data)) return fail('Write the config as an object, like { "mcpServers": {} }.')
  const hasWrapper = isObject(data.mcpServers) || isObject(data.servers)
  const root = isObject(data.mcpServers) ? data.mcpServers : isObject(data.servers) ? data.servers : data
  if (hasWrapper && Object.keys(root).length === 0) return { entries: [], error: null }
  const parsed = parseMcpServers(src)
  if (parsed.error) return fail(parsed.error)
  const entries = parsed.servers.map((s) => {
    const raw = root[s.name]
    const disabled = isObject(raw) && raw.disabled === true
    return disabled ? { ...s, disabled: true } : s
  })
  return { entries, error: null }
}

export function mergeMcpJsonConfigs(existing: readonly McpClientConfig[], entries: readonly McpConfigDocEntry[], makeId: () => string): McpClientConfig[] {
  return entries.map((e) => {
    const prev = existing.find((x) => x.name === e.name)
    return {
      id: prev?.id ?? makeId(),
      name: e.name,
      transport: e.transport,
      command: e.command,
      args: e.args,
      env: e.env,
      ...(e.transport === 'http' ? { url: e.url, headers: e.headers } : {}),
      ...(e.oauth ? { oauth: e.oauth } : {}),
      enabled: e.disabled !== true,
      defaultOn: prev?.defaultOn ?? false,
      approval: prev?.approval ?? 'ask',
      ...(prev?.rules ? { rules: prev.rules } : {})
    }
  })
}

export function parseMcpServers(text: string): { servers: McpServerEntry[]; error: null } | { servers: []; error: string } {
  const fail = (error: string) => ({ servers: [] as [], error })
  let src = text.trim()
  if (!src) return fail('Paste or write a server’s JSON config.')
  if (src.startsWith('"')) src = `{${src.replace(/,\s*$/, '')}}`
  let data: unknown
  try {
    data = JSON.parse(src)
  } catch (err) {
    return fail(`That isn’t valid JSON: ${err instanceof Error ? err.message.replace(/^JSON\.parse: /, '') : String(err)}`)
  }
  if (!isObject(data)) return fail('Write the server as an object, like { "playwright": { "command": "npx", … } }.')
  const root = isObject(data.mcpServers) ? data.mcpServers : isObject(data.servers) ? data.servers : data
  if (typeof root.command === 'string' || typeof root.url === 'string') return fail('Put the server under a name, like { "my-server": { … } }. The name is how its tools are labelled.')
  const out: McpServerEntry[] = []
  for (const [name, raw] of Object.entries(root)) {
    if (!NAME.test(name)) return fail(`“${name}” can’t be a server name: use up to 32 letters, digits, - or _.`)
    if (!isObject(raw)) return fail(`“${name}” should be an object with a command or a url.`)
    const type = String(raw.type ?? (typeof raw.url === 'string' ? 'http' : 'stdio')).toLowerCase()
    if (['http', 'streamable-http', 'streamablehttp', 'sse'].includes(type)) {
      const url = typeof raw.url === 'string' ? raw.url.trim() : ''
      if (!/^https?:\/\/\S+$/i.test(url)) return fail(`“${name}” needs a "url" starting with https:// (or http:// on this computer).`)
      const headers = strings(raw.headers)
      if (headers === null) return fail(`“${name}”: "headers" should map names to text, like { "Authorization": "Bearer …" }.`)
      const oauth = oauthOf(raw.oauth)
      if (oauth === null) return fail(`“${name}”: "oauth" should be like { "clientId": "…", "callbackPort": 8080 }.`)
      out.push({ name, transport: 'http', url, headers, command: '', args: [], env: {}, ...(oauth ? { oauth } : {}) })
    } else if (type === 'stdio') {
      if (typeof raw.command !== 'string' || !raw.command.trim()) return fail(`“${name}” needs a "command", like "npx".`)
      const args = raw.args === undefined ? [] : Array.isArray(raw.args) && raw.args.every((a) => typeof a === 'string' || typeof a === 'number') ? raw.args.map(String) : null
      if (args === null) return fail(`“${name}”: "args" should be a list of text, like ["-y", "@playwright/mcp@latest"].`)
      const env = strings(raw.env)
      if (env === null) return fail(`“${name}”: "env" should map names to text, like { "API_KEY": "…" }.`)
      out.push({ name, transport: 'stdio', command: raw.command.trim(), args, env })
    } else return fail(`“${name}” has "type": "${raw.type}". Use "stdio" for a program or "http" for a web address.`)
  }
  if (!out.length) return fail('No servers found. Write one like { "playwright": { "command": "npx", "args": ["@playwright/mcp@latest"] } }.')
  return { servers: out, error: null }
}

export function oauthOf(v: unknown): McpClientConfig['oauth'] | null | undefined {
  if (v === undefined || v === null) return undefined
  if (!isObject(v)) return null
  const str = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : undefined)
  const port = typeof v.callbackPort === 'number' ? v.callbackPort : typeof v.callbackPort === 'string' && /^\d+$/.test(v.callbackPort) ? Number(v.callbackPort) : undefined
  if (port !== undefined && (port < 1 || port > 65535)) return null
  const out = { clientId: str(v.clientId ?? v.client_id), clientSecret: str(v.clientSecret ?? v.client_secret), callbackPort: port, scope: str(v.scope ?? (Array.isArray(v.scopes) ? v.scopes.join(' ') : undefined)) }
  const kept = Object.fromEntries(Object.entries(out).filter(([, x]) => x !== undefined))
  return Object.keys(kept).length ? (kept as McpClientConfig['oauth']) : undefined
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function strings(v: unknown): Record<string, string> | null {
  if (v === undefined) return {}
  if (!isObject(v)) return null
  const out: Record<string, string> = {}
  for (const [k, x] of Object.entries(v)) {
    if (typeof x !== 'string' && typeof x !== 'number' && typeof x !== 'boolean') return null
    out[k] = String(x)
  }
  return out
}

export function serverProblem(e: McpServerEntry, taken: string[]): string | null {
  if (!e.name.trim()) return 'Give it a name.'
  if (!NAME.test(e.name)) return 'Names use up to 32 letters, digits, - or _.'
  if (taken.includes(e.name)) return `There’s already a server called “${e.name}”. Pick another name.`
  if (e.transport === 'http') {
    if (!/^https?:\/\/\S+$/i.test((e.url ?? '').trim())) return 'Enter its address, starting with http:// or https://.'
    if (Object.keys(e.headers ?? {}).some((k) => !k.trim())) return 'Each header needs a name.'
  } else {
    if (!e.command.trim()) return 'Enter the program to run, like npx.'
    if (/\s/.test(e.command.trim())) return 'Put only the program in Program; each argument goes in its own box.'
    if (Object.keys(e.env ?? {}).some((k) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k))) return 'Variable names use letters, digits and _, and don’t start with a digit.'
  }
  return null
}

export function splitCommandLine(line: string): { command: string; args: string[] } {
  const words: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  for (let m = re.exec(line); m; m = re.exec(line)) words.push(m[1] ?? m[2] ?? m[3])
  return { command: words[0] ?? '', args: words.slice(1) }
}

export function suggestName(e: Pick<McpServerEntry, 'transport' | 'command' | 'args' | 'url'>): string {
  let base = ''
  if (e.transport === 'http') {
    try {
      const host = new URL(e.url ?? '').hostname
      base = host.split('.').filter((p) => !['www', 'mcp', 'api', 'localhost'].includes(p))[0] ?? host.split('.')[0] ?? ''
    } catch {
      base = ''
    }
  } else {
    const pkg = e.args.find((a) => !a.startsWith('-')) ?? e.command
    base = pkg.replace(/@[^/]*$/, '').replace(/^@[^/]+\//, (s) => (/(^@)(modelcontextprotocol|mcp)\//.test(s) ? '' : s.slice(1, -1) + '-')).replace(/[-_]?mcp(-server)?$|^mcp[-_]?(server[-_])?|^server[-_]/g, '')
    base = base.split(/[\/]/).pop() ?? base
  }
  return base.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32)
}

export type DetectedServers = { servers: McpServerEntry[]; summary: string } | { error: string } | null

export function fromClaudeAdd(line: string): McpServerEntry | null {
  const words = splitCommandLine(line).args
  if (words[0] !== 'mcp' || words[1] !== 'add') return null
  let transport = 'stdio'
  const env: Record<string, string> = {}
  const headers: Record<string, string> = {}
  const pos: string[] = []
  let i = 2
  for (; i < words.length; i++) {
    const w = words[i]
    if (w === '--') break
    if (w === '-t' || w === '--transport') transport = words[++i] ?? transport
    else if (w === '-s' || w === '--scope') i++
    else if (w === '-e' || w === '--env') {
      const [k, ...v] = (words[++i] ?? '').split('=')
      if (k) env[k] = v.join('=')
    } else if (w === '-H' || w === '--header') {
      const h = words[++i] ?? ''
      const at = h.indexOf(':')
      if (at > 0) headers[h.slice(0, at).trim()] = h.slice(at + 1).trim()
    } else if (w.startsWith('-')) continue
    else pos.push(w)
  }
  const rest = words.slice(i + 1)
  const name = pos[0]
  if (!name) return null
  if (transport === 'http' || transport === 'sse' || /^https?:\/\//.test(pos[1] ?? '')) return { name, transport: 'http', url: pos[1] ?? '', headers, command: '', args: [], env: {} }
  const cmd = rest.length ? rest : pos.slice(1)
  if (!cmd.length) return null
  return { name, transport: 'stdio', command: cmd[0], args: cmd.slice(1), env }
}

export function detectServers(text: string): DetectedServers {
  const t = text.trim()
  if (!t) return null
  if (t.startsWith('{') || t.startsWith('"')) {
    const parsed = parseMcpServers(t)
    if (parsed.error) return { error: parsed.error }
    return { servers: parsed.servers, summary: parsed.servers.length === 1 ? 'One server in this config.' : `${parsed.servers.length} servers in this config.` }
  }
  if (/^https?:\/\//i.test(t)) {
    if (/\s/.test(t)) return { error: 'Paste the address on its own.' }
    try {
      new URL(t)
    } catch {
      return { error: 'That address isn’t complete yet.' }
    }
    const e: McpServerEntry = { name: '', transport: 'http', url: t, headers: {}, command: '', args: [], env: {} }
    return { servers: [{ ...e, name: suggestName(e) || 'server' }], summary: 'A server on the web. If it needs a sign-in, Cloth opens its sign-in page when it connects.' }
  }
  const line = t.replace(/\s*\\\r?\n\s*/g, ' ').replace(/\r?\n/g, ' ')
  if (/^claude\s/.test(line)) {
    const e = fromClaudeAdd(line)
    if (!e) return { error: 'That claude mcp add command is missing the server’s name or what to run.' }
    return { servers: [e], summary: e.transport === 'http' ? 'A server on the web, from a Claude Code command.' : 'A program Cloth starts on this computer, from a Claude Code command.' }
  }
  const { command, args } = splitCommandLine(line)
  if (!command) return null
  const e: McpServerEntry = { name: '', transport: 'stdio', command, args, env: {} }
  return { servers: [{ ...e, name: suggestName(e) || 'server' }], summary: 'A program Cloth starts on this computer when a chat needs it.' }
}
