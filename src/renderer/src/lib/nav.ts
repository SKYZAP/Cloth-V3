import { Books, ChartLineUp, ChatCircleDots, Kanban, Cpu, FlowArrow, GearSix, Play, PlugsConnected, Robot, Sparkle, Swatches, Wrench, type Icon } from '@phosphor-icons/react'
import type { Page } from './store'

export const NAV: { page: Page; label: string; icon: Icon }[] = [
  { page: 'dashboard', label: 'Dashboard', icon: ChartLineUp },
  { page: 'chat', label: 'Chat', icon: ChatCircleDots },
  { page: 'boards', label: 'Boards', icon: Kanban },
  { page: 'swatches', label: 'Swatches', icon: Swatches },
  { page: 'knowledge', label: 'Knowledge', icon: Books },
  { page: 'skills', label: 'Skills', icon: Sparkle },
  { page: 'agents', label: 'Agents', icon: Robot },
  { page: 'tools', label: 'Tools', icon: Wrench },
  { page: 'workflows', label: 'Automations', icon: FlowArrow },
  { page: 'providers', label: 'Models', icon: Cpu },
  { page: 'run', label: 'Run', icon: Play },
  { page: 'mcp', label: 'MCP', icon: PlugsConnected },
  { page: 'settings', label: 'Settings', icon: GearSix }
]

const entry = (page: Page) => NAV.find((n) => n.page === page)!

/**
 * The pages as the desktop sidebar names them, in its order: local models live under Models and Tools under
 * Extensions, so the phone shows the same places. `matches` are the routes each one stands for.
 */
export const PAGE_NAV: { page: Page; label: string; icon: Icon; matches: Page[] }[] = [
  { ...entry('chat'), matches: ['chat'] },
  { ...entry('boards'), matches: ['boards'] },
  { ...entry('workflows'), matches: ['workflows'] },
  { ...entry('agents'), matches: ['agents'] },
  { ...entry('knowledge'), matches: ['knowledge', 'memories'] },
  { ...entry('skills'), matches: ['skills'] },
  { ...entry('swatches'), matches: ['swatches', 'design'] },
  { ...entry('providers'), matches: ['providers', 'run', 'arena', 'evals'] },
  { ...entry('mcp'), label: 'Extensions', matches: ['mcp', 'tools'] },
  { ...entry('dashboard'), matches: ['dashboard'] },
  { ...entry('settings'), matches: ['settings'] }
]
