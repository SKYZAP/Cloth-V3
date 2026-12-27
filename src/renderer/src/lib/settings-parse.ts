export interface ParsedValue<T> {
  ok: boolean
  value: T
  message?: string
}

export function parseNumberInput(raw: string, min: number, max: number, current: number): ParsedValue<number> {
  const cleaned = raw.trim().replace(/[,\s]/g, '')
  if (!cleaned) return { ok: false, value: current, message: `Enter a number from ${min.toLocaleString()} to ${max.toLocaleString()}.` }
  const n = Number(cleaned)
  if (!Number.isFinite(n)) return { ok: false, value: current, message: `Enter a number from ${min.toLocaleString()} to ${max.toLocaleString()}.` }
  const rounded = Math.round(n)
  if (rounded < min || rounded > max) {
    return { ok: true, value: Math.max(min, Math.min(max, rounded)), message: `Adjusted to ${min.toLocaleString()}–${max.toLocaleString()}.` }
  }
  return { ok: true, value: rounded }
}

export function parseMoneyInput(raw: string, current: number | null): ParsedValue<number | null> {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: null }
  const cleaned = trimmed.replace(/[$,\s]/g, '')
  const n = Number(cleaned)
  if (!cleaned || !Number.isFinite(n) || n <= 0) {
    return { ok: false, value: current, message: 'Enter a positive amount, or leave blank for none.' }
  }
  return { ok: true, value: Math.round(n * 100) / 100 }
}
