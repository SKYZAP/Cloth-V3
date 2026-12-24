import { useRef, useState, type ComponentType } from 'react'
import { warned } from '@shared/failures'
import { useSyncEffect } from './hooks'
import type { Page } from './store'

export type PageComponent = ComponentType<{ view?: 'arena' | 'suite' }>

export const PAGE_LOADERS = {
  chat: () => import('@/pages/Chat'),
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

export const PAGE_EXPORT: Record<Page, string> = {
  chat: 'ChatPage',
  dashboard: 'DashboardPage',
  knowledge: 'KnowledgePage',
  memories: 'MemoriesPage',
  arena: 'EvalsPage',
  evals: 'EvalsPage',
  skills: 'SkillsPage',
  agents: 'AgentsPage',
  tools: 'ToolsPage',
  workflows: 'WorkflowsPage',
  providers: 'LibraryPage',
  run: 'LocalPage',
  mcp: 'McpPage',
  boards: 'BoardsPage',
  swatches: 'SwatchesPage',
  design: 'DesignPage',
  settings: 'SettingsPage'
}

export function isPage(id: string | null): id is Page {
  return !!id && Object.hasOwn(PAGE_LOADERS, id)
}

const loaded = new Set<Page>(['chat'])
const pending = new Map<Page, Promise<void>>()
const components = new Map<Page, PageComponent>()

export function isPageLoaded(page: Page): boolean {
  return loaded.has(page)
}

export function getLoadedPage(page: Page): PageComponent | null {
  return components.get(page) ?? null
}

export function ensurePageLoaded(page: Page): Promise<void> {
  if (loaded.has(page)) return Promise.resolve()
  const existing = pending.get(page)
  if (existing) return existing
  const promise = PAGE_LOADERS[page]()
    .then((mod) => {
      const record = mod as Record<string, unknown> | null | undefined
      const comp = record?.[PAGE_EXPORT[page]]
      if (typeof comp === 'function') {
        components.set(page, comp as PageComponent)
        if (page === 'arena' && !components.has('evals')) components.set('evals', comp as PageComponent)
        if (page === 'evals' && !components.has('arena')) components.set('arena', comp as PageComponent)
      }
      loaded.add(page)
      pending.delete(page)
    })
    .catch((err) => {
      pending.delete(page)
      throw err
    })
  pending.set(page, promise)
  return promise
}

export function preloadPage(page: Page): void {
  void ensurePageLoaded(page).catch(warned('preloading page'))
}

export function preloadPages(pages: readonly Page[]): void {
  for (const page of pages) preloadPage(page)
}

export interface ResolvedPage {
  page: Page
  Component: PageComponent | null
  error: Error | null
}

export function useResolvedPage(page: Page): ResolvedPage {
  const [state, setState] = useState<ResolvedPage>(() => ({
    page,
    Component: page === 'chat' ? null : getLoadedPage(page),
    error: null
  }))
  const seq = useRef(0)
  const immediate = page === 'chat' ? null : getLoadedPage(page)

  useSyncEffect(() => {
    const id = ++seq.current
    if (page === 'chat') {
      setState({ page: 'chat', Component: null, error: null })
      return
    }
    const ready = getLoadedPage(page)
    if (ready) {
      setState({ page, Component: ready, error: null })
      return
    }
    void ensurePageLoaded(page).then(
      () => {
        if (seq.current === id) setState({ page, Component: getLoadedPage(page), error: null })
      },
      (err: unknown) => {
        if (seq.current === id) setState({ page, Component: null, error: err instanceof Error ? err : new Error(String(err)) })
      }
    )
  }, [page])

  if (page === 'chat') return { page: 'chat', Component: null, error: null }
  if (immediate) return { page, Component: immediate, error: null }
  return state
}
