import { contextIsGuess, type ModelInfo, type ModelRef, type Provider, type Runner } from '@shared/types'

export type Cap = 'reasoning' | 'vision' | 'tools' | 'embedding' | 'image'

export interface Row {
  key: string
  id: string
  source: string
  kind: 'cloud' | 'server' | 'runner'
  ctx: number | null
  caps: Cap[]
  price: { input: number; output: number } | null
  free: boolean
  ref: ModelRef
  starKey: string
  provider?: Provider
  model?: ModelInfo
  runner?: Runner
}

export const providerName = (row: Row): string => row.provider?.name ?? 'llama.cpp'

export function priceCell(row: Row, side: 'input' | 'output'): string {
  if (row.free) return 'Free'
  if (!row.price) return '—'
  const n = row.price[side]
  if (n === 0) return row.price.input === 0 && row.price.output === 0 ? 'Free' : '$0'
  return `$${n < 0.1 ? n.toFixed(3).replace(/0$/, '') : n.toFixed(2)}`
}

export type SortKey = 'id' | 'provider' | 'caps' | 'ctx' | 'input' | 'output'
export interface ModelSort {
  key: SortKey
  dir: 1 | -1
}
export const SORT_START: Record<SortKey, 1 | -1> = { id: 1, provider: 1, caps: -1, ctx: -1, input: 1, output: 1 }

function sortValue(row: Row, key: SortKey): string | number | null {
  switch (key) {
    case 'id':
      return row.id
    case 'provider':
      return providerName(row)
    case 'caps':
      return row.caps.length
    case 'ctx':
      return row.model && contextIsGuess(row.model) ? null : row.ctx
    case 'input':
    case 'output':
      return row.free ? 0 : (row.price?.[key] ?? null)
  }
}

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function sortRows(rows: Row[], { key, dir }: ModelSort): Row[] {
  return rows
    .map((row) => ({ row, value: sortValue(row, key) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) {
        if (a.value !== b.value) return a.value === null ? 1 : -1
      } else {
        const d = typeof a.value === 'string' ? names.compare(a.value, String(b.value)) : a.value - Number(b.value)
        if (d) return d * dir
      }
      return names.compare(a.row.id, b.row.id) || names.compare(providerName(a.row), providerName(b.row))
    })
    .map((x) => x.row)
}

const bareId = (id: string) => id.toLowerCase().split('/').pop()!
export const sameModel = (rows: Row[], row: Row): Row[] => rows.filter((r) => bareId(r.id) === bareId(row.id))
