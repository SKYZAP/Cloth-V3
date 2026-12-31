export const SPECS_PATH = '@specs'
export const OLD_SPECS_PATH = 'docs/specs'

export const isSpecPath = (path: string) => path.startsWith(`${OLD_SPECS_PATH}/`) || /(^|\/)\.cloth(-dev)?\/[^/]+\/specs\//.test(path)

export interface SpecOutline {
  title: string | null
  leftOut: string[]
}

const LEFT_OUT = /^#{2,4}\s*(?:\d+\.\s*)?(?:out of scope|not in scope|left out(?: for now)?|non-goals)\s*:?\s*$/i
const plain = (s: string) => s.replace(/[*_`]+/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim()

export function specOutline(text: string): SpecOutline {
  const lines = text.split(/\r?\n/)
  const title = plain(/^#\s+(.+)$/m.exec(text)?.[1] ?? '').replace(/^spec(?:ification)?\s*[:–-]\s*/i, '')
  const at = lines.findIndex((l) => LEFT_OUT.test(l.trim()))
  const leftOut: string[] = []
  if (at >= 0)
    for (const line of lines.slice(at + 1)) {
      if (/^#{1,6}\s/.test(line)) break
      if (/^\s{2,}/.test(line) && leftOut.length) continue
      const item = plain(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''))
      if (item && !/^(none|nothing|n\/a)\.?$/i.test(item)) leftOut.push(item)
    }
  return { title: title || null, leftOut }
}

export function decisionsOf<T extends { path: string; text: string }>(slug: string | null, records: T[], docs: (string | null | undefined)[]): T[] {
  if (!slug) return []
  const written = docs.filter(Boolean).join('\n')
  const named = new RegExp(`docs/specs/${slug}(?![\\w-])|^\\W*spec\\W+${slug}(?![\\w-])`, 'im')
  return records.filter((r) => {
    const name = (r.path.split('/').pop() ?? '').replace(/\.md$/i, '')
    if (/^readme$/i.test(name)) return false
    if (named.test(r.text) || (name && written.includes(name))) return true
    const n = /^0*(\d+)/.exec(name)?.[1]
    return !!n && new RegExp(`\\b(?:ADR|decision(?: record)?)s?[\\s#-]*0*${n}\\b`, 'i').test(written)
  })
}
