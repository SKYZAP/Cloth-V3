import { jsonOrNull } from '@shared/failures'
export function parseJsonLoose<T>(text: string): T | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const candidates = [fenced?.[1], text]
  for (const c of candidates) {
    if (!c) continue
    const start = c.search(/[[{]/)
    if (start < 0) continue
    const open = c[start]
    const close = open === '{' ? '}' : ']'
    const end = c.lastIndexOf(close)
    if (end <= start) continue
    const parsed = jsonOrNull<T>(c.slice(start, end + 1))
    if (parsed !== null) return parsed
  }
  return null
}
