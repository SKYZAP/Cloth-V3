import { lazy, memo, startTransition, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import clsx from 'clsx'
import {
  ArrowsInSimple,
  ArrowsOutSimple,
  ChatCircleDots,
  CheckCircle,
  FileText,
  FolderSimple,
  GitBranch,
  ListBullets,
  ListChecks,
  MagnifyingGlass,
  Plus,
  Robot,
  SidebarSimple,
  SlidersHorizontal,
  Swatches,
  TerminalWindow,
  WarningCircle,
  X
} from '@phosphor-icons/react'
import type { ChatSession, UiMessage, WorkspaceFile } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { lruSet } from '@/lib/cache'
import { resolveSidebarToggle, useHarness } from '@/lib/harness'
import { chatAgents } from '@/lib/workbar'
import { shownTabs, type PanelStack, type PanelTab } from '@shared/panel-stack'
import { isMobile } from '@/lib/platform'
import { openAgentRun, openPlan, openSwatchesTab, openWorkspaceFile, useSetupNav } from './setupNav'

const PANEL_LOADERS = {
  overview: () => import('./ThreadOverview'),
  terminal: () => import('./Terminals'),
  files: () => import('./Files'),
  git: () => import('./GitPanel'),
  setup: () => import('./Setup'),
  agents: () => import('./AgentsPanel'),
  spec: () => import('./SpecTab'),
  swatches: () => import('./SwatchesPanel')
} satisfies Record<PanelTab, () => Promise<unknown>>

const preloadedTabs = new Set<PanelTab>()
export function preloadPanelTab(tab: PanelTab): void {
  if (preloadedTabs.has(tab)) return
  preloadedTabs.add(tab)
  void PANEL_LOADERS[tab]().catch(() => preloadedTabs.delete(tab))
}

const ThreadOverview = lazy(() => PANEL_LOADERS.overview().then((m) => ({ default: m.ThreadOverview })))
const Terminals = lazy(() => PANEL_LOADERS.terminal().then((m) => ({ default: m.Terminals })))
const Files = lazy(() => PANEL_LOADERS.files().then((m) => ({ default: m.Files })))
const GitPanel = lazy(() => PANEL_LOADERS.git().then((m) => ({ default: m.GitPanel })))
const SetupPanel = lazy(() => PANEL_LOADERS.setup().then((m) => ({ default: m.SetupPanel })))
const AgentsPanel = lazy(() => PANEL_LOADERS.agents().then((m) => ({ default: m.AgentsPanel })))
const SpecTab = lazy(() => PANEL_LOADERS.spec().then((m) => ({ default: m.SpecTab })))
const SwatchesPanel = lazy(() => PANEL_LOADERS.swatches().then((m) => ({ default: m.SwatchesPanel })))

const gitInfoCache = new Map<string, { changes: number; branch: string | null; repo: boolean }>()

export type { PanelTab } from '@shared/panel-stack'
const KEY = 'cloth.chat.panel'

export interface PanelState extends PanelStack {
  open: boolean
  width: number
  /** Tabs currently open in the right sidebar strip (defaults to ['setup']). */
  tabs: PanelTab[]
  /** Whether the '+' launcher view is open inside the sidebar body. */
  picker?: boolean
}

const VALID_TABS = new Set<PanelTab>(['overview', 'git', 'swatches', 'spec', 'files', 'agents', 'setup', 'terminal'])

function normalizeTabs(raw: unknown): PanelTab[] {
  if (!Array.isArray(raw)) return ['setup']
  const clean = [...new Set(raw.filter((t): t is PanelTab => typeof t === 'string' && VALID_TABS.has(t as PanelTab)))]
  return clean.length ? clean : ['setup']
}

function normalizeDesktopPanel(raw: Partial<PanelState>): PanelState {
  if (isMobile) {
    const tabs = normalizeTabs(raw.tabs)
    const active = raw.stack?.[0] && VALID_TABS.has(raw.stack[0]) ? raw.stack[0] : tabs[0]
    return {
      open: false,
      width: raw.width ?? 480,
      tabs: tabs.includes(active) ? tabs : [...tabs, active],
      stack: [active],
      sizes: [1],
      focus: 0,
      picker: false
    }
  }
  const tabs = normalizeTabs(raw.tabs)
  const rawActive = raw.stack?.[0]
  const active = rawActive && tabs.includes(rawActive) ? rawActive : tabs[0]
  return {
    open: !!raw.open,
    width: raw.width ?? 480,
    tabs,
    stack: [active],
    sizes: [1],
    focus: 0,
    picker: !!raw.picker
  }
}

/** Whether the on-demand Right Inspector Drawer is open, which tab is active, and its tabs/width. */
export function usePanelState(): [PanelState, (p: Partial<PanelState>) => void] {
  const [state, setState] = useState<PanelState>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PanelState>
      return normalizeDesktopPanel(raw)
    } catch {
      return { open: false, width: 480, tabs: ['setup'], stack: ['setup'], sizes: [1], focus: 0, picker: false }
    }
  })

  const write = (fn: (cur: PanelState) => PanelState) =>
    setState((cur) => {
      const next = fn(cur)
      try {
        localStorage.setItem(KEY, JSON.stringify(next))
      } catch {
        /* storage unavailable */
      }
      return next
    })

  const set = (p: Partial<PanelState>) => {
    const h = useHarness.getState()
    const autoPinFromFloating = !isMobile && p.open === true && h.overviewOpen && !p.stack?.[0] && !p.tabs
    if (!isMobile && p.open === true && h.overviewOpen) {
      h.setOverviewOpen(false)
    }
    write((cur) => {
      const nextStackTab = p.stack?.[0] && VALID_TABS.has(p.stack[0]) ? p.stack[0] : autoPinFromFloating ? 'overview' : null
      let nextTabs = p.tabs ? normalizeTabs(p.tabs) : cur.tabs
      if (nextStackTab && !p.tabs && !nextTabs.includes(nextStackTab)) {
        nextTabs = [...nextTabs, nextStackTab]
      }
      const nextActive = nextStackTab ?? (nextTabs.includes(cur.stack[0]) ? cur.stack[0] : nextTabs[0])
      return {
        ...cur,
        ...p,
        tabs: nextTabs,
        stack: [nextActive],
        sizes: [1],
        focus: 0,
        picker: p.picker ?? (nextStackTab ? false : cur.picker)
      }
    })
  }

  // Deep links from composer / messages / file links / swatches / plans open the drawer directly on that tab.
  const navSeq = useSetupNav((s) => s.seq)
  const handledSeq = useRef(navSeq)
  useEffect(() => {
    if (navSeq === handledSeq.current) return
    handledSeq.current = navSeq
    const tab = useSetupNav.getState().tab
    const h = useHarness.getState()
    const wasFloatingOverview = !isMobile && h.overviewOpen
    if (wasFloatingOverview) h.setOverviewOpen(false)
    write((cur) => {
      const baseTabs: PanelTab[] = cur.tabs.includes(tab) ? cur.tabs : [...cur.tabs, tab]
      const tabs: PanelTab[] = wasFloatingOverview && !baseTabs.includes('overview') ? [...baseTabs, 'overview'] : baseTabs
      return {
        ...cur,
        tabs,
        stack: [tab],
        sizes: [1],
        focus: 0,
        open: true,
        picker: false
      }
    })
  }, [navSeq])

  // Global ⌘⇧D shortcut from App.tsx toggles the Right Inspector Drawer cleanly (auto-pinning floating Overview if open).
  const toggleSeq = useHarness((s) => s.inspectorToggleSeq)
  const handledToggle = useRef(toggleSeq)
  useEffect(() => {
    if (toggleSeq === handledToggle.current) return
    handledToggle.current = toggleSeq
    const h = useHarness.getState()
    const targetTab = h.inspectorTargetTab
    write((cur) => {
      if (!targetTab) {
        const res = resolveSidebarToggle(cur.open, cur.tabs, h.overviewOpen)
        if (res.overviewOpen !== h.overviewOpen) h.setOverviewOpen(res.overviewOpen)
        const nextTabs = res.tabs ?? cur.tabs
        const nextActive = res.activeTab ?? cur.stack[0]
        return {
          ...cur,
          open: res.panelOpen,
          tabs: nextTabs,
          stack: [nextActive],
          picker: res.picker ?? cur.picker
        }
      }
      if (h.overviewOpen) h.setOverviewOpen(false)
      const active = cur.stack[0]
      if (cur.open && !cur.picker && active === targetTab) return { ...cur, open: false }
      return {
        ...cur,
        tabs: cur.tabs.includes(targetTab) ? cur.tabs : [...cur.tabs, targetTab],
        stack: [targetTab],
        sizes: [1],
        focus: 0,
        open: true,
        picker: false
      }
    })
  }, [toggleSeq])

  return [state, set]
}

