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

export function rowOrder(rows: Row[], rank: (r: Row) => number): Row[] {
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

export interface Family {
  key: string
  name: string
  versions: { label: string; row: Row }[]
}

const VERSION = /(?::[a-z0-9-]+|-(?:preview|latest|exp|experimental|beta|\d{4}-\d{2}(?:-\d{2})?|\d{8}|\d{2}-\d{2}|\d{4}))$/i

function baseId(id: string): string {
  let base = id
  while (VERSION.test(base)) base = base.replace(VERSION, '')
  return base || id
}

const versionLabel = (id: string, base: string) => (id === base ? 'Standard' : id.slice(base.length + 1).replace(/^./, (c) => c.toUpperCase()))

export function families(rows: Row[]): Family[] {
  const groups = new Map<string, Row[]>()
  for (const r of rows) {
    const key = r.kind === 'cloud' ? `f:${r.provider?.id}:${baseId(r.id)}` : r.key
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  return [...groups].map(([key, all]) => {
    if (all.length === 1) return { key, name: all[0].name, versions: [{ label: 'Standard', row: all[0] }] }
    const base = baseId(all[0].id)
    const versions = all.map((row) => ({ label: versionLabel(row.id, base), row })).sort((a, b) => Number(b.row.id === base) - Number(a.row.id === base) || byName.compare(a.label, b.label))
    return { key, name: base, versions }
  })
}

export type Job = 'chats' | 'images' | 'document search'
export const JOB_SETTING = { chats: 'defaultModel', images: 'imageModel', 'document search': 'embeddingModel' } as const
export const jobOf = (row: Row): Job => (row.caps.includes('image') ? 'images' : row.caps.includes('embedding') ? 'document search' : 'chats')

export const CAN: { cap: Cap; label: string }[] = [
  { cap: 'tools', label: 'Tools' },
  { cap: 'vision', label: 'Images' },
  { cap: 'reasoning', label: 'Thinking' },
  { cap: 'image', label: 'Makes images' },
  { cap: 'embedding', label: 'Document search' }
]
export const canDo = (row: Row): string => CAN.filter((c) => row.caps.includes(c.cap)).map((c) => c.label).join(', ') || 'Chat only'

export function costText(row: Row): string {
  if (row.free) return 'Free'
  if (!row.price) return 'Paid by use'
  if (!row.price.input && !row.price.output) return 'Free'
  return `${priceCell(row, 'input')} in, ${priceCell(row, 'output')} out per 1M tokens`
}

export const makerOf = (row: Row): string => (row.id.includes('/') ? row.id.split('/')[0] : providerName(row))
