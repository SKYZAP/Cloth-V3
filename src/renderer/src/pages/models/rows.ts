import { remember } from '@/lib/prefs'
import type { ModelInfo, ModelRef, Provider, Runner, RunnerStatus } from '@shared/types'
import { SORT_START, type Cap, type ModelSort, type Row } from './table'
import type { SourceFilter } from './ui'

export type { Row } from './table'

export const runnerRef = (r: Runner): ModelRef => ({ providerId: `run-${r.id}`, modelId: r.alias })

export const isLocalUrl = (url: string) => /\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/.test(url)
export const isOllama = (p: Provider) => /ollama/i.test(p.name) || /:11434\b/.test(p.baseUrl)
export const isLemonade = (p: Provider) => p.id === 'run-lemonade' || /lemonade/i.test(p.name) || /:13305\b/.test(p.baseUrl)

export const CAP_LABEL: Record<Cap, string> = { reasoning: 'Reasoning', vision: 'Vision', tools: 'Tools', embedding: 'Embeddings', image: 'Images' }
export const CAPS: Cap[] = ['reasoning', 'vision', 'tools', 'image', 'embedding']
export const CAP_HINT: Record<Cap, string> = {
  reasoning: 'Thinks before it answers.',
  vision: 'Reads images you attach.',
  tools: "Gets Cloth's tools in chats.",
  embedding: 'Indexes knowledge collections.',
  image: 'Makes pictures.'
}
export const CAP_TONE: Record<Cap, string> = {
  reasoning: 'text-[#dac1f8] bg-[#dac1f8]/10',
  vision: 'text-[#9fdbf4] bg-[#9fdbf4]/10',
  tools: 'text-[#7dd3c0] bg-[#7dd3c0]/10',
  image: 'text-warn bg-warn/10',
  embedding: 'text-[#c9a3f5] bg-[#c9a3f5]/12'
}

export const starKeyOf = (ref: ModelRef) => `${ref.providerId}::${ref.modelId}`

function capsOf(m: Pick<ModelInfo, 'reasoning' | 'vision' | 'embedding' | 'image'>): Cap[] {
  const out: Cap[] = []
  if (m.reasoning) out.push('reasoning')
  if (m.vision) out.push('vision')
  if (!m.embedding && !m.image) out.push('tools')
  if (m.embedding) out.push('embedding')
  if (m.image) out.push('image')
  return out
}

export function buildRows(providers: Provider[], runners: Runner[] | null): Row[] {
  const out: Row[] = []
  const served = new Map(providers.filter((p) => p.runnerId).map((p) => [p.runnerId!, p]))
  for (const p of providers) {
    if (p.runnerId && p.runnerId !== 'lemonade') continue
    const local = isLocalUrl(p.baseUrl)
    for (const m of p.models) {
      const ref = { providerId: p.id, modelId: m.id }
      out.push({
        key: `p:${p.id}:${m.id}`,
        id: m.id,
        source: local ? `${p.name}, this PC` : p.name,
        kind: local ? 'server' : 'cloud',
        ctx: m.contextWindow || null,
        caps: capsOf(m),
        price: local ? null : (m.pricing ?? m.listPrice ?? null),
        free: local,
        ref,
        starKey: starKeyOf(ref),
        provider: p,
        model: m
      })
    }
  }
  for (const r of runners ?? []) {
    const live = served.get(r.id)?.models[0]
    const ref = runnerRef(r)
    out.push({
      key: `r:${r.id}`,
      id: r.alias || r.name,
      source: 'llama.cpp, this PC',
      kind: 'runner',
      ctx: r.contextSize,
      caps: r.mode === 'embedding' ? ['embedding'] : capsOf({ reasoning: !!live?.reasoning || !!r.builtin, vision: !!r.mmprojPath, embedding: false, image: false }),
      price: null,
      free: true,
      ref,
      starKey: starKeyOf(ref),
      runner: r
    })
  }
  return out
}

export function matchesSource(row: Row, source: SourceFilter, starred: Set<string>): boolean {
  switch (source.kind) {
    case 'all':
      return true
    case 'favourites':
      return starred.has(row.starKey)
    case 'provider':
    case 'server':
      return row.provider?.id === source.id
    case 'llama':
      return row.kind === 'runner'
  }
}

export type CapFilter = 'any' | 'reasoning' | 'vision' | 'tools' | 'embedding' | 'image' | 'free'
export const CHIPS: { id: CapFilter; label: string }[] = [
  { id: 'any', label: 'Any' },
  { id: 'reasoning', label: 'Reasoning' },
  { id: 'vision', label: 'Vision' },
  { id: 'tools', label: 'Tools' },
  { id: 'embedding', label: 'Embeddings' },
  { id: 'image', label: 'Images' },
  { id: 'free', label: 'Free' }
]

export function matchesChip(row: Row, chip: CapFilter): boolean {
  if (chip === 'any') return true
  if (chip === 'free') return row.free || (!!row.price && row.price.input === 0 && row.price.output === 0)
  return row.caps.includes(chip)
}

export function ctxLabel(n: number | null): string {
  if (!n) return '—'
  if (n >= 1_000_000) return `${+(n / 1_048_576).toFixed(1)}M`
  if (n >= 1000) return `${Math.round(n / 1024)}K`
  return String(n)
}

const money = (n: number) => (n === 0 ? '0' : n < 1 ? n.toFixed(2).replace(/0$/, '') : n % 1 ? n.toFixed(2) : String(n))
export function priceLabel(row: Row): string {
  if (row.free) return 'Free, on device'
  if (!row.price) return '—'
  return `$${money(row.price.input)} / $${money(row.price.output)}`
}

const SORT = 'cloth.models.sort'
export function savedSort(): ModelSort {
  try {
    const s = JSON.parse(localStorage.getItem(SORT) ?? 'null') as ModelSort | null
    if (s && s.key in SORT_START && (s.dir === 1 || s.dir === -1)) return s
  } catch {
    return { key: 'id', dir: 1 }
  }
  return { key: 'id', dir: 1 }
}
export const saveSort = (s: ModelSort) => remember(SORT, JSON.stringify(s))

export function capsLabel(caps: Cap[]): string {
  if (!caps.length) return '—'
  const words = caps.map((c) => CAP_LABEL[c])
  return [words[0], ...words.slice(1).map((w) => w.toLowerCase())].join(', ')
}

const FETCHED = 'cloth.models.fetchedAt'
export function fetchedTimes(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(FETCHED) ?? '{}') as Record<string, number>
  } catch {
    return {}
  }
}
export function markFetched(ids: string[]): void {
  const all = fetchedTimes()
  for (const id of ids) all[id] = Date.now()
  remember(FETCHED, JSON.stringify(all))
}

export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 45) return 'just now'
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'} ago`
  if (s < 3600) return unit(Math.round(s / 60), 'minute')
  if (s < 86400) return unit(Math.round(s / 3600), 'hour')
  return unit(Math.round(s / 86400), 'day')
}

export const isRunning = (s: RunnerStatus | undefined) => s?.state === 'running' || s?.state === 'starting'
