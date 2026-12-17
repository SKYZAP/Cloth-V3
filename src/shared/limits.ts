export type Counts = Record<string, Record<string, number>>

export interface LimitsFile {
  version: 1
  maxLines: number
  limits: Counts
}

export interface OverLimit {
  rule: string
  file: string
  count: number
  limit: number
}

export const LIMITS_PATH = '.cloth/limits.json'
export const SIZE_RULE = 'size/max-lines'
export const DEFAULT_MAX_LINES = 1000

const isCounts = (v: unknown): v is Counts =>
  !!v && typeof v === 'object' && Object.values(v).every((files) => !!files && typeof files === 'object' && Object.values(files).every((n) => typeof n === 'number' && n >= 0))

export function parseLimits(text: string | null): LimitsFile {
  const empty: LimitsFile = { version: 1, maxLines: DEFAULT_MAX_LINES, limits: {} }
  if (!text?.trim()) return empty
  const raw: unknown = JSON.parse(text)
  if (!raw || typeof raw !== 'object') return empty
  const { maxLines, limits } = raw as { maxLines?: unknown; limits?: unknown }
  return { version: 1, maxLines: typeof maxLines === 'number' && maxLines >= 0 ? maxLines : DEFAULT_MAX_LINES, limits: isCounts(limits) ? limits : {} }
}

export function serializeLimits(file: LimitsFile): string {
  const limits: Counts = {}
  for (const rule of Object.keys(file.limits).sort()) {
    const files = Object.entries(file.limits[rule]).filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b))
    if (files.length) limits[rule] = Object.fromEntries(files)
  }
  return `${JSON.stringify({ version: 1, maxLines: file.maxLines, limits }, null, 2)}\n`
}

const countOf = (counts: Counts, rule: string, file: string) => counts[rule]?.[file] ?? 0

function limitOf(file: LimitsFile, before: Counts, rule: string, path: string): number {
  const entry = file.limits[rule]?.[path]
  if (rule !== SIZE_RULE) return entry ?? countOf(before, rule, path)
  if (!file.maxLines) return Infinity
  return entry ?? Math.max(file.maxLines, countOf(before, rule, path))
}

const rulesIn = (...all: Counts[]) => [...new Set(all.flatMap((c) => Object.keys(c)))]

export function overLimits(file: LimitsFile, before: Counts, after: Counts, touched: string[]): OverLimit[] {
  const out: OverLimit[] = []
  for (const rule of rulesIn(file.limits, before, after)) {
    const rows = touched.map((path) => ({ path, count: countOf(after, rule, path), limit: limitOf(file, before, rule, path) }))
    const over = rows.filter((r) => r.count > r.limit)
    if (!over.length) continue
    const freed = rule === SIZE_RULE ? 0 : rows.reduce((sum, r) => sum + Math.max(0, r.limit - r.count), 0)
    const excess = over.reduce((sum, r) => sum + (r.count - r.limit), 0)
    if (excess > freed) out.push(...over.map((r) => ({ rule, file: r.path, count: r.count, limit: r.limit })))
  }
  return out
}

export function lowered(file: LimitsFile, before: Counts, after: Counts, touched: string[]): LimitsFile {
  const limits: Counts = Object.fromEntries(Object.entries(file.limits).map(([rule, files]) => [rule, { ...files }]))
  for (const rule of rulesIn(file.limits, before, after)) {
    for (const path of touched) {
      const limit = limitOf(file, before, rule, path)
      const next = Math.min(limit, countOf(after, rule, path))
      const keep = rule === SIZE_RULE ? next > file.maxLines && file.maxLines > 0 : next > 0
      limits[rule] ??= {}
      if (keep) limits[rule][path] = next
      else delete limits[rule][path]
    }
  }
  return { ...file, limits }
}
