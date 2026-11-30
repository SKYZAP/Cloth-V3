import type { McpClientConfig } from './types'

/**
 * The official MCP Registry (registry.modelcontextprotocol.io) as the MCP page's Add servers dialog shows it:
 * each server with the ways it can run (a web address, or a package Cloth starts with npx, uvx, Docker or dnx)
 * and what each way needs filled in first (a token, a folder).
 */

/** Something a way needs before it can run. Its value replaces `{key}` in the way's config. */
export interface McpRegistryInput {
  key: string
  /** What it is called: an environment variable, a header, or the argument's hint. */
  label: string
  /** Where it goes, in words: 'environment variable', 'header', 'argument'. */
  kind: 'env' | 'header' | 'argument' | 'address'
  description: string
  secret: boolean
  required: boolean
  /** Used when left empty. */
  default?: string
}

export interface McpRegistryWay {
  /** In words: 'On the web', 'On this computer, with npx'. */
  label: string
  /** The address or command line, for display. */
  where: string
  config: Pick<McpClientConfig, 'transport' | 'command' | 'args' | 'env' | 'url' | 'headers'>
  inputs: McpRegistryInput[]
}

export interface McpRegistryServer {
  /** The registry name, e.g. io.github.github/github-mcp-server. */
  id: string
  title: string
  description: string
  version: string
  repo?: string
  website?: string
  /** A short name to add it under: github-mcp-server → github. */
  suggestedName: string
  ways: McpRegistryWay[]
}

type Raw = Record<string, unknown>
const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter(isObj) : [])

/** One registry entry (`{ server, _meta }` or a bare server) as Cloth uses it; null when it can't be added. */
export function fromRegistryEntry(entry: unknown): McpRegistryServer | null {
  if (!isObj(entry)) return null
  const server = isObj(entry.server) ? entry.server : entry
  const meta = isObj(entry._meta) ? entry._meta['io.modelcontextprotocol.registry/official'] : undefined
  if (isObj(meta) && meta.status && meta.status !== 'active') return null
  const id = str(server.name)
  if (!id) return null
  const ways = [...list(server.remotes).map(remoteWay), ...list(server.packages).map(packageWay)].filter((w): w is McpRegistryWay => !!w)
  if (!ways.length) return null
  const last = id.split('/').pop() ?? id
  const repo = isObj(server.repository) ? str(server.repository.url) : ''
  return {
    id,
    title: str(server.title) || last,
    description: str(server.description),
    version: str(server.version),
    ...(repo ? { repo } : {}),
    ...(str(server.websiteUrl) ? { website: str(server.websiteUrl) } : {}),
    suggestedName: nameFrom(last),
    ways
  }
}

/** github-mcp-server → github, mcp-server-postgres → postgres, @scope/thing → thing. */
function nameFrom(s: string): string {
  const base = s
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/(^|-)(mcp|server)(?=-|$)/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return (base || s.toLowerCase().replace(/[^a-z0-9_-]+/g, '-')).slice(0, 32) || 'server'
}

/** Collects inputs with unique keys while a way is built. */
class Inputs {
  readonly all: McpRegistryInput[] = []
  add(i: Omit<McpRegistryInput, 'key'>, want: string): string {
    const base = want.replace(/[^A-Za-z0-9_]+/g, '_') || 'value'
    let key = base
    for (let n = 2; this.all.some((x) => x.key === key); n++) key = `${base}_${n}`
    this.all.push({ ...i, key })
    return key
  }
  /** A value with registry `{var}` placeholders, its variables made inputs. */
  template(value: string, variables: unknown, kind: McpRegistryInput['kind'], fallbackLabel: string): string {
    const vars = isObj(variables) ? variables : {}
    return value.replace(/\{([A-Za-z0-9_.-]+)\}/g, (whole, name: string) => {
      const v = vars[name]
      if (!isObj(v)) return whole
      const key = this.add({ label: name, kind, description: str(v.description) || fallbackLabel, secret: !!v.isSecret, required: !!v.isRequired, ...(str(v.default) ? { default: str(v.default) } : {}) }, name)
      return `{${key}}`
    })
  }
}

