import { useRef, useState } from 'react'
import { warned } from '@shared/failures'
import { useSyncEffect } from './hooks'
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

const loaded = new Set<Page>(['chat'])
const pending = new Map<Page, Promise<void>>()

export function isPageLoaded(page: Page): boolean {
  return loaded.has(page)
}

export function ensurePageLoaded(page: Page): Promise<void> {
  if (loaded.has(page)) return Promise.resolve()
  const existing = pending.get(page)
  if (existing) return existing
  const promise = PAGE_LOADERS[page]()
    .then(() => {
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

export function useResolvedPage(page: Page): Page {
  const [shown, setShown] = useState<Page>(page)
  const seq = useRef(0)

  useSyncEffect(() => {
    const id = ++seq.current
    if (page === 'chat' || isPageLoaded(page)) {
      setShown(page)
      return
    }
    void ensurePageLoaded(page).then(
      () => {
        if (seq.current === id) setShown(page)
      },
      () => {
        if (seq.current === id) setShown(page)
      }
    )
  }, [page])

  return shown
}
