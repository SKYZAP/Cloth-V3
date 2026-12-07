export interface WordDiffPart {
  text: string
  changed: boolean
}

/** Word-level diff highlight between a removed line and its paired added line using common prefix/suffix tokens. */
export function diffLineWords(before: string, after: string): { left: WordDiffPart[]; right: WordDiffPart[] } {
  const split = (s: string) => s.match(/\s+|\w+|[^\s\w]+/g) ?? []
  const a = split(before)
  const b = split(after)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length - 1
  let endB = b.length - 1
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--
    endB--
  }
  const build = (arr: string[], s: number, e: number): WordDiffPart[] => {
    const parts: WordDiffPart[] = []
    const pre = arr.slice(0, s).join('')
    const mid = arr.slice(s, e + 1).join('')
    const suf = arr.slice(e + 1).join('')
    if (pre) parts.push({ text: pre, changed: false })
    if (mid) parts.push({ text: mid, changed: true })
    if (suf) parts.push({ text: suf, changed: false })
    return parts
  }
  return { left: build(a, start, endA), right: build(b, start, endB) }
}
