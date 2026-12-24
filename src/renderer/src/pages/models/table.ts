import { plainModelName, type LocalChoice, type LocalPlan } from '@shared/local-plan'
import { contextIsGuess, type ModelInfo, type ModelRef, type Provider, type Runner } from '@shared/types'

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

export const runsOn = (row: Row, here: string): string => (row.kind === 'cloud' ? providerName(row) : row.kind === 'server' && row.provider && !row.provider.runnerId ? `${here}, ${row.provider.name}` : here)

export interface RowStatus {
  kind: 'use' | 'ready' | 'busy' | 'off' | 'download' | 'big' | 'none'
  label: string
}

const STATUS_ORDER: RowStatus['kind'][] = ['use', 'busy', 'ready', 'off', 'download', 'none', 'big']

export function rowStatus(row: Row, now: { inUse?: boolean; starting?: boolean; downloading?: number | null }): RowStatus {
  if (now.downloading !== undefined) return { kind: 'busy', label: now.downloading === null ? 'Downloading' : `Downloading, ${now.downloading}%` }
  if (now.starting) return { kind: 'busy', label: 'Loading' }
  if (now.inUse) return { kind: 'use', label: 'In use' }
  if (row.choice?.place === 'too-big') return { kind: 'big', label: 'Too big' }
  if (row.kind === 'offer' || (row.runner && !row.runner.modelPath)) return row.choice?.downloadGB ? { kind: 'download', label: 'Download' } : { kind: 'none', label: 'No model file' }
  if (row.provider && !row.provider.enabled) return { kind: 'off', label: 'Turned off' }
  return { kind: 'ready', label: 'Ready' }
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

export function costCell(row: Row): string | null {
  if (row.free || (row.price && !row.price.input && !row.price.output)) return 'Free'
  return row.price ? `${priceCell(row, 'input')} in, ${priceCell(row, 'output')} out` : null
}

export type SortKey = 'id' | 'where' | 'caps' | 'ctx' | 'cost' | 'status'
export interface ModelSort {
  key: SortKey
  dir: 1 | -1
}
export const SORT_START: Record<SortKey, 1 | -1> = { id: 1, where: 1, caps: -1, ctx: -1, cost: 1, status: 1 }

function sortValue(row: Row, key: SortKey, status: (r: Row) => RowStatus): string | number | null {
  switch (key) {
    case 'id':
      return row.name
    case 'where':
      return `${row.kind === 'cloud' ? 1 : 0}${providerName(row)}`
    case 'caps':
      return row.caps.length
    case 'ctx':
      return row.model && contextIsGuess(row.model) ? null : row.ctx
    case 'cost':
      return row.free ? 0 : row.price ? row.price.input + row.price.output : null
    case 'status':
      return STATUS_ORDER.indexOf(status(row).kind)
  }
}

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function sortRows(rows: Row[], { key, dir }: ModelSort, status: (r: Row) => RowStatus = (r) => rowStatus(r, {})): Row[] {
  return rows
    .map((row) => ({ row, value: sortValue(row, key, status) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) {
        if (a.value !== b.value) return a.value === null ? 1 : -1
      } else {
        const d = typeof a.value === 'string' ? names.compare(a.value, String(b.value)) : a.value - Number(b.value)
        if (d) return d * dir
      }
      return names.compare(a.row.name, b.row.name) || names.compare(providerName(a.row), providerName(b.row))
    })
    .map((x) => x.row)
}

const bareId = (id: string) => id.toLowerCase().split('/').pop()!
export const sameModel = (rows: Row[], row: Row): Row[] => rows.filter((r) => bareId(r.id) === bareId(row.id))
