import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { X } from '@phosphor-icons/react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { useApp, type Page } from './lib/store'
import { useHarness } from './lib/harness'
import { useThreads } from './lib/threads'
import { prefetchChat } from './lib/chatCache'
import { PAGE_LOADERS } from './lib/preload'
import { useEvent, api } from './lib/api'
import { useChatRuntimeBridge } from './lib/chatRuntime'
import type { McpStatus } from '@shared/types'
import { ConfirmHost } from './components/ConfirmDialog'
import { CommandPalette, NotificationLogModal, ShortcutsModal } from './components/CommandPalette'
import { HarnessSidebar } from './components/HarnessSidebar'
import { isMobile } from './lib/platform'
import { ErrorBoundary } from './components/ErrorBoundary'

// Phone-only chrome (and its Capacitor plugins) never loads on the desktop.
const MobileShell = lazy(() => import('./mobile/Shell').then((m) => ({ default: m.MobileShell })))
const Onboarding = lazy(() => import('./components/Onboarding').then((m) => ({ default: m.Onboarding })))

const ChatPage = lazy(() => PAGE_LOADERS.chat().then((m) => ({ default: m.ChatPage })))
const InboxPage = lazy(() => PAGE_LOADERS.inbox().then((m) => ({ default: m.InboxPage })))
const DashboardPage = lazy(() => PAGE_LOADERS.dashboard().then((m) => ({ default: m.DashboardPage })))
const KnowledgePage = lazy(() => PAGE_LOADERS.knowledge().then((m) => ({ default: m.KnowledgePage })))
const MemoriesPage = lazy(() => PAGE_LOADERS.memories().then((m) => ({ default: m.MemoriesPage })))
const EvalsPage = lazy(() => PAGE_LOADERS.evals().then((m) => ({ default: m.EvalsPage })))
const SkillsPage = lazy(() => PAGE_LOADERS.skills().then((m) => ({ default: m.SkillsPage })))
const AgentsPage = lazy(() => PAGE_LOADERS.agents().then((m) => ({ default: m.AgentsPage })))
const ToolsPage = lazy(() => PAGE_LOADERS.tools().then((m) => ({ default: m.ToolsPage })))
const WorkflowsPage = lazy(() => PAGE_LOADERS.workflows().then((m) => ({ default: m.WorkflowsPage })))
const LibraryPage = lazy(() => PAGE_LOADERS.providers().then((m) => ({ default: m.LibraryPage })))
const LocalPage = lazy(() => PAGE_LOADERS.run().then((m) => ({ default: m.LocalPage })))
const McpPage = lazy(() => PAGE_LOADERS.mcp().then((m) => ({ default: m.McpPage })))
// The llama.cpp update check and its notification, and the toast while it updates: loaded after the first screen.
const EngineUpdateWatcher = lazy(() => import('./pages/models/engineUpdates').then((m) => ({ default: m.EngineUpdateWatcher })))
const EngineUpdateToast = lazy(() => import('./pages/models/engineUpdates').then((m) => ({ default: m.EngineUpdateToast })))
const BoardsPage = lazy(() => PAGE_LOADERS.boards().then((m) => ({ default: m.BoardsPage })))
const SwatchesPage = lazy(() => PAGE_LOADERS.swatches().then((m) => ({ default: m.SwatchesPage })))
const DesignPage = lazy(() => PAGE_LOADERS.design().then((m) => ({ default: m.DesignPage })))
const SettingsPage = lazy(() => PAGE_LOADERS.settings().then((m) => ({ default: m.SettingsPage })))

const PAGE_EASE = [0.16, 1, 0.3, 1] as const

export function App() {
  return isMobile ? (
    <Suspense fallback={null}>
      <MobileShell />
    </Suspense>
  ) : (
    <DesktopApp />
  )
}

