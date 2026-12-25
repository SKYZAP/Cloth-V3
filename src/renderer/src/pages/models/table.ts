import { plainModelName, type LocalChoice, type LocalPlan } from '@shared/local-plan'
import type { ModelInfo, ModelRef, Provider, Runner } from '@shared/types'

export type Cap = 'reasoning' | 'vision' | 'tools' | 'embedding' | 'image'

export interface Row {
  key: string
  id: string
  source: string
  name: string
  kind: 'cloud' | 'server' | 'runner' | 'offer'
  ctx: number | null
  caps: Cap[]
  price: { input: number; output: number } | null
  free: boolean
  ref: ModelRef
  starKey: string
  provider?: Provider
  model?: ModelInfo
  runner?: Runner
  choice?: LocalChoice
}

export function offerRows(plan: LocalPlan): Row[] {
  return [...plan.choices, ...plan.big]
    .filter((c) => !c.installed && c.source !== 'runner')
    .map((c) => ({
      key: `o:${c.key}`,
      id: c.id,
      name: c.name,
      source: c.featured?.repo ?? 'Lemonade',
      kind: 'offer',
      ctx: c.featured?.contextSize ?? null,
      caps: [...(c.tools === false ? [] : (['tools'] as const)), ...(c.vision ? (['vision'] as const) : [])],
      price: null,
      free: true,
      ref: c.ref ?? { providerId: 'run-lemonade', modelId: c.id },
      starKey: '',
      choice: c
    }))
}

export function withChoices(rows: Row[], plan: LocalPlan | null): Row[] {
  if (!plan) return rows
  const by = new Map<string, LocalChoice>([...plan.choices, ...plan.big].flatMap((c) => (c.ref ? [[`${c.ref.providerId}::${c.ref.modelId}`, c] as const] : [])))
  return rows.map((r) => (by.has(r.starKey) ? { ...r, choice: by.get(r.starKey) } : r))
}

export const displayName = (id: string, local: boolean) => (local ? plainModelName(id) : id)

export const providerName = (row: Row): string => row.provider?.name ?? 'llama.cpp'

export function priceCell(row: Row, side: 'input' | 'output'): string {
  if (row.free) return 'Free'
  if (!row.price) return '—'
  const n = row.price[side]
  if (n === 0) return row.price.input === 0 && row.price.output === 0 ? 'Free' : '$0'
  return `$${n < 0.1 ? n.toFixed(3).replace(/0$/, '') : n.toFixed(2)}`
}

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

export function cardOrder(rows: Row[], rank: (r: Row) => number): Row[] {
  return rows
    .map((r) => ({ r, n: rank(r) }))
    .sort((a, b) => a.n - b.n || byName.compare(a.r.name, b.r.name) || a.r.source.localeCompare(b.r.source))
    .map((x) => x.r)
}

export function byProvider(rows: Row[]): { id: string; name: string; rows: Row[] }[] {
  const groups = new Map<string, { id: string; name: string; rows: Row[] }>()
  for (const r of rows) {
    if (r.kind !== 'cloud' || !r.provider) continue
    const g = groups.get(r.provider.id) ?? { id: r.provider.id, name: r.provider.name, rows: [] }
    g.rows.push(r)
    groups.set(g.id, g)
  }
  return [...groups.values()].sort((a, b) => byName.compare(a.name, b.name))
}

const bareId = (id: string) => id.toLowerCase().split('/').pop()!
export const sameModel = (rows: Row[], row: Row): Row[] => rows.filter((r) => bareId(r.id) === bareId(row.id))
