/**
 * Ticket keys for boards: a project's key prefixes its tickets (MB-1, MB-2…). Shared so the renderer can
 * suggest and check a key as it's typed, with the same rules the main process enforces.
 */

/** Ticket key prefixes to try for a new project: initials or the name's start, upper case, at most 5 characters. */
export function projectIdentifiers(name: string): string[] {
  const words = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)
  const initials = words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 5) : ''
  const start = (words.join('') || 'PROJ').slice(0, 5)
  const base = initials.length >= 2 ? initials : start
  return [base, ...[2, 3, 4, 5].map((n) => `${base.slice(0, 4)}${n}`)]
}

/** What a key may be, as told to the person. */
export const BOARD_KEY_RULE = '2 to 6 letters or digits, starting with a letter'

/** Upper case, letters and digits only, at most 6: what a typed key becomes. */
export function normaliseBoardKey(key: string): string {
  return key.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
}

/** Why `key` can't be used (null when it can); `taken` are the other projects' keys. */
export function boardKeyError(key: string, taken: string[]): string | null {
  if (!/^[A-Z][A-Z0-9]{1,5}$/.test(key)) return `A key is ${BOARD_KEY_RULE}`
  if (taken.some((k) => k.toUpperCase() === key)) return `Another project already uses ${key}`
  return null
}

/** The first suggested key for `name` that no other project uses. */
export function suggestBoardKey(name: string, taken: string[]): string {
  const used = new Set(taken.map((k) => k.toUpperCase()))
  const ids = projectIdentifiers(name).map(normaliseBoardKey).filter((k) => /^[A-Z]/.test(k) && k.length >= 2)
  const fallback = ['PROJ', 'PROJ2', 'PROJ3', 'PROJ4', 'PROJ5']
  return [...ids, ...fallback].find((k) => !used.has(k)) ?? `P${Date.now().toString(36).toUpperCase().slice(-5)}`
}

/** A ticket key with the project's key swapped: MB-12 → WEB-12. */
export function rekeyTicket(ticketKey: string, key: string): string {
  const n = ticketKey.slice(ticketKey.lastIndexOf('-') + 1)
  return `${key}-${n}`
}