/** Renders one page of the app — shared by the desktop window and the phone shell. Chat stays mounted once visited. */
export function PageContent({ page }: { page: Page }) {
  const [chatMounted, setChatMounted] = useState(page === 'chat')
  useEffect(() => {
    if (page === 'chat' && !chatMounted) setChatMounted(true)
  }, [page, chatMounted])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {/* Keep ChatPage persistently mounted after first open so switching pages preserves scroll, files, traces, and terminals. */}
        {chatMounted && (
          <div className={clsx('h-full w-full', page !== 'chat' && 'hidden')}>
            <ErrorBoundary resetKey="chat" label="chat">
              <Suspense fallback={null}>
                <ChatPage />
              </Suspense>
            </ErrorBoundary>
          </div>
        )}
        {page !== 'chat' && (
          <ErrorBoundary resetKey={page} label="page">
            <Suspense fallback={<PageSkeleton />}>
              <div className={clsx('h-full w-full', !isMobile && 'atelier-pane overflow-hidden bg-bg')}>
                {page === 'inbox' && <InboxPage />}
                {page === 'dashboard' && <DashboardPage />}
                {page === 'boards' && <BoardsPage />}
                {page === 'swatches' && <SwatchesPage />}
                {page === 'knowledge' && <KnowledgePage />}
                {page === 'memories' && <MemoriesPage />}
                {page === 'arena' && <EvalsPage view="arena" />}
                {page === 'evals' && <EvalsPage view="suite" />}
                {page === 'skills' && <SkillsPage />}
                {page === 'agents' && <AgentsPage />}
                {page === 'tools' && <ToolsPage />}
                {page === 'workflows' && <WorkflowsPage />}
                {page === 'providers' && <LibraryPage />}
                {page === 'run' && <LocalPage />}
                {page === 'mcp' && <McpPage />}
                {page === 'design' && <DesignPage />}
                {page === 'settings' && <SettingsPage />}
              </div>
            </Suspense>
          </ErrorBoundary>
        )}
      </div>
    </div>
  )
}

function DesktopApp() {
  useChatRuntimeBridge()
  const page = useApp((s) => s.page)
  const setPage = useApp((s) => s.setPage)
  const onboardingOpen = useApp((s) => s.onboarding.open)
  const setFolded = useApp((s) => s.setSidebarFolded)
  const setPaletteOpen = useApp((s) => s.setPaletteOpen)
  const setShortcutsOpen = useApp((s) => s.setShortcutsOpen)
  const loadProviders = useApp((s) => s.loadProviders)
  const loadCollections = useApp((s) => s.loadCollections)
  const loadSettings = useApp((s) => s.loadSettings)
  const toast = useApp((s) => s.toast)
  const [mcp, setMcp] = useState<McpStatus | null>(null)

  // Global harness keyboard shortcuts (Codex / Claude Code / Cursor muscle memory).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inXterm = !!target?.closest('.xterm')

      // Ctrl+O: cycle tool output density (Compact / Normal / Verbose).
      if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'o' && !inXterm) {
        e.preventDefault()
        const next = useHarness.getState().cycleDensity()
        useApp.getState().toast(`Output density: ${next}`, 'info')
        return
      }
      // Ctrl+`: toggle bottom worktree terminal drawer.
      if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === '`' || e.code === 'Backquote')) {
        e.preventDefault()
        useApp.getState().setPage('chat')
        useHarness.getState().toggleBottom('terminal')
        return
      }

      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const k = e.key.toLowerCase()
      if (!e.shiftKey && k === 'b') {
        e.preventDefault()
        setFolded(!useApp.getState().sidebarFolded)
      } else if (!e.shiftKey && k === 'k') {
        e.preventDefault()
        setPaletteOpen(!useApp.getState().paletteOpen)
      } else if (!e.shiftKey && k === '/') {
        e.preventDefault()
        setShortcutsOpen(!useApp.getState().shortcutsOpen)
      } else if (!e.shiftKey && k === ',') {
        e.preventDefault()
        setPage('settings')
      } else if (!e.shiftKey && k === 'n' && !inXterm) {
        e.preventDefault()
        const st = useThreads.getState()
        const cur = st.sessions.find((s) => s.id === st.activeId)
        void st.create(cur?.projectId ?? null)
      } else if (!e.shiftKey && k === 'j' && !inXterm) {
        e.preventDefault()
        setPage('chat')
        useHarness.getState().toggleBottom()
      } else if (!e.shiftKey && k === ';') {
        e.preventDefault()
        setPage('chat')
        useHarness.getState().toggleSideChat()
      } else if (e.shiftKey && k === 'd') {
        e.preventDefault()
        setPage('chat')
        useHarness.getState().requestToggleInspector()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setFolded, setPaletteOpen, setShortcutsOpen, setPage])

  useEffect(() => {
    void loadCollections()
    void Promise.all([loadProviders(), loadSettings()]).then(() => {
      const st = useApp.getState()
      if (st.settings && !st.settings.onboarding && !st.providers.some((p) => !p.local)) st.openOnboarding('welcome')
    })
    void api.mcp.status().then(setMcp)
  }, [loadProviders, loadCollections, loadSettings])

  useEvent('mcp', setMcp)
  useEvent('chat', (e) => {
    if (e.type === 'focus' && e.sessionId) useApp.getState().openChatById(e.sessionId)
  })
  useEvent('mcpClients', () => void api.settings.get().then((fresh) => useApp.setState({ settings: fresh })))
  useEvent('settings', () => void api.settings.get().then((fresh) => useApp.setState({ settings: fresh })))
  useEvent('computer', (n) => toast(n.text, 'error', { label: 'Open System Settings', run: () => void api.app.openPrivacySettings(n.kind) }))

  const announced = useRef<string | null>(null)
  useEvent('updates', (u) => {
    if (u.state !== 'ready' || !u.version || announced.current === u.version || useApp.getState().page === 'settings') return
    announced.current = u.version
    toast(`Cloth ${u.version} is ready to install`, 'info', { label: 'Restart now', run: () => void api.updates.install() })
  })

  const isMac = window.cloth.platform === 'darwin'

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative flex h-full gap-2 bg-shell p-2">
        {/* 1. Unified single 248px floating left harness sidebar (Projects & Threads + top actions + quiet footer) */}
        <HarnessSidebar mcp={mcp} onPrefetchChat={prefetchChat} />

        {/* 2. Center Stage + On-Demand Right Inspector (full height on macOS; clears Windows/Linux overlay controls) */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-shell">
          {!isMac && <div aria-hidden="true" className="drag mb-2 h-8 shrink-0 rounded-[12px] border border-line bg-panel" />}
          <main className="min-h-0 min-w-0 flex-1 overflow-hidden bg-shell">
            <PageContent page={page} />
          </main>
        </div>

        <CommandPalette />
        <ShortcutsModal />
        <NotificationLogModal />
        <Suspense fallback={null}>
          <EngineUpdateWatcher />
        </Suspense>
        {onboardingOpen && (
          <Suspense fallback={null}>
            <Onboarding />
          </Suspense>
        )}
        <Toasts />
        <ConfirmHost />
      </div>
    </MotionConfig>
  )
}