/** Tracks uncommitted git change count + branch for the active session and syncs to the sidebar & ReviewStrip. */
export function useSessionGitInfo(session: ChatSession): { changes: number; branch: string | null; repo: boolean; refresh: () => void } {
  const cached = gitInfoCache.get(session.id)
  const [info, setInfo] = useState<{ changes: number; branch: string | null; repo: boolean }>(() => cached ?? { changes: 0, branch: session.worktree?.branch ?? null, repo: !!session.worktree })
  const hasFolder = !!session.workspace || !!session.container
  const loadGit = useRef<() => void>(() => undefined)

  useEffect(() => {
    const initial = hasFolder ? (gitInfoCache.get(session.id) ?? { changes: 0, branch: session.worktree?.branch ?? null, repo: !!session.worktree }) : { changes: 0, branch: null, repo: false }
    setInfo(initial)
    if (!hasFolder) {
      useHarness.getState().setGitChanges(session.id, 0)
      return
    }
    let live = true
    loadGit.current = () => {
      if (document.hidden) return
      void api.panel.gitStatus(session.id).then(
        (s) => {
          const next = { changes: s?.repo ? s.files.length : 0, branch: s?.repo ? (s.branch ?? session.worktree?.branch ?? null) : (session.worktree?.branch ?? null), repo: !!s?.repo || !!session.worktree }
          lruSet(gitInfoCache, session.id, next, 30)
          useHarness.getState().setGitChanges(session.id, next.changes)
          if (live) setInfo(next)
        },
        () => {
          if (live) setInfo({ changes: 0, branch: session.worktree?.branch ?? null, repo: !!session.worktree })
        }
      )
    }
    loadGit.current()
    const onFocus = () => loadGit.current()
    window.addEventListener('focus', onFocus)
    const t = setInterval(() => loadGit.current(), 30_000)
    return () => {
      live = false
      window.removeEventListener('focus', onFocus)
      clearInterval(t)
      loadGit.current = () => undefined
    }
  }, [session.id, session.workspace, session.container, session.worktree, hasFolder])

  useEvent('chat', (e) => {
    if (e.sessionId === session.id && (e.type === 'end' || e.type === 'setup')) loadGit.current()
  })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  useEvent('panel', (e) => {
    if (e.sessionId !== session.id || e.type !== 'files-changed') return
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => loadGit.current(), 450)
  })

  return { ...info, refresh: () => loadGit.current() }
}

