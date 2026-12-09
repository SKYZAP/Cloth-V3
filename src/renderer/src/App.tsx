import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { Bell, CaretLeft, CaretRight, Cpu, GearSix, MagnifyingGlass, Palette, Swatches as SwatchesIcon, X } from '@phosphor-icons/react'
import { NAV } from './lib/nav'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { useApp, type Page } from './lib/store'
import { useEvent } from './lib/api'
import { attentionCountFor, useChatRuntime, useChatRuntimeBridge } from './lib/chatRuntime'
import type { McpStatus } from '@shared/types'
import { api } from './lib/api'
import { Logo } from './components/Logo'
import { ConfirmHost } from './components/ConfirmDialog'
import { CommandPalette, NotificationLogModal, ShortcutsModal } from './components/CommandPalette'
import { isMobile } from './lib/platform'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Tooltip } from './components/Tooltip'

// Phone-only chrome (and its Capacitor plugins) never loads on the desktop.
const MobileShell = lazy(() => import('./mobile/Shell').then((m) => ({ default: m.MobileShell })))
const Onboarding = lazy(() => import('./components/Onboarding').then((m) => ({ default: m.Onboarding })))

// Every page loads on demand so startup parses only the active screen; hovering a nav item prefetches its chunk.
const LOADERS = {
  chat: () => import('./pages/Chat'),
  dashboard: () => import('./pages/Dashboard'),
  knowledge: () => import('./pages/Knowledge'),
  memories: () => import('./pages/Memories'),
  arena: () => import('./pages/Evals'),
  evals: () => import('./pages/Evals'),
  skills: () => import('./pages/Skills'),
  agents: () => import('./pages/Agents'),
  tools: () => import('./pages/Tools'),
  workflows: () => import('./pages/Workflows'),
  providers: () => import('./pages/models/Library'),
  run: () => import('./pages/models/LocalModels'),
  mcp: () => import('./pages/Mcp'),
  boards: () => import('./pages/Boards'),
  swatches: () => import('./pages/Swatches'),
  design: () => import('./pages/Design'),
  settings: () => import('./pages/Settings')
} satisfies Record<Page, () => Promise<unknown>>

const preloaded = new Set<Page>()
function preloadPage(page: Page) {
  if (preloaded.has(page)) return
  preloaded.add(page)
  void LOADERS[page]().catch(() => preloaded.delete(page))
}

const ChatPage = lazy(() => LOADERS.chat().then((m) => ({ default: m.ChatPage })))
const DashboardPage = lazy(() => LOADERS.dashboard().then((m) => ({ default: m.DashboardPage })))
const KnowledgePage = lazy(() => LOADERS.knowledge().then((m) => ({ default: m.KnowledgePage })))
const MemoriesPage = lazy(() => LOADERS.memories().then((m) => ({ default: m.MemoriesPage })))
const EvalsPage = lazy(() => LOADERS.evals().then((m) => ({ default: m.EvalsPage })))
const SkillsPage = lazy(() => LOADERS.skills().then((m) => ({ default: m.SkillsPage })))
const AgentsPage = lazy(() => LOADERS.agents().then((m) => ({ default: m.AgentsPage })))
const ToolsPage = lazy(() => LOADERS.tools().then((m) => ({ default: m.ToolsPage })))
const WorkflowsPage = lazy(() => LOADERS.workflows().then((m) => ({ default: m.WorkflowsPage })))
const LibraryPage = lazy(() => LOADERS.providers().then((m) => ({ default: m.LibraryPage })))
const LocalPage = lazy(() => LOADERS.run().then((m) => ({ default: m.LocalPage })))
const McpPage = lazy(() => LOADERS.mcp().then((m) => ({ default: m.McpPage })))
// The llama.cpp update check and its notification, and the toast while it updates: loaded after the first screen.
const EngineUpdateWatcher = lazy(() => import('./pages/models/engineUpdates').then((m) => ({ default: m.EngineUpdateWatcher })))
const EngineUpdateToast = lazy(() => import('./pages/models/engineUpdates').then((m) => ({ default: m.EngineUpdateToast })))
const BoardsPage = lazy(() => LOADERS.boards().then((m) => ({ default: m.BoardsPage })))
const SwatchesPage = lazy(() => LOADERS.swatches().then((m) => ({ default: m.SwatchesPage })))
const DesignPage = lazy(() => LOADERS.design().then((m) => ({ default: m.DesignPage })))
const SettingsPage = lazy(() => LOADERS.settings().then((m) => ({ default: m.SettingsPage })))

