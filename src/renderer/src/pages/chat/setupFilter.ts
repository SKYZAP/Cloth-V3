export type OnOff = 'all' | 'on' | 'off'

export function matches(q: string, ...texts: (string | null | undefined)[]): boolean {
  const needle = q.trim().toLowerCase()
  if (!needle) return true
  return texts.some((t) => !!t && t.toLowerCase().includes(needle))
}

export function filterOnOff<T>(items: readonly T[], q: string, chip: OnOff, isOn: (t: T) => boolean, texts: (t: T) => (string | null | undefined)[]): T[] {
  return items.filter((t) => (chip === 'all' || (chip === 'on') === isOn(t)) && matches(q, ...texts(t)))
}

export function onOffCounts<T>(items: readonly T[], isOn: (t: T) => boolean): Record<OnOff, number> {
  let on = 0
  for (const t of items) if (isOn(t)) on++
  return { all: items.length, on, off: items.length - on }
}

export function serverMatches(q: string, name: string, description: string, toolNames: readonly string[]): boolean {
  return matches(q, name, description) || (!!q.trim() && toolNames.some((n) => matches(q, n)))
}

export function nothingMatches(q: string): string {
  return q.trim() ? `Nothing matches “${q.trim()}”.` : 'Nothing to show.'
}

export function firstSentence(text: string): string {
  return text.split(/(?<=\.)\s/)[0] ?? ''
}
