import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { X } from '@phosphor-icons/react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { useApp, type Page } from './lib/store'
import { useTheme } from './lib/theme'
import { useHarness } from './lib/harness'
import { newChatHere } from './lib/threads'
import { setCache } from './lib/cache'
import { PAGE_LOADERS, useResolvedPage } from './lib/preload'
import { useEvent, api } from './lib/api'
import { useChatRuntimeBridge } from './lib/chatRuntime'
import { useStarters } from './lib/starters'
import type { McpStatus } from '@shared/types'
import { ConfirmHost } from './components/ConfirmDialog'
import { CommandPalette, ShortcutsModal } from './components/CommandPalette'
import { NotificationsModal } from './components/Notifications'
import { HarnessSidebar } from './components/HarnessSidebar'
import { isMobile } from './lib/platform'
import { ErrorBoundary } from './components/ErrorBoundary'

const MobileShell = lazy(() => import('./mobile/Shell').then((m) => ({ default: m.MobileShell })))
const Onboarding = lazy(() => import('./components/Onboarding').then((m) => ({ default: m.Onboarding })))

const ChatPage = lazy(() => PAGE_LOADERS.chat().then((m) => ({ default: m.ChatPage })))
const SettingsWindow = lazy(() => PAGE_LOADERS.settings().then((m) => ({ default: m.SettingsWindow })))
const EngineUpdateWatcher = lazy(() => import('./pages/models/engineUpdates').then((m) => ({ default: m.EngineUpdateWatcher })))
const EngineUpdateToast = lazy(() => import('./pages/models/engineUpdates').then((m) => ({ default: m.EngineUpdateToast })))

const PAGE_EASE = [0.16, 1, 0.3, 1] as const

function ThrowError({ error }: { error: Error }): never {
  throw error
}

export function App() {
  useTheme(useApp((s) => s.settings?.theme ?? 'dark'))
  return isMobile ? (
    <Suspense fallback={null}>
      <MobileShell />
    </Suspense>
  ) : (
    <DesktopApp />
  )
}

export function PageContent({ page }: { page: Page }) {
  const resolved = useResolvedPage(page)
  const shownPage = resolved.page
  const ActivePage = resolved.Component
  const automationSeq = useStarters((s) => s.automationSeq)
  const [chatMounted, setChatMounted] = useState(page === 'chat' || shownPage === 'chat')
  useEffect(() => {
    if ((page === 'chat' || shownPage === 'chat') && !chatMounted) setChatMounted(true)
  }, [page, shownPage, chatMounted])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {chatMounted && (
          <div className={clsx('h-full w-full', shownPage !== 'chat' && 'hidden')}>
            <ErrorBoundary resetKey="chat" label="chat">
              <Suspense fallback={null}>
                <ChatPage />
              </Suspense>
            </ErrorBoundary>
          </div>
        )}
        {shownPage !== 'chat' && (
          <ErrorBoundary resetKey={shownPage} label="page">
            <div className={clsx('h-full w-full', !isMobile && 'atelier-pane overflow-hidden bg-bg')}>
              {resolved.error ? (
                <ThrowError error={resolved.error} />
              ) : (
                ActivePage && <ActivePage key={shownPage === 'workflows' ? `workflows:${automationSeq}` : undefined} view={shownPage === 'arena' ? 'arena' : shownPage === 'evals' ? 'suite' : undefined} />
              )}
            </div>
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
  const settingsOpen = useApp((s) => s.settingsOpen)
  const onboardingOpen = useApp((s) => s.onboarding.open)
  const setFolded = useApp((s) => s.setSidebarFolded)
  const setPaletteOpen = useApp((s) => s.setPaletteOpen)
  const setShortcutsOpen = useApp((s) => s.setShortcutsOpen)
  const loadProviders = useApp((s) => s.loadProviders)
  const loadCollections = useApp((s) => s.loadCollections)
  const loadSettings = useApp((s) => s.loadSettings)
  const toast = useApp((s) => s.toast)
  const [mcp, setMcp] = useState<McpStatus | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inXterm = !!target?.closest('.xterm')

      if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'o' && !inXterm) {
        e.preventDefault()
        const next = useHarness.getState().cycleDensity()
        useApp.getState().toast(`Output density: ${next}`, 'info')
        return
      }
      if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === '`' || e.code === 'Backquote')) {
        e.preventDefault()
        useApp.getState().setPage('chat')
        useHarness.getState().requestToggleInspector('terminal')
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
        void newChatHere()
      } else if (!e.shiftKey && k === 'j' && !inXterm) {
        e.preventDefault()
        setPage('chat')
        useHarness.getState().requestToggleInspector('terminal')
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
    void api.mcp.status().then((s) => {
      setCache('mcp:status', s)
      setMcp(s)
    })
  }, [loadProviders, loadCollections, loadSettings])

  useEvent('mcp', (s) => {
    setCache('mcp:status', s)
    setMcp(s)
  })
  useEvent('chat', (e) => {
    if (e.type === 'focus' && e.sessionId) useApp.getState().openChatById(e.sessionId)
  })
  useEvent('mcpClients', () => void api.settings.get().then((fresh) => useApp.setState({ settings: fresh })))
  useEvent('settings', () => void api.settings.get().then((fresh) => useApp.setState({ settings: fresh })))
  useEvent('computer', (n) => toast(n.text, 'error', { label: 'Open System Settings', run: () => void api.app.openPrivacySettings(n.kind) }))
  const announced = useRef<string | null>(null)
  useEvent('updates', (u) => {
    if (u.state !== 'ready' || !u.version || announced.current === u.version || useApp.getState().settingsOpen) return
    announced.current = u.version
    toast(`Cloth ${u.version} is ready to install`, 'info', { label: 'Restart now', run: () => void api.updates.install() })
  })

  const isMac = window.cloth.platform === 'darwin'

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative flex h-full gap-2 bg-shell p-2">
        <HarnessSidebar mcp={mcp} />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-shell">
          {!isMac && <div aria-hidden="true" className="drag mb-2 h-8 shrink-0 rounded-[12px] border border-line bg-panel" />}
          <main className="min-h-0 min-w-0 flex-1 overflow-hidden bg-shell">
            <PageContent page={page} />
          </main>
        </div>

        <CommandPalette />
        <ShortcutsModal />
        <NotificationsModal />
        <Suspense fallback={null}>
          <EngineUpdateWatcher />
        </Suspense>
        {settingsOpen && (
          <Suspense fallback={null}>
            <SettingsWindow />
          </Suspense>
        )}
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
