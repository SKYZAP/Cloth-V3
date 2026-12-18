import type { Page } from './store'

export const PAGE_LOADERS = {
  chat: () => import('@/pages/Chat'),
  inbox: () => import('@/pages/Inbox'),
  dashboard: () => import('@/pages/Dashboard'),
  knowledge: () => import('@/pages/Knowledge'),
  memories: () => import('@/pages/Memories'),
  arena: () => import('@/pages/Evals'),
  evals: () => import('@/pages/Evals'),
  skills: () => import('@/pages/Skills'),
  agents: () => import('@/pages/Agents'),
  tools: () => import('@/pages/Tools'),
  workflows: () => import('@/pages/Workflows'),
  providers: () => import('@/pages/models/Library'),
  run: () => import('@/pages/models/LocalModels'),
  mcp: () => import('@/pages/Mcp'),
  boards: () => import('@/pages/Boards'),
  swatches: () => import('@/pages/Swatches'),
  design: () => import('@/pages/Design'),
  settings: () => import('@/pages/Settings')
} satisfies Record<Page, () => Promise<unknown>>

const preloaded = new Set<Page>()

export function preloadPage(page: Page): void {
  if (preloaded.has(page)) return
  preloaded.add(page)
  void PAGE_LOADERS[page]().catch(() => preloaded.delete(page))
}
