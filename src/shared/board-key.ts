export function projectIdentifiers(name: string): string[] {
  const words = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)
  const initials = words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 5) : ''
  const start = (words.join('') || 'PROJ').slice(0, 5)
  const base = initials.length >= 2 ? initials : start
  return [base, ...[2, 3, 4, 5].map((n) => `${base.slice(0, 4)}${n}`)]
}

export const BOARD_KEY_RULE = '2 to 6 letters or digits, starting with a letter'

export function normaliseBoardKey(key: string): string {
  return key.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
}

export function boardKeyError(key: string, taken: string[]): string | null {
  if (!/^[A-Z][A-Z0-9]{1,5}$/.test(key)) return `A key is ${BOARD_KEY_RULE}`
  if (taken.some((k) => k.toUpperCase() === key)) return `Another project already uses ${key}`
  return null
}

export function suggestBoardKey(name: string, taken: string[]): string {
  const used = new Set(taken.map((k) => k.toUpperCase()))
  const ids = projectIdentifiers(name).map(normaliseBoardKey).filter((k) => /^[A-Z]/.test(k) && k.length >= 2)
  const fallback = ['PROJ', 'PROJ2', 'PROJ3', 'PROJ4', 'PROJ5']
  return [...ids, ...fallback].find((k) => !used.has(k)) ?? `P${Date.now().toString(36).toUpperCase().slice(-5)}`
}

export function rekeyTicket(ticketKey: string, key: string): string {
  const n = ticketKey.slice(ticketKey.lastIndexOf('-') + 1)
  return `${key}-${n}`
}