const NAV_SPRING = { type: 'spring' as const, stiffness: 540, damping: 38, mass: 0.7 }
const PAGE_EASE = [0.16, 1, 0.3, 1] as const

const navEntry = (page: Page) => NAV.find((n) => n.page === page)!

interface SidebarEntry {
  page: Page
  label: string
  icon: (typeof NAV)[number]['icon']
  /** Additional Page routes that belong under this unified sidebar item. */
  matches?: Page[]
}

/** 3-zone desktop navigation: Work, Library, System — keeping Cloth's exact theme while unifying split hubs. */
const SIDEBAR_GROUPS: { title: string; items: SidebarEntry[] }[] = [
  {
    title: 'Work',
    items: [navEntry('chat'), navEntry('boards'), navEntry('workflows')]
  },
  {
    title: 'Library',
    items: [
      navEntry('agents'),
      { ...navEntry('knowledge'), matches: ['knowledge', 'memories'] },
      navEntry('skills'),
      { ...navEntry('swatches'), label: 'Swatches', matches: ['swatches', 'design'] }
    ]
  },
  {
    title: 'System',
    items: [
      { ...navEntry('providers'), label: 'Models', matches: ['providers', 'run', 'arena', 'evals'] },
      { ...navEntry('mcp'), label: 'Extensions', matches: ['mcp', 'tools'] },
      navEntry('dashboard')
    ]
  }
]

/** Unified hub top tab bars (styled with Cloth's hairline surface grammar; deep links still work identically). */
/** Models has its own header (ModelsHeader: Library, Arena, Evals) with its actions beside the tabs. */
const HUB_TABS: Partial<Record<Page, { title: string; tabs: { page: Page; label: string; icon: typeof Cpu }[] }>> = {
  swatches: {
    title: 'Swatches',
    tabs: [
      { page: 'swatches', label: 'Swatches', icon: SwatchesIcon },
      { page: 'design', label: 'Design systems', icon: Palette }
    ]
  },
  design: {
    title: 'Swatches',
    tabs: [
      { page: 'swatches', label: 'Swatches', icon: SwatchesIcon },
      { page: 'design', label: 'Design systems', icon: Palette }
    ]
  }
}

export function App() {
  return isMobile ? (
    <Suspense fallback={null}>
      <MobileShell />
    </Suspense>
  ) : (
    <DesktopApp />
  )
}

