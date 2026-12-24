import { SETTINGS_SECTIONS, type SettingsSection, type SettingsSectionId } from './settings-sections'

export type JumpGroup = 'Chats' | 'Messages' | 'Go to' | 'Do'

export interface JumpItem {
  id: string
  group: JumpGroup
  label: string
  place: string
  words?: string
  found?: boolean
  onlySearch?: boolean
}

export function settingsJumps(sections: readonly SettingsSection[] = SETTINGS_SECTIONS): (JumpItem & { section: SettingsSectionId })[] {
  return sections
    .filter((s) => s.id !== 'usage')
    .map((s) => ({ id: `settings:${s.id}`, group: 'Go to', label: s.name, place: 'Settings', words: s.words, onlySearch: true, section: s.id }))
}

const ORDER: readonly JumpGroup[] = ['Chats', 'Messages', 'Go to', 'Do']
const MOST: Record<JumpGroup, number> = { Chats: 6, Messages: 5, 'Go to': 8, Do: 6 }
const MOST_IDLE: Record<JumpGroup, number> = { Chats: 6, Messages: 0, 'Go to': 20, Do: 20 }

export function jumpScore(item: JumpItem, query: string): number {
  const q = query.trim().toLowerCase()
  const label = item.label.toLowerCase()
  if (item.found) return 1
  if (label === q) return 100
  if (label.startsWith(q)) return 80
  if (label.split(/[\s\-_/.:]+/).some((w) => w.startsWith(q))) return 60
  if (label.includes(q)) return 40
  const all = `${label} ${item.place} ${item.words ?? ''}`.toLowerCase()
  return q.split(/\s+/).every((t) => all.includes(t)) ? 20 : 0
}

export function jumpResults<T extends JumpItem>(items: readonly T[], query: string): { groups: { group: JumpGroup; items: T[] }[]; best: number } {
  const q = query.trim()
  const most = q ? MOST : MOST_IDLE
  const scores = new Map<T, number>()
  for (const item of items) {
    const score = q ? jumpScore(item, q) : item.onlySearch ? 0 : 1
    if (score > 0) scores.set(item, score)
  }
  const groups = ORDER.map((group) => {
    const own = [...scores.keys()].filter((i) => i.group === group)
    const sorted = q ? own.sort((a, b) => Number(!!b.found) - Number(!!a.found) || scores.get(b)! - scores.get(a)!) : own
    return { group, items: sorted.slice(0, most[group]) }
  }).filter((g) => g.items.length)
  const flat = groups.flatMap((g) => g.items)
  let best = 0
  flat.forEach((item, i) => {
    if (scores.get(item)! > scores.get(flat[best])!) best = i
  })
  return { groups, best }
}

export function dayOf(at: number, now = Date.now()): string {
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return new Date(at).toLocaleDateString(undefined, { weekday: 'long' })
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) })
}

export function quoted(snippet: string, max = 80): string | null {
  const at = snippet.indexOf('«')
  if (at < 0) return null
  const from = at > 24 ? snippet.lastIndexOf(' ', at - 16) + 1 : 0
  const text = snippet.slice(from).replace(/[«»]/g, '').replace(/\s+/g, ' ').replace(/^…|…$/g, '').trim()
  const cut = text.length > max ? `${text.slice(0, max).trimEnd()}…` : text
  return `“${from > 0 || snippet.startsWith('…') ? '…' : ''}${cut}”`
}
