import { remember } from '@/lib/prefs'
import { useApp } from '@/lib/store'
import type { ModelInfo, ModelRef, Provider, Runner, RunnerStatus } from '@shared/types'
import { displayName, type Cap, type Row } from './table'

export type { Row } from './table'

export const runnerRef = (r: Runner): ModelRef => ({ providerId: `run-${r.id}`, modelId: r.alias })

export const isLocalUrl = (url: string) => /\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/.test(url)

export const starKeyOf = (ref: ModelRef) => `${ref.providerId}::${ref.modelId}`

export function toggleStar(key: string): void {
  const { settings, updateSettings } = useApp.getState()
  const now = settings?.starredModels ?? []
  void updateSettings({ starredModels: now.includes(key) ? now.filter((k) => k !== key) : [...now, key] })
}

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
        name: displayName(m.id, p.runnerId === 'lemonade'),
        source: p.name,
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
      name: r.name,
      source: 'llama.cpp',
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

export function ctxLabel(n: number | null): string {
  if (!n) return '—'
  if (n >= 1_000_000) return `${+(n / 1_048_576).toFixed(1)}M`
  if (n >= 1000) return `${Math.round(n / 1024)}K`
  return String(n)
}

const money = (n: number) => (n === 0 ? '0' : n < 1 ? n.toFixed(2).replace(/0$/, '') : n % 1 ? n.toFixed(2) : String(n))
export function priceLabel(row: Row): string {
  if (row.free) return 'Free'
  if (!row.price) return '—'
  return `$${money(row.price.input)} / $${money(row.price.output)}`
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