const TAB_META: Record<PanelTab, { id: PanelTab; label: string; icon: typeof TerminalWindow }> = {
  overview: { id: 'overview', label: 'Overview', icon: ListBullets },
  setup: { id: 'setup', label: 'Setup', icon: SlidersHorizontal },
  git: { id: 'git', label: 'Changes', icon: GitBranch },
  files: { id: 'files', label: 'Files', icon: FolderSimple },
  terminal: { id: 'terminal', label: 'Terminal', icon: TerminalWindow },
  swatches: { id: 'swatches', label: 'Preview', icon: Swatches },
  spec: { id: 'spec', label: 'Plan', icon: ListChecks },
  agents: { id: 'agents', label: 'Agents', icon: Robot }
}

const LAUNCHER_VIEWS: { id: PanelTab | 'side-chat'; label: string; keywords: string; icon: typeof TerminalWindow }[] = [
  { id: 'overview', label: 'Overview', keywords: 'overview summary subagents artifacts tasks review', icon: ListBullets },
  { id: 'git', label: 'Changes', keywords: 'review diff git changes', icon: GitBranch },
  { id: 'files', label: 'Open File', keywords: 'files browse tree code', icon: FolderSimple },
  { id: 'terminal', label: 'Terminal', keywords: 'zsh shell bash command', icon: TerminalWindow },
  { id: 'swatches', label: 'Preview', keywords: 'swatches render browser ui', icon: Swatches },
  { id: 'spec', label: 'Plan', keywords: 'spec docs roadmap tasks', icon: ListChecks },
  { id: 'agents', label: 'Agents', keywords: 'subagents runs background tasks', icon: Robot },
  { id: 'side-chat', label: 'Side Question', keywords: 'side chat quick ask', icon: ChatCircleDots },
  { id: 'setup', label: 'Setup', keywords: 'tools mcp skills knowledge instructions', icon: SlidersHorizontal }
]

