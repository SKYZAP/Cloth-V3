import { create } from 'zustand'
import type { PanelTab } from '@shared/panel-stack'

export type OutputDensity = 'compact' | 'normal' | 'verbose'
export type BottomDrawerTab = 'terminal' | 'local-logs' | 'mcp'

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

/**
 * Resolve clicking the Right Sidebar toggle button while enforcing mutual exclusivity
 * between floating unpinned Overview and the Right Sidebar.
 * When floating Overview is open, clicking the sidebar button auto-pins Overview inside
 * the opening Right Sidebar and closes the floating popover.
 */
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

/**
 * Resolve clicking the top-bar Overview toggle button:
 * - When the Right Sidebar is already open, toggle Overview as a pinned tab inside it.
 * - When the Right Sidebar is closed, toggle the floating unpinned Overview popover.
 */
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

/**
 * Unpinning Overview pops it out to floating HUD and closes the Right Sidebar so both
 * are never visible simultaneously.
 */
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
const BOTTOM_OPEN_KEY = 'cloth.harness.bottomOpen'
const BOTTOM_HEIGHT_KEY = 'cloth.harness.bottomHeight'
const BOTTOM_TAB_KEY = 'cloth.harness.bottomTab'
const LIBRARY_PAGE_KEY = 'cloth.harness.libraryPage'

export type LibrarySubPage = 'agents' | 'knowledge' | 'memories' | 'swatches' | 'design'

function readStr<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null
    return v && allowed.includes(v) ? v : fallback
  } catch {
    return fallback
  }
}

function readNum(key: string, fallback: number, min: number, max: number): number {
  try {
    const n = Number(localStorage.getItem(key))
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback
  } catch {
    return fallback
  }
}

function readBool(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key)
    return v === null ? fallback : v === '1'
  } catch {
    return fallback
  }
}

function writeRaw(key: string, val: string): void {
  try {
    localStorage.setItem(key, val)
  } catch {
    /* storage unavailable */
  }
}

export const DENSITIES: readonly OutputDensity[] = ['compact', 'normal', 'verbose']
const BOTTOM_TABS: readonly BottomDrawerTab[] = ['terminal', 'local-logs', 'mcp']
const LIBRARY_PAGES: readonly LibrarySubPage[] = ['agents', 'knowledge', 'memories', 'swatches', 'design']

interface HarnessState {
  /** Controls how much tool call detail renders inline in the conversation stream (Ctrl+O). */
  density: OutputDensity
  setDensity(d: OutputDensity): void
  cycleDensity(): OutputDensity

  /** Collapsible bottom worktree drawer: Terminal, Local Models Log, MCP Calls (Ctrl+` / ⌘J). */
  bottomOpen: boolean
  bottomHeight: number
  bottomTab: BottomDrawerTab
  setBottomOpen(open: boolean): void
  toggleBottom(tab?: BottomDrawerTab): void
  setBottomHeight(h: number): void
  setBottomTab(tab: BottomDrawerTab): void

  /** Floating tangential Side Chat popover (⌘;). */
  sideChatOpen: boolean
  setSideChatOpen(open: boolean): void
  toggleSideChat(): void

  /** Last visited Library sub-page so clicking "Library" returns where you left off. */
  lastLibraryPage: LibrarySubPage
  setLastLibraryPage(p: LibrarySubPage): void

  /** Uncommitted git file count per sessionId, shared between thread list, review bar & header. */
  gitChanges: Record<string, number>
  setGitChanges(sessionId: string, count: number): void

  /** Pending inline diff review comment dispatched from DiffView -> active ChatView. */
  pendingDiffComment: DiffCommentRequest | null
  sendDiffComment(req: Omit<DiffCommentRequest, 'seq'>): void
  consumeDiffComment(seq: number): void

  /** Floating unpinned Overview HUD (mutually exclusive with Right Sidebar). */
  overviewOpen: boolean
  setOverviewOpen(open: boolean): void
  toggleOverview(): void

  /** Zen Focus mode (collapses left + right chrome for centered focus). */
  zenMode: boolean
  setZenMode(on: boolean): void

  /** Global toggle request for Right Inspector Drawer (⌘⇧D). */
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

  bottomOpen: readBool(BOTTOM_OPEN_KEY, false),
  bottomHeight: readNum(BOTTOM_HEIGHT_KEY, 220, 140, 520),
  bottomTab: readStr(BOTTOM_TAB_KEY, BOTTOM_TABS, 'terminal'),
  setBottomOpen: (bottomOpen) => {
    writeRaw(BOTTOM_OPEN_KEY, bottomOpen ? '1' : '0')
    set({ bottomOpen })
  },
  toggleBottom: (tab) => {
    const cur = get()
    if (tab && (!cur.bottomOpen || cur.bottomTab !== tab)) {
      writeRaw(BOTTOM_OPEN_KEY, '1')
      writeRaw(BOTTOM_TAB_KEY, tab)
      set({ bottomOpen: true, bottomTab: tab })
      return
    }
    const next = !cur.bottomOpen
    writeRaw(BOTTOM_OPEN_KEY, next ? '1' : '0')
    set({ bottomOpen: next })
  },
  setBottomHeight: (h) => {
    const clamped = Math.max(140, Math.min(520, Math.round(h)))
    writeRaw(BOTTOM_HEIGHT_KEY, String(clamped))
    set({ bottomHeight: clamped })
  },
  setBottomTab: (bottomTab) => {
    writeRaw(BOTTOM_TAB_KEY, bottomTab)
    set({ bottomTab })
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
