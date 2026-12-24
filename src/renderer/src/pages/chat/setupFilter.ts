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

type Loadable = { tokens: number; later?: boolean }

export const loadedNow = <T extends Loadable>(tools: readonly T[]): T[] => tools.filter((t) => !t.later)

export const loadedTokens = (tools: readonly Loadable[]): number => loadedNow(tools).reduce((n, t) => n + t.tokens, 0)

export function loadedLabel(on: readonly Loadable[]): string {
  const later = on.length - loadedNow(on).length
  return later ? `${on.length - later} loaded, ${later} when needed` : `${on.length} loaded`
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
