import { Books, ChartLineUp, ChatCircleDots, Cpu, GearSix, Kanban, Lightning, PlugsConnected, type Icon } from '@phosphor-icons/react'
import type { Page } from './store'

export interface NavEntry {
  page: Page
  label: string
  icon: Icon
  matches: readonly Page[]
}

export const LIBRARY_PAGES: readonly Page[] = ['agents', 'skills', 'knowledge', 'memories', 'swatches', 'design']
export const MODEL_PAGES: readonly Page[] = ['run', 'providers', 'arena', 'evals']
export const EXTENSION_PAGES: readonly Page[] = ['mcp', 'tools']
export const SETTINGS_PAGES: readonly Page[] = ['settings', 'dashboard']

export const WORK_NAV: readonly NavEntry[] = [
  { page: 'boards', label: 'Boards', icon: Kanban, matches: ['boards'] },
  { page: 'workflows', label: 'Automations', icon: Lightning, matches: ['workflows'] }
]

export const SYSTEM_NAV: readonly NavEntry[] = [
  { page: 'run', label: 'Models', icon: Cpu, matches: MODEL_PAGES },
  { page: 'agents', label: 'Library', icon: Books, matches: LIBRARY_PAGES },
  { page: 'mcp', label: 'Extensions', icon: PlugsConnected, matches: EXTENSION_PAGES },
  { page: 'settings', label: 'Settings', icon: GearSix, matches: SETTINGS_PAGES }
]

export const PAGE_NAV: readonly NavEntry[] = [{ page: 'chat', label: 'Chat', icon: ChatCircleDots, matches: ['chat'] }, ...WORK_NAV, ...SYSTEM_NAV]

export interface PagePlace {
  page: Page
  label: string
  place: string
  words: string
  icon: Icon
}

const icon = (page: Page): Icon => (page === 'dashboard' ? ChartLineUp : PAGE_NAV.find((n) => n.matches.includes(page))!.icon)

const place = (page: Page, label: string, where: string, words = ''): PagePlace => ({ page, label, place: where, words, icon: icon(page) })

export const PAGE_PLACES: readonly PagePlace[] = [
  place('boards', 'Boards', 'Boards', 'tickets kanban jira plane pull requests'),
  place('workflows', 'Automations', 'Automations', 'schedule regular runs cron workflows'),
  place('providers', 'All models', 'Models', 'cloud accounts providers api keys library'),
  place('run', 'On this computer', 'Models', 'local models lemonade bonsai run download'),
  place('arena', 'Test models', 'Models', 'arena evals compare score'),
  place('agents', 'Agents', 'Library', 'squads teams roles'),
  place('skills', 'Skills', 'Library', 'instructions commands registry'),
  place('knowledge', 'Knowledge', 'Library', 'collections documents pdf sources rag'),
  place('memories', 'Memories', 'Library', 'remember facts'),
  place('swatches', 'Swatches', 'Library', 'pages mockups published share'),
  place('design', 'Design', 'Library', 'design systems colours fonts tokens themes'),
  place('mcp', 'Connections', 'Extensions', 'mcp servers outside apps activity'),
  place('tools', 'Tools', 'Extensions', 'packs http script command'),
  place('settings', 'Settings', 'Settings', 'preferences theme light dark text size privacy spending phone web search mcp server languages coding rules dependencies data backup updates about setup'),
  place('dashboard', 'Usage', 'Settings', 'dashboard cost spend tokens stats')
]

export function placeOf(page: Page): string {
  const p = PAGE_PLACES.find((x) => x.page === page)
  if (!p) return 'Chats'
  return p.label === p.place ? p.label : `${p.place} › ${p.label}`
}