function HubStrip({ page }: { page: Page }) {
  const setPage = useApp((s) => s.setPage)
  const hub = HUB_TABS[page]
  if (!hub) return null
  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-line bg-bg/90 px-6 py-2 mobile:px-3">
      {hub.tabs.map((t) => {
        const active = t.page === page
        const Icon = t.icon
        return (
          <button
            key={t.page}
            type="button"
            onClick={() => setPage(t.page)}
            onPointerEnter={() => preloadPage(t.page)}
            onFocus={() => preloadPage(t.page)}
            aria-current={active ? 'page' : undefined}
            className={clsx(
              'relative flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-caption font-medium transition-colors',
              active ? 'text-fg' : 'text-muted hover:bg-elev hover:text-fg'
            )}
          >
            {active && <motion.span layoutId="hub-strip-pill" transition={NAV_SPRING} aria-hidden="true" className="absolute inset-0 rounded-lg bg-elev-2" />}
            <Icon size={13} weight={active ? 'fill' : 'regular'} className="relative z-[1]" />
            <span className="relative z-[1]">{t.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/** Renders one page of the app — shared by the desktop window and the phone shell. Chat stays mounted once visited. */
export function PageContent({ page }: { page: Page }) {
  const [chatMounted, setChatMounted] = useState(page === 'chat')
  useEffect(() => {
    if (page === 'chat' && !chatMounted) setChatMounted(true)
  }, [page, chatMounted])

  const hub = HUB_TABS[page]
  return (
    <div className="flex h-full min-h-0 flex-col">
      {hub && <HubStrip page={page} />}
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
              <motion.div
                key={page}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.14, ease: PAGE_EASE }}
                className="h-full w-full"
              >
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
              </motion.div>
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
  const folded = useApp((s) => s.sidebarFolded)
  const setFolded = useApp((s) => s.setSidebarFolded)
  const setPaletteOpen = useApp((s) => s.setPaletteOpen)
  const setShortcutsOpen = useApp((s) => s.setShortcutsOpen)
  const setNotificationsOpen = useApp((s) => s.setNotificationsOpen)
  const notifications = useApp((s) => s.notifications)
  const unread = useApp((s) => s.unread)
  const loadProviders = useApp((s) => s.loadProviders)
  const loadCollections = useApp((s) => s.loadCollections)
  const loadSettings = useApp((s) => s.loadSettings)
  const runningCount = useChatRuntime((s) => s.runningIds.length)
  const approvals = useChatRuntime((s) => s.approvals)
  const questions = useChatRuntime((s) => s.questions)
  const attentionCount = attentionCountFor(approvals, questions)
  const [mcp, setMcp] = useState<McpStatus | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setFolded, setPaletteOpen, setShortcutsOpen])

  useEffect(() => {
    void loadCollections()
    void Promise.all([loadProviders(), loadSettings()]).then(() => {
      // First launch: setup opens by itself. Installs that already have a provider get the Dashboard card instead.
      const st = useApp.getState()
      if (st.settings && !st.settings.onboarding && !st.providers.some((p) => !p.local)) st.openOnboarding('welcome')
    })
    void api.mcp.status().then(setMcp)
  }, [loadProviders, loadCollections, loadSettings])
  useEvent('mcp', setMcp)
  // Native OS notification clicked: jump straight to the exact chat that asked for attention.
  useEvent('chat', (e) => {
    if (e.type === 'focus' && e.sessionId) useApp.getState().openChatById(e.sessionId)
  })
  // MCP servers added or changed outside this window's own edits (setup's import, a chat's add_mcp_server, the phone):
  // refresh the settings everywhere, so the MCP page and every chat's Setup list them at once.
  useEvent('mcpClients', () => void api.settings.get().then((fresh) => useApp.setState({ settings: fresh })))
  // settings.json or mcp.json edited by hand (~/.cloth): show the new values.
  useEvent('settings', () => void api.settings.get().then((fresh) => useApp.setState({ settings: fresh })))
  // Computer use is missing a macOS permission: say which and offer the settings pane.
  const toast = useApp((s) => s.toast)
  useEvent('computer', (n) => toast(n.text, 'error', { label: 'Open System Settings', run: () => void api.app.openPrivacySettings(n.kind) }))
  // A newer Cloth downloaded in the background: offer the restart once per version, wherever the user is.
  // Ignored, it installs by itself the next time Cloth quits.
  const announced = useRef<string | null>(null)
  useEvent('updates', (u) => {
    if (u.state !== 'ready' || !u.version || announced.current === u.version || useApp.getState().page === 'settings') return
    announced.current = u.version
    toast(`Cloth ${u.version} is ready to install`, 'info', { label: 'Restart now', run: () => void api.updates.install() })
  })

  const isMac = window.cloth.platform === 'darwin'
  // Chat lays its own surfaces on the frame (chat list, conversation canvas, side panel card), so it gets no canvas from here.
  const ownCanvas = page === 'chat'
  const mcpLabel = mcp ? (mcp.running ? `Connected · port ${mcp.port}` : 'MCP server offline') : 'Starting…'
  return (
    <MotionConfig reducedMotion="user">
    <div className="relative flex h-full bg-panel">
      {/* The app's name sits in the middle of the strip along the top, clear of the sidebar and the window controls. */}
      <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 z-10 flex h-9 -translate-x-1/2 items-center gap-2">
        <Logo size={16} />
        <span className="text-ui font-semibold tracking-tight">Cloth</span>
      </div>
      {/* Sidebar: the same grey as the strip above the page, so the two read as one frame around it. Folds to a rail of icons
          from a handle on its right edge, which shows while the pointer is over the sidebar. */}
      <div className="group/side relative flex shrink-0">
      <nav
        aria-label="Pages"
        className={clsx('flex shrink-0 flex-col overflow-hidden transition-[width] duration-200 ease-out motion-reduce:transition-none', folded ? 'w-14' : 'w-[216px]')}
      >
        <div aria-hidden="true" className={clsx('drag shrink-0', isMac ? 'h-[52px]' : 'h-9')} />
        <div className="px-2 pb-1.5 pt-1">
          <Rail folded={folded} label="Quick jump (Ctrl+K)">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Quick jump (Ctrl+K)"
              className={clsx(
                'flex h-8 items-center rounded-md border border-line bg-bg/70 text-caption text-dim transition-colors hover:border-line-strong hover:text-muted',
                folded ? 'w-10 justify-center' : 'w-full gap-2 px-2.5'
              )}
            >
              <MagnifyingGlass size={14} className="shrink-0" />
              {!folded && (
                <>
                  <span className="flex-1 truncate text-left">Quick jump…</span>
                  <kbd className="rounded border border-line bg-panel px-1 font-mono text-micro text-dim">⌘K</kbd>
                </>
              )}
            </button>
          </Rail>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden px-2 py-1">
          {SIDEBAR_GROUPS.map((group, gi) => (
            <div key={group.title} className={clsx('flex flex-col gap-0.5', folded && gi > 0 && 'border-t border-line pt-2')}>
              {!folded && (
                <div className="px-2.5 pb-0.5 text-micro font-semibold uppercase tracking-[0.06em] text-dim">{group.title}</div>
              )}
              {group.items.map(({ page: p, label, icon: Icon, matches }) => {
                const active = matches ? matches.includes(page) : page === p
                const isChat = p === 'chat'
                return (
                  <NavItem
                    key={p}
                    folded={folded}
                    active={active}
                    onClick={() => setPage(p)}
                    onPrefetch={() => preloadPage(p)}
                    label={label}
                    icon={<Icon size={18} weight={active ? 'fill' : 'regular'} />}
                    attention={isChat ? attentionCount : 0}
                    working={isChat && runningCount > 0}
                  />
                )
              })}
            </div>
          ))}
        </div>
        <div className="shrink-0 px-2 pb-2">
          <NavItem folded={folded} active={page === 'settings'} onClick={() => setPage('settings')} onPrefetch={() => preloadPage('settings')} label="Settings" icon={<GearSix size={18} weight={page === 'settings' ? 'fill' : 'regular'} />} />
          {folded ? (
            <div className="mt-2 flex flex-col items-center gap-1 border-t border-line pt-2">
              <Tooltip content={notifications.length ? `Notifications (${notifications.length})` : 'Notification log'} side="right">
                <button
                  type="button"
                  onClick={() => setNotificationsOpen(true)}
                  aria-label="Notification and error log"
                  className="relative flex h-7 w-10 items-center justify-center rounded-md text-dim hover:bg-elev hover:text-fg"
                >
                  <Bell size={15} />
                  {unread > 0 ? (
                    <span className="absolute right-1 top-0 min-w-[15px] rounded-full bg-crimson px-1 text-center text-[10px] font-semibold leading-[15px] text-white">{unread}</span>
                  ) : (
                    notifications.some((n) => n.kind === 'error') && <span className="absolute right-2.5 top-1.5 h-1.5 w-1.5 rounded-full bg-danger" />
                  )}
                </button>
              </Tooltip>
              <Tooltip content={mcpLabel} side="right">
                <button onClick={() => setPage('mcp')} aria-label={mcpLabel} className="flex h-7 w-10 items-center justify-center rounded-md hover:bg-elev">
                  <span className={clsx('h-1.5 w-1.5 rounded-full', mcp?.running ? 'bg-ok' : 'bg-danger')} />
                </button>
              </Tooltip>
            </div>
          ) : (
            <div className="mt-2 flex items-center gap-1 border-t border-line pt-2.5 pb-1">
              <button
                onClick={() => setPage('mcp')}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left text-caption text-dim hover:bg-elev hover:text-muted"
                title={mcp?.url}
              >
                <span className={clsx('h-1.5 w-1.5 shrink-0 rounded-full', mcp?.running ? 'bg-ok' : 'bg-danger')} />
                <span className="truncate">{mcpLabel}</span>
              </button>
              <Tooltip content={notifications.length ? `Notifications & errors (${notifications.length})` : 'Notification log'}>
                <button
                  type="button"
                  onClick={() => setNotificationsOpen(true)}
                  aria-label={unread ? `Notifications, ${unread} unread` : 'Notification and error log'}
                  className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim hover:bg-elev hover:text-fg"
                >
                  <Bell size={14} />
                  {unread > 0 ? (
                    <span className="absolute -right-1 -top-1 min-w-[15px] rounded-full bg-crimson px-1 text-center text-[10px] font-semibold leading-[15px] text-white">{unread}</span>
                  ) : (
                    notifications.some((n) => n.kind === 'error') && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-danger" />
                  )}
                </button>
              </Tooltip>
            </div>
          )}
        </div>
      </nav>
        {/* The edge itself: a strip straddling the border that folds the sidebar when clicked. Mouse only; the round button below is the keyboard way in. */}
        <button
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => setFolded(!folded)}
          className={clsx('no-drag absolute -right-1.5 bottom-0 z-20 w-3 cursor-pointer', isMac ? 'top-[52px]' : 'top-9')}
        />
        <div className={clsx('no-drag absolute -right-2.5 z-30 opacity-0 transition-opacity duration-150 group-hover/side:opacity-100 has-[:focus-visible]:opacity-100 motion-reduce:transition-none', isMac ? 'top-[60px]' : 'top-11')}>
          <button
            onClick={() => setFolded(!folded)}
            aria-expanded={!folded}
            aria-label={folded ? 'Expand the sidebar (Ctrl+B)' : 'Collapse the sidebar (Ctrl+B)'}
            className="flex h-5 w-5 items-center justify-center rounded-full border border-line-strong bg-elev-2 text-muted shadow-md shadow-black/40 outline-none transition-[color,background-color,transform] duration-150 ease-out hover:bg-elev hover:text-fg active:scale-[0.8] active:bg-panel active:text-fg active:duration-75 focus-visible:ring-2 focus-visible:ring-crimson motion-reduce:transition-none"
          >
            {folded ? <CaretRight size={11} weight="bold" /> : <CaretLeft size={11} weight="bold" />}
          </button>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Grey strip continuing the sidebar: drags the window and holds the window controls (Windows and Linux).
            The page sits below it on a black canvas with a rounded top-left corner; Chat draws its own canvas on the frame. */}
        <div aria-hidden="true" className="drag h-9 shrink-0" />
        <main className={clsx('min-h-0 min-w-0 flex-1 overflow-hidden', !ownCanvas && 'rounded-tl-xl border-t border-l border-line bg-bg')}>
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

/** On the folded rail, a control's name shows beside it on hover or keyboard focus. */
function Rail({ folded, label, children }: { folded: boolean; label: string; children: React.ReactElement<{ 'aria-label'?: string }> }) {
  return folded ? (
    <Tooltip content={label} side="right">
      {children}
    </Tooltip>
  ) : (
    children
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

function NavItem({
  active,
  onClick,
  onPrefetch,
  label,
  icon,
  folded,
  attention = 0,
  working = false
}: {
  active: boolean
  onClick(): void
  onPrefetch?(): void
  label: string
  icon: React.ReactNode
  folded: boolean
  attention?: number
  working?: boolean
}) {
  return (
    <Rail folded={folded} label={attention > 0 ? `${label} · ${attention} waiting` : label}>
      <button
        onClick={onClick}
        onPointerEnter={onPrefetch}
        onFocus={onPrefetch}
        aria-current={active ? 'page' : undefined}
        aria-label={folded ? label : undefined}
        className={clsx(
          'relative flex h-8 items-center rounded-md text-left text-ui transition-colors',
          folded ? 'w-10 justify-center' : 'w-full gap-2.5 px-2.5',
          active ? 'font-semibold text-fg' : 'font-medium text-muted hover:bg-elev hover:text-fg'
        )}
      >
        {active && <motion.span layoutId="sidebar-pill" transition={NAV_SPRING} aria-hidden="true" className="absolute inset-0 rounded-md bg-elev-2" />}
        {active && <motion.span layoutId="sidebar-indicator" transition={NAV_SPRING} aria-hidden="true" className="absolute -left-2 top-[7px] bottom-[7px] w-0.5 rounded-r bg-crimson" />}
        <span className="relative z-[1] shrink-0">
          {icon}
          {folded && (attention > 0 || working) && (
            <span
              aria-hidden="true"
              className={clsx('absolute -right-1 -top-1 h-2 w-2 rounded-full ring-2 ring-panel', attention > 0 ? 'bg-warn' : 'animate-pulse bg-info')}
            />
          )}
        </span>
        {!folded && <span className="relative z-[1] min-w-0 flex-1 truncate whitespace-nowrap">{label}</span>}
        {!folded && (attention > 0 || working) && (
          <span className="relative z-[1] flex shrink-0 items-center gap-1.5">
            {attention > 0 && (
              <span title={`${attention} waiting for your input`} className="rounded-full bg-warn/15 px-1.5 py-px font-mono text-micro font-semibold text-warn">
                {attention}
              </span>
            )}
            {working && <span title="Running" className="h-1.5 w-1.5 animate-pulse rounded-full bg-info" />}
          </span>
        )}
      </button>
    </Rail>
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
            <button onClick={() => dismiss(t.id)} className="text-dim hover:text-fg">
              <X size={13} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
