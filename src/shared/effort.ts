import type { ThinkingLevel } from './types'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh'

export const EFFORT_OPTIONS: { value: Effort; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Max' }
]

const EFFORTS = new Set<string>(EFFORT_OPTIONS.map((e) => e.value))

export function normalizeEffort(t: unknown): Effort {
  if (t === 'max') return 'xhigh'
  return typeof t === 'string' && EFFORTS.has(t) ? (t as Effort) : 'low'
}

export function normalizeEffortOrNull(t: unknown): Effort | null {
  return t === null || t === undefined ? null : normalizeEffort(t)
}

export function effortFor(t: unknown, efforts?: readonly Effort[] | null): Effort {
  const e = normalizeEffort(t)
  if (!efforts?.length || efforts.includes(e)) return e
  const order = EFFORT_OPTIONS.map((o) => o.value)
  return order.slice(order.indexOf(e)).find((x) => efforts.includes(x)) ?? order.filter((x) => efforts.includes(x)).at(-1)!
}

export function effortOptions(efforts?: readonly Effort[] | null): { value: Effort; label: string }[] {
  return efforts?.length ? EFFORT_OPTIONS.filter((o) => efforts.includes(o.value)) : EFFORT_OPTIONS
}

export function effortLabel(t: ThinkingLevel | null | undefined): string {
  const v = normalizeEffort(t)
  return EFFORT_OPTIONS.find((e) => e.value === v)!.label
}