function PageSkeleton() {
  return (
    <div aria-hidden="true" className="flex h-full flex-col gap-5 p-6">
      <div className="flex items-center gap-3">
        <div className="h-7 w-32 animate-pulse rounded-lg bg-elev" />
        <div className="h-7 w-48 animate-pulse rounded-lg bg-panel" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="h-28 animate-pulse rounded-xl border border-line bg-panel" />
        <div className="h-28 animate-pulse rounded-xl border border-line bg-panel" />
        <div className="h-28 animate-pulse rounded-xl border border-line bg-panel" />
      </div>
    </div>
  )
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts)
  const dismiss = useApp((s) => s.dismissToast)
  return (
    <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-[80] flex w-96 flex-col gap-2 mobile:inset-x-3 mobile:bottom-[calc(var(--safe-bottom)+76px)] mobile:w-auto">
      {!isMobile && (
        <Suspense fallback={null}>
          <EngineUpdateToast />
        </Suspense>
      )}
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.16, ease: PAGE_EASE }}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className={clsx(
              'pointer-events-auto flex items-start gap-2 rounded-lg border bg-elev px-3 py-2.5 text-ui shadow-xl shadow-black/50',
              t.kind === 'error' ? 'border-danger-line' : t.kind === 'ok' ? 'border-ok/30' : 'border-line-strong'
            )}
          >
            <span className={clsx('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', t.kind === 'error' ? 'bg-danger' : t.kind === 'ok' ? 'bg-ok' : 'bg-info')} />
            <span className="selectable flex-1 break-words">
              {t.text}
              {t.action && (
                <button
                  onClick={() => {
                    t.action!.run()
                    dismiss(t.id)
                  }}
                  className="mt-1.5 block font-medium text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg"
                >
                  {t.action.label}
                </button>
              )}
            </span>
            <button onClick={() => dismiss(t.id)} aria-label="Dismiss notification" className="text-dim hover:text-fg">
              <X size={13} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
