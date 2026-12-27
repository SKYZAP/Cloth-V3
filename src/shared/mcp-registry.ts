import type { McpClientConfig } from './types'

export interface McpRegistryInput {
  key: string
  label: string
  kind: 'env' | 'header' | 'argument' | 'address'
  description: string
  secret: boolean
  required: boolean
  default?: string
}

export interface McpRegistryWay {
  label: string
  where: string
  config: Pick<McpClientConfig, 'transport' | 'command' | 'args' | 'env' | 'url' | 'headers'>
  inputs: McpRegistryInput[]
}

export interface McpRegistryServer {
  id: string
  title: string
  description: string
  version: string
  official: boolean
  publisher?: string
  stars?: number
  repo?: string
  website?: string
  suggestedName: string
  ways: McpRegistryWay[]
}

type Raw = Record<string, unknown>
const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter(isObj) : [])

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
  const serverMeta = isObj(server._meta) ? server._meta['io.modelcontextprotocol.registry/publisher-provided'] : undefined
  const gh = isObj(serverMeta) && isObj(serverMeta.github) ? serverMeta.github : undefined
  const repo = isObj(server.repository) ? str(server.repository.url) : ''
  const website = str(server.websiteUrl) || str(gh?.homepageUrl)
  const nameWithOwner = str(gh?.nameWithOwner)
  const ghMatch = /^io\.github\.([^/]+)\//i.exec(id)
  const publisher = nameWithOwner.includes('/') ? nameWithOwner.split('/')[0] : ghMatch ? ghMatch[1] : id.includes('/') ? id.split('/')[0] : undefined
  const stars = typeof gh?.stargazerCount === 'number' ? gh.stargazerCount : undefined
  const suggestedName = nameFrom(last)
  const inOrg = typeof gh?.isInOrganization === 'boolean' ? gh.isInOrganization : undefined
  const isGithubUserNs = /^io\.github\./i.test(id)
  const isDomainVerified = id.includes('.') && !isGithubUserNs
  const isCuratedPartner = !id.includes('.') && id.includes('/')
  const official = inOrg === false ? false : isCuratedPartner || isDomainVerified || inOrg === true || /^io\.github\.modelcontextprotocol\//i.test(id) || (!!publisher && publisher.toLowerCase() === suggestedName)
  return {
    id,
    title: str(server.title) || str(gh?.displayName) || last,
    description: str(server.description),
    version: str(server.version),
    official,
    ...(publisher ? { publisher } : {}),
    ...(stars !== undefined ? { stars } : {}),
    ...(repo ? { repo } : {}),
    ...(website ? { website } : {}),
    suggestedName,
    ways
  }
}

function nameFrom(s: string): string {
  const base = s
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/(^|-)(mcp|server)(?=-|$)/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return (base || s.toLowerCase().replace(/[^a-z0-9_-]+/g, '-')).slice(0, 32) || 'server'
}

class Inputs {
  readonly all: McpRegistryInput[] = []
  add(i: Omit<McpRegistryInput, 'key'>, want: string): string {
    const base = want.replace(/[^A-Za-z0-9_]+/g, '_') || 'value'
    let key = base
    for (let n = 2; this.all.some((x) => x.key === key); n++) key = `${base}_${n}`
    this.all.push({ ...i, key })
    return key
  }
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
    const passed = Object.keys(env).flatMap((n) => ['-e', n])
    const image = pinned && !/[:@]/.test(id.split('/').pop() ?? '') ? `${id}:${version}` : id
    args = ['run', '-i', '--rm', ...runtime, ...passed, image, ...pkgArgs]
  }
  const where = [runner.command, ...args].map((a) => a.replace(/\{([A-Za-z0-9_]+)\}/g, '<$1>')).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')
  return { label: runner.label, where, config: { transport: 'stdio', command: runner.command, args, env, headers: {} }, inputs: inputs.all }
}

function argsOf(items: Raw[], inputs: Inputs): string[] {
  const out: string[] = []
  for (const a of items) {
    const named = str(a.type) === 'named'
    const name = str(a.name)
    const value = str(a.value)
    const def = str(a.default)
    let filled = value ? inputs.template(value, a.variables, 'argument', str(a.description)) : ''
    if (!filled) {
      if (!a.isRequired && !def) continue
      const label = str(a.valueHint ?? a.value_hint) || name.replace(/^-+/, '') || 'argument'
      filled = `{${inputs.add({ label, kind: 'argument', description: str(a.description), secret: !!a.isSecret, required: !!a.isRequired, ...(def ? { default: def } : {}) }, label)}}`
    }
    if (named && name) out.push(name)
    out.push(filled)
  }
  return out
}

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
    if (a === '-e' && next && dropped.has(next)) {
      i++
      continue
    }
    if (holes(a)) {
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

export function rankRegistry(servers: McpRegistryServer[], query: string): McpRegistryServer[] {
  const q = query.trim().toLowerCase()
  if (!q) {
    return servers
      .map((s, i) => ({ s, i }))
      .sort((a, b) => Number(b.s.official) - Number(a.s.official) || (b.s.stars ?? -1) - (a.s.stars ?? -1) || a.i - b.i)
      .map((x) => x.s)
  }
  const score = (s: McpRegistryServer) => {
    const t = s.title.toLowerCase()
    const last = (s.id.split('/').pop() ?? '').toLowerCase()
    const pub = (s.publisher ?? '').toLowerCase()
    let k = 3
    if (t === q || s.suggestedName === q || pub === q) k = 0
    else if (t.startsWith(q) || last.startsWith(q) || s.suggestedName.startsWith(q) || pub.startsWith(q)) k = 1
    else if (t.includes(q) || last.includes(q) || pub.includes(q)) k = 2
    return k === 0 ? (s.official ? 0 : 1) : s.official ? 2 + k : 6 + k
  }
  return servers
    .map((s, i) => ({ s, i, k: score(s) }))
    .sort((a, b) => a.k - b.k || (b.s.stars ?? -1) - (a.s.stars ?? -1) || a.i - b.i)
    .map((x) => x.s)
}