/** In-panel Antigravity-style '+' launcher: quick views, workspace file search, and thread artifacts/runs. */
function PanelLauncher({
  session,
  messages,
  gitChanges,
  runningAgents,
  onPickTab,
  onClosePicker
}: {
  session: ChatSession
  messages: UiMessage[]
  gitChanges: number
  runningAgents: number
  onPickTab(tab: PanelTab): void
  onClosePicker(): void
}) {
  const [query, setQuery] = useState('')
  const [files, setFiles] = useState<string[]>([])
  const [showAllArtifacts, setShowAllArtifacts] = useState(false)
  const [showAllTasks, setShowAllTasks] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [])

  useEffect(() => {
    const q = query.trim()
    if (!q || !session.workspace) {
      setFiles([])
      return
    }
    let cancelled = false
    void api.panel
      .searchFiles(session.id, q, false)
      .then((res) => !cancelled && setFiles(res.slice(0, 6)))
      .catch(() => !cancelled && setFiles([]))
    return () => {
      cancelled = true
    }
  }, [query, session.id, session.workspace])

  const q = query.trim().toLowerCase()
  const filteredViews = useMemo(
    () => LAUNCHER_VIEWS.filter((v) => !q || v.label.toLowerCase().includes(q) || v.keywords.includes(q)),
    [q]
  )

  const artifacts = useMemo(() => {
    const out: { id: string; title: string; kind: 'swatch' | 'plan'; swatchId?: string; doc?: string }[] = []
    for (const m of messages) {
      if (m.role !== 'assistant') continue
      for (const b of m.blocks) {
        if (b.type !== 'tool') continue
        if (b.trace.swatch) out.push({ id: b.trace.id, title: b.trace.swatch.title || 'Preview swatch', kind: 'swatch', swatchId: b.trace.swatch.id })
        if (b.trace.plan) out.push({ id: `${b.trace.id}-plan`, title: b.trace.plan.title || 'Plan', kind: 'plan', doc: b.trace.plan.file })
      }
    }
    return out.reverse().filter((a) => !q || a.title.toLowerCase().includes(q))
  }, [messages, q])

  const runs = useMemo(
    () => chatAgents(messages).runs.filter((r) => !q || r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)),
    [messages, q]
  )

  const tasks = useMemo(() => {
    const out: { id: string; label: string; status: 'ok' | 'running' | 'error'; hasRun: boolean }[] = []
    for (const m of messages) {
      if (m.role !== 'assistant') continue
      for (const b of m.blocks) {
        if (b.type !== 'tool' || b.trace.name === 'todo_write') continue
        const label = b.trace.subagent?.description || b.trace.name
        if (!q || label.toLowerCase().includes(q)) {
          out.push({ id: b.trace.id, label, status: b.trace.status, hasRun: !!b.trace.subagent })
        }
      }
    }
    return out.reverse()
  }, [messages, q])

  const triggerView = (id: PanelTab | 'side-chat') => {
    if (id === 'side-chat') {
      useHarness.getState().setSideChatOpen(true)
      onClosePicker()
      return
    }
    onPickTab(id)
  }

  const shownArtifacts = showAllArtifacts ? artifacts : artifacts.slice(0, 4)
  const shownTasks = showAllTasks ? tasks : tasks.slice(0, 4)

  return (
    <div className="flex h-full flex-col overflow-y-auto px-4 py-4">
      <div className="flex h-10 shrink-0 items-center gap-2.5 rounded-full border border-line-strong bg-bg px-3.5 transition-colors focus-within:border-crimson-line">
        <MagnifyingGlass size={15} className="shrink-0 text-dim" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              onClosePicker()
            } else if (e.key === 'Enter') {
              e.preventDefault()
              if (filteredViews[0]) triggerView(filteredViews[0].id)
              else if (files[0]) openWorkspaceFile(files[0])
            }
          }}
          placeholder="Search views or files..."
          aria-label="Search views or files"
          className="min-w-0 flex-1 bg-transparent text-ui text-fg outline-none placeholder:text-dim"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="flex h-5 w-5 items-center justify-center rounded-full text-dim hover:bg-white/[0.08] hover:text-fg"
          >
            <X size={12} />
          </button>
        )}
      </div>

      {/* Quick-open views */}
      <div className="mt-3 space-y-0.5">
        {filteredViews.map((v) => {
          const Icon = v.icon
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => triggerView(v.id)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-ui text-muted transition-colors hover:bg-white/[0.05] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              <Icon size={15} className="shrink-0 text-dim" />
              <span className="min-w-0 flex-1 truncate">{v.label}</span>
              {v.id === 'git' && gitChanges > 0 && (
                <span className="rounded bg-bg/90 px-1.5 py-px font-mono text-micro tabular-nums text-ok">±{gitChanges}</span>
              )}
              {v.id === 'agents' && runningAgents > 0 && (
                <span className="rounded bg-bg/90 px-1.5 py-px font-mono text-micro tabular-nums text-info">{runningAgents} running</span>
              )}
            </button>
          )
        })}
      </div>

      {/* Matching workspace files */}
      {files.length > 0 && (
        <div className="mt-5">
          <div className="mb-1.5 flex items-center gap-2 px-2 text-caption font-medium text-dim">
            <span>Files</span>
            <span className="rounded bg-white/[0.06] px-1.5 py-px font-mono text-micro tabular-nums">{files.length}</span>
          </div>
          <div className="space-y-0.5">
            {files.map((path) => (
              <button
                key={path}
                type="button"
                onClick={() => openWorkspaceFile(path)}
                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-ui text-muted transition-colors hover:bg-white/[0.05] hover:text-fg"
              >
                <FileText size={14} className="shrink-0 text-dim" />
                <span className="min-w-0 flex-1 truncate font-mono text-caption">{path}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Artifacts (Swatches & Plans) */}
      {artifacts.length > 0 && (
        <div className="mt-5">
          <div className="mb-1.5 flex items-center gap-2 px-2 text-caption font-medium text-dim">
            <span>Artifacts</span>
            <span className="rounded bg-white/[0.06] px-1.5 py-px font-mono text-micro tabular-nums">{artifacts.length}</span>
          </div>
          <div className="space-y-0.5">
            {shownArtifacts.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => {
                  if (a.kind === 'swatch') openSwatchesTab()
                  else if (a.doc) openPlan(a.doc)
                  else onPickTab('spec')
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-ui text-muted transition-colors hover:bg-white/[0.05] hover:text-fg"
              >
                {a.kind === 'swatch' ? <Swatches size={14} className="shrink-0 text-dim" /> : <FileText size={14} className="shrink-0 text-dim" />}
                <span className="min-w-0 flex-1 truncate">{a.title}</span>
              </button>
            ))}
            {artifacts.length > 4 && (
              <button type="button" onClick={() => setShowAllArtifacts((s) => !s)} className="px-2 py-1 text-caption text-dim hover:text-fg">
                {showAllArtifacts ? 'Show less' : 'See all'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Subagents */}
      {runs.length > 0 && (
        <div className="mt-5">
          <div className="mb-1.5 flex items-center gap-2 px-2 text-caption font-medium text-dim">
            <span>Subagents</span>
            <span className="rounded bg-white/[0.06] px-1.5 py-px font-mono text-micro tabular-nums">{runs.length}</span>
          </div>
          <div className="space-y-0.5">
            {runs.slice(0, 4).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => openAgentRun(r.cardId)}
                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-ui text-muted transition-colors hover:bg-white/[0.05] hover:text-fg"
              >
                {r.status === 'failed' ? (
                  <WarningCircle size={14} className="shrink-0 text-danger-hi" />
                ) : r.status === 'running' ? (
                  <span className="mx-[3px] h-2 w-2 shrink-0 animate-pulse rounded-full bg-info" />
                ) : (
                  <CheckCircle size={14} className="shrink-0 text-dim" />
                )}
                <span className="min-w-0 flex-1 truncate">{r.description || r.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Recent tasks / tool runs */}
      {tasks.length > 0 && (
        <div className="mt-5">
          <div className="mb-1.5 flex items-center gap-2 px-2 text-caption font-medium text-dim">
            <span>Background Tasks</span>
            <span className="rounded bg-white/[0.06] px-1.5 py-px font-mono text-micro tabular-nums">{tasks.length}</span>
          </div>
          <div className="space-y-0.5">
            {shownTasks.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => (t.hasRun ? openAgentRun(t.id) : onPickTab('agents'))}
                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-ui text-muted transition-colors hover:bg-white/[0.05] hover:text-fg"
              >
                <TerminalWindow size={14} className={clsx('shrink-0', t.status === 'running' ? 'text-info' : t.status === 'error' ? 'text-danger-hi' : 'text-dim')} />
                <span className="min-w-0 flex-1 truncate">{t.label}</span>
              </button>
            ))}
            {tasks.length > 4 && (
              <button type="button" onClick={() => setShowAllTasks((s) => !s)} className="px-2 py-1 text-caption text-dim hover:text-fg">
                {showAllTasks ? 'Show less' : 'See all'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * On-Demand Right Contextual Inspector Drawer.
 * Starts minimal with only Setup open in the header strip; users click '+' to launch Changes, Files, Terminal, Preview, Plan, or Agents.
 */
export const SidePanel = memo(function SidePanel({
  session,
  messages,
  update,
  state,
  set,
  onAttach,
  onInsert,
  onPickFolder,
  gitChanges = 0,
  running = false,
  onUnpinOverview
}: {
  session: ChatSession
  messages: UiMessage[]
  update(p: Partial<ChatSession>): Promise<void>
  state: PanelState
  set(p: Partial<PanelState>): void
  onAttach(f: WorkspaceFile): void
  onInsert(path: string): void
  onPickFolder(): void
  gitChanges?: number
  running?: boolean
  onUnpinOverview?(): void
}) {
  const openTabs = useMemo(() => normalizeTabs(state.tabs), [state.tabs])
  const shown = shownTabs(state, true)
  const activeTab: PanelTab = openTabs.includes(shown[0]) ? shown[0] : openTabs[0]
  const picker = !!state.picker
  const runningAgents = useMemo(() => chatAgents(messages).runs.filter((r) => r.status === 'running').length, [messages])

  const [seen, setSeen] = useState<Set<PanelTab>>(() => new Set([activeTab]))
  useEffect(() => {
    if (!picker) setSeen((s) => (s.has(activeTab) ? s : new Set([...s, activeTab])))
  }, [activeTab, picker])

  const [setupKey, setSetupKey] = useState(0)
  const folder = session.workspace ?? ''
  const filesKey = `${folder}|${!!session.container}`

  const pick = (tab: PanelTab) => {
    preloadPanelTab(tab)
    startTransition(() => {
      const nextTabs = openTabs.includes(tab) ? openTabs : [...openTabs, tab]
      if (tab === 'setup' && !picker && activeTab === 'setup') setSetupKey((n) => n + 1)
      else set({ tabs: nextTabs, stack: [tab], sizes: [1], focus: 0, picker: false })
    })
  }

  const closeTab = (tab: PanelTab) => {
    if (tab === 'setup') return
    const nextTabs = normalizeTabs(openTabs.filter((t) => t !== tab))
    const nextActive = activeTab === tab ? nextTabs[nextTabs.length - 1] : activeTab
    set({ tabs: nextTabs, stack: [nextActive], sizes: [1], focus: 0, picker: false })
  }

  const drag = useRef<{ x: number; w: number } | null>(null)
  const max = () => Math.max(380, Math.floor(window.innerWidth * 0.58))
  const wide = !isMobile && state.width >= 660
  const visible = (tab: PanelTab) => !picker && activeTab === tab
  const hiddenStyle = (tab: PanelTab): CSSProperties | undefined => (visible(tab) ? undefined : { display: 'none' })

  return (
    <aside
      aria-label="Side panel"
      className={clsx(
        'relative flex h-full shrink-0 flex-col',
        isMobile
          ? 'fixed inset-0 z-50 w-full bg-bg pt-[env(safe-area-inset-top)]'
          : 'atelier-pane overflow-hidden bg-panel max-[1140px]:absolute max-[1140px]:inset-y-0 max-[1140px]:right-0 max-[1140px]:z-40 max-[1140px]:shadow-[-30px_0_60px_-20px_rgb(0_0_0/0.8)]'
      )}
      style={isMobile ? undefined : { width: Math.min(state.width, max()) }}
    >
      {/* Left drag-resize handle */}
      {!isMobile && (
        <div
          role="separator"
          aria-orientation="vertical"
          className="absolute -left-1 top-0 z-20 h-full w-2 cursor-col-resize hover:bg-crimson-line/40"
          onPointerDown={(e) => {
            drag.current = { x: e.clientX, w: Math.min(state.width, max()) }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (!drag.current) return
            set({ width: Math.max(340, Math.min(max(), drag.current.w - (e.clientX - drag.current.x))) })
          }}
          onPointerUp={() => (drag.current = null)}
          onDoubleClick={() => set({ width: 480 })}
          title="Drag to resize · double-click to reset"
        />
      )}

      {/* Minimal dynamic tab header + '+' launcher (48px — aligns flush with ThreadHeader) */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-line px-2">
        <div role="tablist" aria-label="Inspector views" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
          {openTabs.map((tabId) => {
            const t = TAB_META[tabId]
            const on = !picker && activeTab === t.id
            const Icon = t.icon
            const closable = t.id !== 'setup'
            return (
              <div
                key={t.id}
                className={clsx(
                  'group/tab relative flex h-7 shrink-0 items-center rounded-md transition-colors',
                  on ? 'bg-white/[0.1] text-fg' : 'text-dim hover:bg-white/[0.04] hover:text-fg'
                )}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => pick(t.id)}
                  onPointerEnter={() => preloadPanelTab(t.id)}
                  onFocus={() => preloadPanelTab(t.id)}
                  className={clsx(
                    'flex h-full items-center gap-1.5 whitespace-nowrap pl-2 text-caption focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                    closable ? 'pr-1' : 'pr-2',
                    on && 'font-medium'
                  )}
                >
                  <Icon size={13} weight={on ? 'fill' : 'regular'} className="shrink-0" />
                  <span>{t.label}</span>
                  {t.id === 'git' && gitChanges > 0 && (
                    <span className="rounded bg-bg/90 px-1 font-mono text-micro tabular-nums text-ok">{gitChanges}</span>
                  )}
                  {t.id === 'agents' && runningAgents > 0 && (
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-info" title={`${runningAgents} running`} />
                  )}
                </button>
                {closable && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      closeTab(t.id)
                    }}
                    aria-label={`Close ${t.label} tab`}
                    className={clsx(
                      'mr-0.5 flex h-4 w-4 items-center justify-center rounded text-dim transition-opacity hover:bg-white/[0.1] hover:text-fg focus-visible:opacity-100',
                      on ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover/tab:opacity-100 mobile:opacity-100'
                    )}
                  >
                    <X size={10} weight="bold" />
                  </button>
                )}
              </div>
            )
          })}
          <button
            type="button"
            onClick={() => set({ picker: !picker })}
            aria-label="Open new tab"
            aria-pressed={picker}
            title="Open view or file"
            className={clsx(
              'ml-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
              picker ? 'bg-white/[0.12] text-fg' : 'text-dim hover:bg-white/[0.06] hover:text-fg'
            )}
          >
            <Plus size={13} weight="bold" />
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {!isMobile && (
            <button
              type="button"
              onClick={() => set({ width: wide ? 480 : Math.min(760, max()) })}
              aria-label={wide ? 'Restore panel width' : 'Widen side panel'}
              title={wide ? 'Restore panel width' : 'Widen side panel'}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim transition-colors hover:bg-white/[0.06] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              {wide ? <ArrowsInSimple size={14} /> : <ArrowsOutSimple size={14} />}
            </button>
          )}
          <button
            type="button"
            onClick={() => set({ open: false })}
            aria-label="Close side panel"
            title="Close inspector (⌘⇧D)"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim transition-colors hover:bg-white/[0.06] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
          >
            <SidebarSimple size={15} weight="fill" className="-scale-x-100" />
          </button>
        </div>
      </div>

      {/* Persistent tab bodies + '+' launcher */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {picker && (
          <div className="absolute inset-0 z-10 bg-elev">
            <PanelLauncher
              session={session}
              messages={messages}
              gitChanges={gitChanges}
              runningAgents={runningAgents}
              onPickTab={pick}
              onClosePicker={() => set({ picker: false })}
            />
          </div>
        )}
        {seen.has('overview') && (
          <div className="absolute inset-0" style={hiddenStyle('overview')}>
            <Suspense fallback={null}>
              <ThreadOverview
                session={session}
                messages={messages}
                gitChanges={gitChanges}
                running={running}
                pinned
                onPinToggle={() => onUnpinOverview?.()}
                onOpenTab={pick}
              />
            </Suspense>
          </div>
        )}
        {seen.has('git') && (
          <div className="absolute inset-0" style={hiddenStyle('git')}>
            <Suspense fallback={null}>
              <GitPanel key={folder} sessionId={session.id} session={session} visible={visible('git')} />
            </Suspense>
          </div>
        )}
        {seen.has('swatches') && (
          <div className="absolute inset-0" style={hiddenStyle('swatches')}>
            <Suspense fallback={null}>
              <SwatchesPanel key={session.id} sessionId={session.id} visible={visible('swatches')} />
            </Suspense>
          </div>
        )}
        {seen.has('spec') && (
          <div className="absolute inset-0" style={hiddenStyle('spec')}>
            <Suspense fallback={null}>
              <SpecTab session={session} messages={messages} visible={visible('spec')} />
            </Suspense>
          </div>
        )}
        {seen.has('files') && (
          <div className="absolute inset-0" style={hiddenStyle('files')}>
            <Suspense fallback={null}>
              <Files key={filesKey} sessionId={session.id} visible={visible('files')} onAttach={onAttach} onInsert={onInsert} onPickFolder={onPickFolder} />
            </Suspense>
          </div>
        )}
        {seen.has('agents') && (
          <div className="absolute inset-0" style={hiddenStyle('agents')}>
            <Suspense fallback={null}>
              <AgentsPanel session={session} messages={messages} update={update} />
            </Suspense>
          </div>
        )}
        {seen.has('setup') && (
          <div className="absolute inset-0" style={hiddenStyle('setup')}>
            <Suspense fallback={null}>
              <SetupPanel key={setupKey} session={session} update={update} />
            </Suspense>
          </div>
        )}
        {seen.has('terminal') && (
          <div className={clsx('absolute inset-0', !visible('terminal') && 'invisible pointer-events-none')}>
            <Suspense fallback={null}>
              <Terminals sessionId={session.id} visible={visible('terminal')} hasFolder={!!session.workspace} container={!!session.container} onPickFolder={onPickFolder} />
            </Suspense>
          </div>
        )}
      </div>
    </aside>
  )
})
