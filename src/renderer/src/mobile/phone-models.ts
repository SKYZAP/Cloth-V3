import type { LemonadeConfig, LemonadeLoadInput, LemonadeModel, LemonadeStatus, Runner, RunnerStatus, SystemUsage } from '@shared/types'
import { CHAT_MIN_CONTEXT, lemonadeRole, type LemonadeRole } from '@shared/lemonade'
import { estimateLemonadeMemory, formatGiB } from '@shared/run-memory'

export interface PhoneModel {
  key: string
  id: string
  kind: 'lemonade' | 'runner'
  name: string
  role: LemonadeRole
  state: 'loaded' | 'loading' | 'ready' | 'missing' | 'error'
  detail: string
  memoryMiB: number | null
  measured: boolean
  context: number | null
  error: string | null
}

export interface PhoneModelGroups {
  inUse: PhoneModel[]
  ready: PhoneModel[]
  other: PhoneModel[]
}

export interface PhoneModelInput {
  runners: Runner[]
  statuses: Record<string, RunnerStatus>
  models: LemonadeModel[]
  status: LemonadeStatus | null
  config: LemonadeConfig | null
  usage: SystemUsage | null
  downloading?: string[]
}

const contextWord = (n: number): string => (n >= 1024 ? `${Math.round(n / 1024)}K context` : `${n} context`)

function abilities(model: LemonadeModel, role: LemonadeRole): string {
  if (role === 'image') return 'makes images'
  if (role === 'embedding') return 'for knowledge search'
  if (role === 'reranking') return 'sorts search results'
  if (role === 'other') return 'Cloth doesn’t use it yet'
  const labels = model.labels.map((l) => l.toLowerCase())
  const able = ['chat', ...(labels.some((l) => l.startsWith('tool')) ? ['tools'] : []), ...(labels.includes('vision') || model.mmproj ? ['images'] : [])]
  return able.length > 1 ? `${able.slice(0, -1).join(', ')} and ${able.at(-1)}` : able[0]
}

export function phoneModels({ runners, statuses, models, status, config, usage, downloading = [] }: PhoneModelInput): PhoneModelGroups {
  const all: PhoneModel[] = []
  for (const r of runners) {
    const now = statuses[r.id]?.state ?? 'stopped'
    const memory = usage?.loaded.find((l) => l.id === r.id)
    all.push({
      key: `r:${r.id}`,
      id: r.id,
      kind: 'runner',
      name: r.name,
      role: r.mode === 'embedding' ? 'embedding' : r.mode === 'reranking' ? 'reranking' : 'chat',
      state: now === 'running' ? 'loaded' : now === 'starting' ? 'loading' : now === 'error' ? 'error' : r.modelPath ? 'ready' : 'missing',
      detail: [r.source?.quant, contextWord(r.contextSize)].filter(Boolean).join(', '),
      memoryMiB: memory?.aboutMiB || null,
      measured: !!memory?.measured,
      context: r.contextSize,
      error: statuses[r.id]?.error ?? null
    })
  }
  for (const m of models) {
    if (!m.downloaded && !m.loaded && !downloading.includes(m.id)) continue
    const live = status?.loadedModels.find((l) => l.model_name === m.id)
    const loaded = m.loaded || !!live
    const estimate = estimateLemonadeMemory(m, live?.recipe_options, config?.ctxSize)
    const role = lemonadeRole(m)
    all.push({
      key: `l:${m.id}`,
      id: m.id,
      kind: 'lemonade',
      name: m.id,
      role,
      state: loaded ? 'loaded' : m.downloaded ? 'ready' : 'missing',
      detail: [m.sizeGB ? `${m.sizeGB.toFixed(1)} GB` : null, abilities(m, role)].filter(Boolean).join(', '),
      memoryMiB: estimate.totalMiB || null,
      measured: false,
      context: estimate.isLlamaCpp ? estimate.ctxSize : null,
      error: null
    })
  }
  const inUse = all.filter((m) => m.state === 'loaded' || m.state === 'loading')
  const idle = all.filter((m) => !inUse.includes(m))
  const usable = (m: PhoneModel) => m.role === 'chat' || m.role === 'image'
  return { inUse, ready: idle.filter(usable), other: idle.filter((m) => !usable(m)) }
}

export function readiness(model: PhoneModel): string {
  if (model.state === 'loading') return 'Loading.'
  if (model.role === 'image') return 'Ready to make images.'
  if (model.role === 'embedding') return 'Ready for knowledge search.'
  if (model.role === 'reranking') return 'Sorting search results.'
  if (model.role === 'other') return 'Loaded.'
  if (model.context !== null && model.context < CHAT_MIN_CONTEXT) return 'Its context is too small for chats. Raise it in Options.'
  return 'Ready for chats and agents.'
}

export function memoryLine(model: PhoneModel): string {
  return model.memoryMiB ? `Using ${model.measured ? '' : 'about '}${formatGiB(model.memoryMiB)} GB.` : ''
}

export function quickLoad(model: LemonadeModel, config: LemonadeConfig | null): LemonadeLoadInput {
  if (model.recipe && model.recipe !== 'llamacpp') return { modelName: model.id }
  const saved = model.recipeOptions ?? {}
  const wanted = typeof saved.ctx_size === 'number' && saved.ctx_size > 0 ? saved.ctx_size : (config?.ctxSize ?? Math.min(model.contextWindow ?? 32768, 32768))
  return {
    modelName: model.id,
    ctxSize: Math.min(wanted, model.maxContextWindow ?? wanted),
    ...(typeof saved.llamacpp_backend === 'string' && saved.llamacpp_backend ? { llamacppBackend: saved.llamacpp_backend } : {}),
    ...(typeof saved.llamacpp_args === 'string' && saved.llamacpp_args ? { llamacppArgs: saved.llamacpp_args } : {})
  }
}
