// Model facts (context size, output limit, prices, compat, thinking levels) from pi-ai's built-in catalogue.
// A provider is matched to the catalogue by its host (openrouter.ai, api.z.ai, …) or by its native kind;
// a model the host's catalogue doesn't list is matched by id against the model maker's own catalogue, so
// "claude-opus-5.5" behind a proxy still gets Opus 5.5's limits and price. Servers on this PC are never priced.
import type { Api, Model } from '@earendil-works/pi-ai'
import { getBuiltinModels, getBuiltinProviders } from '@earendil-works/pi-ai/providers/all'
import type { ProviderKind } from '@shared/types'

export type CatalogModel = Model<Api>
export type Cost = CatalogModel['cost']

const FREE: Cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

/** Catalogue providers that sell their own models, tried first when matching by id alone. */
const MAKERS = ['anthropic', 'openai', 'google', 'zai', 'deepseek', 'xai', 'mistral', 'moonshotai', 'minimax', 'xiaomi', 'meta', 'nvidia']

const KIND_TO_BUILTIN: Partial<Record<ProviderKind, string>> = {
  openai: 'openai',
  anthropic: 'anthropic',
  google: 'google',
  'google-vertex': 'google-vertex',
  'amazon-bedrock': 'amazon-bedrock',
  azure: 'azure',
  mistral: 'mistral',
  'openai-codex': 'openai-codex'
}

let built: { byProvider: Map<string, Map<string, CatalogModel>>; byHost: Map<string, string[]>; byKey: Map<string, CatalogModel> } | null = null

function catalogue() {
  if (built) return built
  const byProvider = new Map<string, Map<string, CatalogModel>>()
  const byHost = new Map<string, string[]>()
  const byKey = new Map<string, CatalogModel>()
  const providers = getBuiltinProviders() as string[]
  const order = [...MAKERS.filter((p) => providers.includes(p)), ...providers.filter((p) => !MAKERS.includes(p))]
  for (const p of order) {
    const models = new Map<string, CatalogModel>()
    for (const m of getBuiltinModels(p as never) as CatalogModel[]) {
      models.set(m.id.toLowerCase(), m)
      const host = hostOf(m.baseUrl)
      if (host) byHost.set(host, [...new Set([...(byHost.get(host) ?? []), p])])
      // The first (maker's own) entry wins; a free plan's zero price never stands in for a real one.
      const key = modelKey(m.id)
      const had = byKey.get(key)
      if (!had || (isFree(had.cost) && !isFree(m.cost))) byKey.set(key, m)
    }
    byProvider.set(p, models)
  }
  built = { byProvider, byHost, byKey }
  return built
}

export function hostOf(url: string | undefined): string | null {
  try {
    return url ? new URL(url).hostname.toLowerCase() : null
  } catch {
    return null
  }
}

const isFree = (c: Cost) => !(c.input > 0 || c.output > 0)

/** One spelling for a model across catalogues: no maker prefix or tag, lower case, dots and underscores as dashes. */
export function modelKey(id: string): string {
  return id
    .toLowerCase()
    .replace(/:.*$/, '')
    .split('/')
    .pop()!
    .replace(/^(anthropic|openai|google|zai|z-ai|zai-org|deepseek|mistralai|meta-llama|qwen|x-ai|moonshotai|minimax)[.-]/, '')
    .replace(/[._]/g, '-')
}

/** A server on this PC or the local network (LM Studio, Ollama, Lemonade, a runner): its models cost nothing. */
export function isLocalUrl(url: string): boolean {
  const host = hostOf(url)
  if (!host) return false
  return host === 'localhost' || host === '::1' || host === '[::1]' || host.endsWith('.local') || host.endsWith('.lan') || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0$)/.test(host)
}

/** Match a builtin pi-ai provider id from a Cloth provider's kind or baseUrl host. */
export function builtinProviderIdFor(provider: { kind: ProviderKind; baseUrl: string; builtinProviderId?: string }): string | null {
  if (provider.builtinProviderId) return provider.builtinProviderId
  const direct = KIND_TO_BUILTIN[provider.kind]
  if (direct && (isLocalUrl(provider.baseUrl) === false || direct === 'openai-codex')) return direct
  const { byHost } = catalogue()
  const host = hostOf(provider.baseUrl)
  if (host) {
    const matches = byHost.get(host)
    if (matches?.length) return matches[0]
  }
  return direct ?? null
}

/** The catalogue entry for a model as served by this provider, or null when nothing fits or server is local. */
export function catalogModel(provider: { kind: ProviderKind; baseUrl: string; builtinProviderId?: string }, id: string): CatalogModel | null {
  const { byProvider, byHost, byKey } = catalogue()
  const lower = id.toLowerCase()
  const own = [
    ...(provider.builtinProviderId ? [provider.builtinProviderId] : []),
    ...(byHost.get(hostOf(provider.baseUrl) ?? '') ?? []),
    ...(KIND_TO_BUILTIN[provider.kind] ? [KIND_TO_BUILTIN[provider.kind]!] : [])
  ]
  for (const p of new Set(own)) {
    const m = byProvider.get(p)?.get(lower)
    if (m) return m
  }
  if (isLocalUrl(provider.baseUrl)) return null
  return byKey.get(modelKey(id)) ?? null
}

/**
 * Capability & compat lookup by model id alone (even for local servers), so local models still inherit
 * reasoning/vision/thinkingLevelMap/compat metadata while staying priced at $0.
 */
export function catalogCapabilities(id: string): CatalogModel | null {
  const { byKey } = catalogue()
  return byKey.get(modelKey(id)) ?? null
}

/** USD per 1M tokens for this model at this provider; all zero when local or unknown. */
export function catalogCost(provider: { kind: ProviderKind; baseUrl: string; builtinProviderId?: string }, id: string): Cost {
  if (isLocalUrl(provider.baseUrl)) return FREE
  return catalogModel(provider, id)?.cost ?? FREE
}
