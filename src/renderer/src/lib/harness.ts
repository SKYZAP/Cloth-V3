import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import type { PanelTab } from '@shared/panel-stack'
import { recall, remember } from './prefs'

export type OutputDensity = 'compact' | 'normal' | 'verbose'

function ensureTab(tabs: readonly PanelTab[], tab: PanelTab): PanelTab[] {
  return tabs.includes(tab) ? [...tabs] : [...tabs, tab]
}

export interface SidebarToggleResolution {
  panelOpen: boolean
  overviewOpen: boolean
  tabs?: PanelTab[]
  activeTab?: PanelTab
  picker?: boolean
}

export function resolveSidebarToggle(
  panelOpen: boolean,
  panelTabs: readonly PanelTab[],
  overviewOpen: boolean
): SidebarToggleResolution {
  if (!panelOpen) {
    if (overviewOpen) {
      return {
        panelOpen: true,
        overviewOpen: false,
        tabs: ensureTab(panelTabs, 'overview'),
        activeTab: 'overview',
        picker: false
      }
    }
    return { panelOpen: true, overviewOpen: false }
  }
  return { panelOpen: false, overviewOpen: false }
}

export interface OverviewToggleResolution {
  panelOpen: boolean
  overviewOpen: boolean
  tabs?: PanelTab[]
  activeTab?: PanelTab
  picker?: boolean
}

export function resolveOverviewToggle(
  panelOpen: boolean,
  panelTabs: readonly PanelTab[],
  activeTab: PanelTab,
  picker: boolean,
  overviewOpen: boolean
): OverviewToggleResolution {
  if (panelOpen) {
    if (!picker && activeTab === 'overview') {
      const remaining = panelTabs.filter((t) => t !== 'overview')
      const nextTabs: PanelTab[] = remaining.length ? remaining : ['setup']
      return {
        panelOpen: true,
        overviewOpen: false,
        tabs: nextTabs,
        activeTab: nextTabs.includes('setup') ? 'setup' : nextTabs[0],
        picker: false
      }
    }
    return {
      panelOpen: true,
      overviewOpen: false,
      tabs: ensureTab(panelTabs, 'overview'),
      activeTab: 'overview',
      picker: false
    }
  }
  return {
    panelOpen: false,
    overviewOpen: !overviewOpen
  }
}

export interface OverviewUnpinResolution {
  panelOpen: boolean
  overviewOpen: boolean
  tabs: PanelTab[]
  activeTab: PanelTab
  picker: boolean
}

export function resolveOverviewUnpin(panelTabs: readonly PanelTab[]): OverviewUnpinResolution {
  const remaining = panelTabs.filter((t) => t !== 'overview')
  const tabs: PanelTab[] = remaining.length ? remaining : ['setup']
  return {
    panelOpen: false,
    overviewOpen: true,
    tabs,
    activeTab: tabs.includes('setup') ? 'setup' : tabs[0],
    picker: false
  }
}

export interface DiffCommentRequest {
  sessionId: string
  file: string
  line: number | null
  code: string
  text: string
  seq: number
}

const DENSITY_KEY = 'cloth.harness.density'
const LIBRARY_PAGE_KEY = 'cloth.harness.libraryPage'

export type LibrarySubPage = 'agents' | 'skills' | 'knowledge' | 'memories' | 'swatches' | 'design'

function readStr<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const v = recall(key) as T | null
  return v && allowed.includes(v) ? v : fallback
}

function writeRaw(key: string, val: string): void {
  remember(key, val)
}

export const DENSITIES: readonly OutputDensity[] = ['compact', 'normal', 'verbose']
const LIBRARY_PAGES: readonly LibrarySubPage[] = ['agents', 'skills', 'knowledge', 'memories', 'swatches', 'design']

interface HarnessState {
  density: OutputDensity
  setDensity(d: OutputDensity): void
  cycleDensity(): OutputDensity

  sideChatOpen: boolean
  setSideChatOpen(open: boolean): void
  toggleSideChat(): void

  lastLibraryPage: LibrarySubPage
  setLastLibraryPage(p: LibrarySubPage): void

  gitChanges: Record<string, number>
  setGitChanges(sessionId: string, count: number): void

  pendingDiffComment: DiffCommentRequest | null
  sendDiffComment(req: Omit<DiffCommentRequest, 'seq'>): void
  consumeDiffComment(seq: number): void

  overviewOpen: boolean
  setOverviewOpen(open: boolean): void
  toggleOverview(): void

  zenMode: boolean
  setZenMode(on: boolean): void

  inspectorToggleSeq: number
  inspectorTargetTab: PanelTab | null
  requestToggleInspector(tab?: PanelTab | null): void
}

let diffSeq = 0

export const useHarness = create<HarnessState>((set, get) => ({
  density: readStr(DENSITY_KEY, DENSITIES, 'normal'),
  setDensity: (density) => {
    writeRaw(DENSITY_KEY, density)
    set({ density })
  },
  cycleDensity: () => {
    const cur = get().density
    const next = DENSITIES[(DENSITIES.indexOf(cur) + 1) % DENSITIES.length]
    writeRaw(DENSITY_KEY, next)
    set({ density: next })
    return next
  },


  sideChatOpen: false,
  setSideChatOpen: (sideChatOpen) => set({ sideChatOpen }),
  toggleSideChat: () => set((s) => ({ sideChatOpen: !s.sideChatOpen })),

  lastLibraryPage: readStr(LIBRARY_PAGE_KEY, LIBRARY_PAGES, 'agents'),
  setLastLibraryPage: (lastLibraryPage) => {
    writeRaw(LIBRARY_PAGE_KEY, lastLibraryPage)
    set({ lastLibraryPage })
  },

  gitChanges: {},
  setGitChanges: (sessionId, count) =>
    set((s) => (s.gitChanges[sessionId] === count ? s : { gitChanges: { ...s.gitChanges, [sessionId]: count } })),

  pendingDiffComment: null,
  sendDiffComment: (req) => set({ pendingDiffComment: { ...req, seq: ++diffSeq } }),
  consumeDiffComment: (seq) =>
    set((s) => (s.pendingDiffComment?.seq === seq ? { pendingDiffComment: null } : s)),

  overviewOpen: false,
  setOverviewOpen: (overviewOpen) => set({ overviewOpen }),
  toggleOverview: () => set((s) => ({ overviewOpen: !s.overviewOpen })),

  zenMode: false,
  setZenMode: (zenMode) => set({ zenMode }),

  inspectorToggleSeq: 0,
  inspectorTargetTab: null,
  requestToggleInspector: (tab = null) =>
    set((s) => ({ inspectorToggleSeq: s.inspectorToggleSeq + 1, inspectorTargetTab: tab }))
}))

export function useDiffComment(sessionId: string, onReceive: (req: DiffCommentRequest) => void): void {
  const pendingDiffComment = useHarness((s) => s.pendingDiffComment)
  const consumeDiffComment = useHarness((s) => s.consumeDiffComment)
  const cbRef = useRef(onReceive)
  cbRef.current = onReceive
  useEffect(() => {
    if (!pendingDiffComment || pendingDiffComment.sessionId !== sessionId) return
    consumeDiffComment(pendingDiffComment.seq)
    cbRef.current(pendingDiffComment)
  }, [pendingDiffComment, sessionId, consumeDiffComment])
}
