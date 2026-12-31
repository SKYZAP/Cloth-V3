import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { absentSync } from '@shared/failures'
import { COPIED_SETTINGS, COPY_VERSION, type AddedSettings, type AgentCopy, type McpCopy, type ProviderCopy, type SettingsCopy } from '@shared/settings-copy'
import type { ModelRef, Settings } from '@shared/types'
import { globalRulesDir } from './agent/rules'
import { withoutSecrets } from './core/backup-secrets'
import { mapSecrets } from './core/secret-fields'
import type { Services } from './services'

type Source = Pick<Services, 'ctx' | 'settings' | 'providers' | 'agents'>

const RULE_FILES = ['.yml', '.yaml']
const isRule = (file: string) => RULE_FILES.includes(extname(file).toLowerCase())

const rulesIn = (dir: string) =>
  absentSync(() => readdirSync(dir, { withFileTypes: true }), [], 'listing the coding rules')
    .filter((e) => e.isFile() && isRule(e.name))
    .map((e) => ({ file: e.name, text: readFileSync(join(dir, e.name), 'utf8') }))

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const signInOf = (p: { authType?: string; builtinProviderId?: string }) => (p.authType === 'oauth' ? p.builtinProviderId : undefined)

function packProviders({ providers }: Source, withKeys: boolean): ProviderCopy[] {
  return providers
    .list()
    .filter((p) => !p.local)
    .map((p) => {
      const plain = { id: p.id, name: p.name, kind: p.kind, baseUrl: p.baseUrl, headers: p.headers, models: p.models, enabled: p.enabled }
      const signIn = signInOf(p)
      const bare = withoutSecrets(plain) as typeof plain
      if (signIn) return { ...bare, models: [], signIn }
      if (withKeys) return { ...plain, ...(p.hasApiKey ? { apiKey: providers.apiKey(p.id) } : {}) }
      return p.hasApiKey || !same(bare, plain) ? { ...bare, lacksKey: true } : plain
    })
}

export function packSettings(s: Source, withKeys: boolean): SettingsCopy {
  const all = s.settings.get()
  const settings: SettingsCopy['settings'] = Object.fromEntries(COPIED_SETTINGS.filter((k) => all[k] !== undefined).map((k) => [k, all[k]]))
  return {
    v: COPY_VERSION,
    withKeys,
    settings: withKeys ? settings : (withoutSecrets(settings) as typeof settings),
    providers: packProviders(s, withKeys),
    agents: s.agents.list().map(({ id, name, builtin, createdAt: _c, updatedAt: _u, ...config }): AgentCopy => ({ id, name, builtin, config: { ...config, collectionIds: [] } })),
    mcp: all.mcpClients.map((client): McpCopy => {
      const bare = withoutSecrets(client) as typeof client
      const lacksKey = !withKeys && !same(bare, client)
      return { client: lacksKey ? bare : client, lacksKey }
    }),
    rules: rulesIn(globalRulesDir(s.ctx.configDir))
  }
}

const isRef = (v: object): v is ModelRef => 'providerId' in v && typeof v.providerId === 'string'

function pointTo<T>(value: T, idOf: (id: string) => string | null): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk)
    if (!v || typeof v !== 'object') return v
    if (!isRef(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
    const providerId = idOf(v.providerId)
    return providerId ? { ...v, providerId } : null
  }
  return walk(value) as T
}

function starsFor(keys: string[] | undefined, idOf: (id: string) => string | null): string[] {
  return (keys ?? []).flatMap((key) => {
    const at = key.indexOf('::')
    const id = idOf(key.slice(0, at))
    return id ? [`${id}${key.slice(at)}`] : []
  })
}

function addProvider({ ctx, providers }: Source, p: ProviderCopy): { id: string; signIn: boolean; needsKey: boolean } {
  const all = providers.list().filter((x) => !x.local)
  const here = all.find((x) => x.id === p.id) ?? all.find((x) => (p.signIn ? signInOf(x) === p.signIn : !signInOf(x) && x.kind === p.kind && x.baseUrl === p.baseUrl && x.name.toLowerCase() === p.name.toLowerCase()))
  if (here && signInOf(here)) return { id: here.id, signIn: false, needsKey: false }
  const { name, kind, baseUrl, enabled, apiKey } = p
  const sameServer = here?.baseUrl === baseUrl
  const headers = mapSecrets(p.headers, (v, k) => v || (sameServer ? here.headers[k] : '') || '')
  const input = { name, kind, baseUrl, enabled, headers, apiKey: apiKey ?? (sameServer ? undefined : '') }
  const { id } = here ? providers.update(here.id, input) : providers.create(input, p.id)
  if (p.signIn) ctx.kv.set(`provider.meta.${id}`, { builtinProviderId: p.signIn })
  providers.setModels(id, p.models)
  return { id, signIn: !!p.signIn, needsKey: !!p.lacksKey && !sameServer }
}

function addMcp({ settings }: Source, copies: McpCopy[]): string[] {
  const clients = settings.get().mcpClients
  const needKeys: string[] = []
  for (const { client, lacksKey } of copies) {
    const at = clients.findIndex((c) => c.id === client.id || c.name === client.name)
    if (lacksKey && at >= 0 && clients[at].id === client.id) continue
    if (lacksKey) needKeys.push(client.name)
    clients.splice(at < 0 ? clients.length : at, 1, lacksKey ? { ...client, enabled: false } : client)
  }
  settings.update({ mcpClients: clients })
  return needKeys
}

function addRules(dir: string, rules: SettingsCopy['rules']): number {
  mkdirSync(dir, { recursive: true })
  const here = new Map(rulesIn(dir).map((r) => [r.file, r.text]))
  const changed = rules.filter((r) => r.file === basename(r.file) && !r.file.includes('\\') && isRule(r.file) && here.get(r.file) !== r.text)
  for (const r of changed) writeFileSync(join(dir, r.file), r.text)
  return changed.length
}

export function addSettings(s: Source, copy: SettingsCopy): AddedSettings {
  if (copy.v !== COPY_VERSION) throw new Error('These settings are from a newer Cloth. Update Cloth in VS Code, then copy them again.')
  const added = copy.providers.map((p) => ({ ...addProvider(s, p), from: p.id, name: p.name }))
  const ids = new Map([...s.providers.list().map((p) => [p.id, p.id] as const), ...added.map((a) => [a.from, a.id] as const)])
  const idOf = (id: string) => ids.get(id) ?? null

  const { starredModels, hiddenModels, defaultModel, ...rest } = copy.settings
  const model = pointTo(defaultModel ?? null, idOf) ?? s.settings.get().defaultModel
  const patch: Partial<Settings> = { ...pointTo(rest, idOf), starredModels: starsFor(starredModels, idOf), hiddenModels: starsFor(hiddenModels, idOf), defaultModel: model }
  s.settings.update(Object.fromEntries(COPIED_SETTINGS.filter((k) => k in patch).map((k) => [k, patch[k]])))

  const mcpNeedKeys = addMcp(s, copy.mcp)
  return {
    providers: added.length,
    agents: s.agents.adopt(pointTo(copy.agents, idOf)),
    mcp: copy.mcp.length,
    rules: addRules(globalRulesDir(s.ctx.configDir), copy.rules),
    signIn: added.filter((a) => a.signIn).map((a) => a.name),
    needKeys: [...added.filter((a) => a.needsKey).map((a) => a.name), ...mcpNeedKeys]
  }
}