function remoteWay(r: Raw): McpRegistryWay | null {
  const type = str(r.type).toLowerCase()
  if (!['streamable-http', 'http', 'sse'].includes(type)) return null
  const inputs = new Inputs()
  const url = inputs.template(str(r.url), r.variables, 'address', 'Part of the address')
  if (!/^https?:\/\//i.test(url)) return null
  const headers: Record<string, string> = {}
  for (const h of list(r.headers)) {
    const name = str(h.name)
    if (!name) continue
    const value = str(h.value)
    headers[name] = value
      ? inputs.template(value, h.variables, 'header', str(h.description))
      : `{${inputs.add({ label: name, kind: 'header', description: str(h.description), secret: !!h.isSecret, required: !!h.isRequired, ...(str(h.default) ? { default: str(h.default) } : {}) }, name)}}`
  }
  return { label: 'On the web', where: url, config: { transport: 'http', url, headers, command: '', args: [], env: {} }, inputs: inputs.all }
}

const RUNNERS: Record<string, { label: string; command: string }> = {
  npm: { label: 'On this computer, with npx', command: 'npx' },
  pypi: { label: 'On this computer, with uvx', command: 'uvx' },
  oci: { label: 'On this computer, in Docker', command: 'docker' },
  nuget: { label: 'On this computer, with dnx', command: 'dnx' }
}

function packageWay(p: Raw): McpRegistryWay | null {
  const kind = str(p.registryType ?? p.registry_type).toLowerCase()
  const runner = RUNNERS[kind]
  const transport = isObj(p.transport) ? str(p.transport.type) : 'stdio'
  const id = str(p.identifier)
  if (!runner || !id || (transport && transport !== 'stdio')) return null
  const version = str(p.version)
  const inputs = new Inputs()
  const env: Record<string, string> = {}
  for (const e of list(p.environmentVariables ?? p.environment_variables)) {
    const name = str(e.name)
    if (!name) continue
    const value = str(e.value)
    env[name] = value
      ? inputs.template(value, e.variables, 'env', str(e.description))
      : `{${inputs.add({ label: name, kind: 'env', description: str(e.description), secret: !!e.isSecret, required: !!e.isRequired, ...(str(e.default) ? { default: str(e.default) } : {}) }, name)}}`
  }
  const runtime = argsOf(list(p.runtimeArguments ?? p.runtime_arguments), inputs)
  const pkgArgs = argsOf(list(p.packageArguments ?? p.package_arguments), inputs)
  const pinned = version && version !== 'latest'
  let args: string[]
  if (kind === 'npm') args = ['-y', ...runtime, pinned ? `${id}@${version}` : id, ...pkgArgs]
  else if (kind === 'pypi') args = [...runtime, pinned ? `${id}==${version}` : id, ...pkgArgs]
  else if (kind === 'nuget') args = [...runtime, pinned ? `${id}@${version}` : id, '--yes', ...pkgArgs]
  else {
    // Docker passes each variable through from Cloth's environment for the server: -e NAME.
    const passed = Object.keys(env).flatMap((n) => ['-e', n])
    const image = pinned && !/[:@]/.test(id.split('/').pop() ?? '') ? `${id}:${version}` : id
    args = ['run', '-i', '--rm', ...runtime, ...passed, image, ...pkgArgs]
  }
  const where = [runner.command, ...args].map((a) => a.replace(/\{([A-Za-z0-9_]+)\}/g, '<$1>')).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')
  return { label: runner.label, where, config: { transport: 'stdio', command: runner.command, args, env, headers: {} }, inputs: inputs.all }
}

/** Registry arguments as command-line words; a value still to fill in becomes an input. */
function argsOf(items: Raw[], inputs: Inputs): string[] {
  const out: string[] = []
  for (const a of items) {
    const named = str(a.type) === 'named'
    const name = str(a.name)
    const value = str(a.value)
    const def = str(a.default)
    let filled = value ? inputs.template(value, a.variables, 'argument', str(a.description)) : ''
    if (!filled) {
      // Optional and nothing to put: leave it out (an optional flag stays off).
      if (!a.isRequired && !def) continue
      const label = str(a.valueHint ?? a.value_hint) || name.replace(/^-+/, '') || 'argument'
      filled = `{${inputs.add({ label, kind: 'argument', description: str(a.description), secret: !!a.isSecret, required: !!a.isRequired, ...(def ? { default: def } : {}) }, label)}}`
    }
    if (named && name) out.push(name)
    out.push(filled)
  }
  return out
}

/**
 * A way's config with what was typed filled in. An optional value left empty leaves out the environment
 * variable, header or argument it belongs to (and Docker's `-e NAME` for it). Returns the problem when a
 * required value is missing.
 */
export function fillWay(way: McpRegistryWay, values: Record<string, string>): { config: McpRegistryWay['config']; missing: string | null } {
  const val = (key: string) => {
    const i = way.inputs.find((x) => x.key === key)
    return (values[key] ?? '').trim() || i?.default || ''
  }
  const missing = way.inputs.find((i) => i.required && !val(i.key))
  const fill = (s: string) => s.replace(/\{([A-Za-z0-9_]+)\}/g, (whole, key: string) => (way.inputs.some((i) => i.key === key) ? val(key) : whole))
  const holes = (s: string) => /\{([A-Za-z0-9_]+)\}/.test(s) && way.inputs.some((i) => s.includes(`{${i.key}}`) && !val(i.key))
  const env: Record<string, string> = {}
  const dropped = new Set<string>()
  for (const [k, v] of Object.entries(way.config.env ?? {})) {
    if (holes(v)) dropped.add(k)
    else env[k] = fill(v)
  }
  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(way.config.headers ?? {})) if (!holes(v)) headers[k] = fill(v)
  const args: string[] = []
  const src = way.config.args ?? []
  for (let i = 0; i < src.length; i++) {
    const a = src[i]
    const next = src[i + 1]
    // `-e NAME` for a variable that was left out.
    if (a === '-e' && next && dropped.has(next)) {
      i++
      continue
    }
    if (holes(a)) {
      // The flag before an empty value goes too.
      if (args.length && /^--?[\w-]+$/.test(args[args.length - 1]) && src[i - 1] === args[args.length - 1]) args.pop()
      continue
    }
    args.push(fill(a))
  }
  return {
    config: { ...way.config, url: way.config.url ? fill(way.config.url) : way.config.url, env, headers, args },
    missing: missing ? `Fill in ${missing.label}.` : null
  }
}

/** Results in a useful order: a name or title that is the query first, then ones starting with it, then the rest. */
export function rankRegistry(servers: McpRegistryServer[], query: string): McpRegistryServer[] {
  const q = query.trim().toLowerCase()
  const score = (s: McpRegistryServer) => {
    const t = s.title.toLowerCase()
    const last = (s.id.split('/').pop() ?? '').toLowerCase()
    if (t === q || s.suggestedName === q) return 0
    if (t.startsWith(q) || last.startsWith(q) || s.suggestedName.startsWith(q)) return 1
    if (t.includes(q) || last.includes(q)) return 2
    return 3
  }
  return servers.map((s, i) => ({ s, i, k: score(s) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.s)
}
