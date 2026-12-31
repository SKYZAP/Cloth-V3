import { useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Bell, ChatCircleDots, FolderPlus, MagnifyingGlass, Plus, SidebarSimple, X } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import type { McpStatus } from '@shared/types'
import { openSettings } from '@/lib/settings-place'
import { useApp } from '@/lib/store'
import { useHarness, type LibrarySubPage } from '@/lib/harness'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { ensureThreadsBridge, newChatHere, useThreads } from '@/lib/threads'
import { attentionCountFor, useChatRuntime } from '@/lib/chatRuntime'
import { preloadPage } from '@/lib/preload'
import { LIBRARY_PAGES, SYSTEM_NAV, WORK_NAV, type NavEntry } from '@/lib/nav'
import { ProjectDialogHost } from '@/pages/chat/Projects'
import { ChatList, focusFirstRow } from './chats/ChatList'
import { Logo } from './Logo'
import { Tooltip } from './Tooltip'

const ICON_BUTTON = 'flex items-center justify-center rounded-md text-dim transition-colors hover:bg-tint/[0.06] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line'

export function HarnessSidebar({ mcp }: { mcp: McpStatus | null }) {
  const page = useApp((s) => s.page)
  const setPage = useApp((s) => s.setPage)
  const settingsOpen = useApp((s) => s.settingsOpen)
  const folded = useApp((s) => s.sidebarFolded)
  const setFolded = useApp((s) => s.setSidebarFolded)
  const setPaletteOpen = useApp((s) => s.setPaletteOpen)
  const reconnectTick = useApp((s) => s.reconnectTick)
  const mcpEnabled = useApp((s) => s.settings?.mcpEnabled ?? false)
  const lastLibraryPage = useHarness((s) => s.lastLibraryPage)
  const setLastLibraryPage = useHarness((s) => s.setLastLibraryPage)
  const zenMode = useHarness((s) => s.zenMode)
  const filter = useThreads((s) => s.filter)
  const setFilter = useThreads((s) => s.setFilter)
  const load = useThreads((s) => s.load)
  const loadProjects = useThreads((s) => s.loadProjects)
  const openProjectDialog = useThreads((s) => s.openProjectDialog)
  const onFreshChat = useThreads((s) => !!s.activeId && s.ephemeralIds.includes(s.activeId))
  const working = useChatRuntime((s) => s.runningIds.length > 0)
  const waiting = useChatRuntime((s) => attentionCountFor(s.approvals, s.questions))

  const [filterOpen, setFilterOpen] = useState(false)
  const filterRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useSyncEffect(() => {
    if (LIBRARY_PAGES.includes(page)) setLastLibraryPage(page as LibrarySubPage)
  }, [page, setLastLibraryPage])

  useSyncEffect(() => {
    ensureThreadsBridge()
    void load().catch(warned('loading chats'))
    void loadProjects().catch(warned('loading projects'))
  }, [load, loadProjects])

  useSyncEffect(() => {
    if (reconnectTick > 0) void load().catch(warned('reloading chats'))
  }, [reconnectTick, load])

  const openFilter = () => {
    setFilterOpen(true)
    requestAnimationFrame(() => filterRef.current?.focus())
  }
  const closeFilter = () => {
    setFilter('')
    setFilterOpen(false)
  }

  useWindowKey((e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !e.shiftKey || e.key.toLowerCase() !== 'f') return
    e.preventDefault()
    if (useApp.getState().sidebarFolded) setFolded(false)
    openFilter()
  }, [setFolded])

  const isMac = window.cloth.platform === 'darwin'
  const modKey = isMac ? '⌘' : 'Ctrl+'
  const newChat = () => void newChatHere()

  if (zenMode) return <ProjectDialogHost />

  const nav = (n: NavEntry) => {
    const on = n.matches.includes(page) || (n.page === 'settings' && settingsOpen)
    const to = n.label === 'Library' ? lastLibraryPage : n.page
    return (
      <NavBtn
        key={n.page}
        folded={folded}
        active={on}
        label={n.label}
        alert={n.page === 'settings' && mcpEnabled && mcp && !mcp.running ? 'Other apps can’t reach Cloth: its server isn’t running' : undefined}
        icon={<n.icon size={16} weight={on ? 'fill' : 'regular'} />}
        onClick={() => setPage(to)}
        onPrefetch={() => preloadPage(to)}
      />
    )
  }

  return (
    <div className="relative flex shrink-0">
      <nav
        aria-label="Pages"
        data-sidebar
        className={clsx('atelier-pane flex shrink-0 flex-col overflow-hidden bg-panel transition-[width] duration-200 ease-out motion-reduce:transition-none', folded ? 'w-14' : 'w-[264px]')}
      >
        <div className={clsx('drag shrink-0', isMac ? 'h-7' : 'h-1')} aria-hidden="true" />
        <div className={clsx('no-drag flex h-10 shrink-0 items-center gap-2', folded ? 'justify-center px-2' : 'justify-between pl-4 pr-2')}>
          {folded ? (
            <Tooltip content={`Expand sidebar (${modKey}B)`} side="right">
              <button type="button" onClick={() => setFolded(false)} aria-label="Expand sidebar" className={clsx(ICON_BUTTON, 'h-8 w-8')}>
                <Logo size={20} />
              </button>
            </Tooltip>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setPage('chat')}
                className="flex min-w-0 items-center gap-2 rounded-md py-1 pr-1.5 text-left outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-crimson-line"
              >
                <Logo size={20} />
                <span className="truncate text-body font-semibold tracking-tight text-fg">Cloth</span>
              </button>
              <div className="flex items-center gap-0.5">
                <Tooltip content={`Quick jump (${modKey}K)`}>
                  <button type="button" onClick={() => setPaletteOpen(true)} aria-label={`Quick jump (${modKey}K)`} className={clsx(ICON_BUTTON, 'h-8 w-8')}>
                    <MagnifyingGlass size={16} />
                  </button>
                </Tooltip>
                <Tooltip content={`Collapse sidebar (${modKey}B)`}>
                  <button type="button" onClick={() => setFolded(true)} aria-label={`Collapse sidebar (${modKey}B)`} className={clsx(ICON_BUTTON, 'h-8 w-8')}>
                    <SidebarSimple size={16} />
                  </button>
                </Tooltip>
              </div>
            </>
          )}
        </div>

        <div className="mx-2 shrink-0 space-y-0.5 border-b border-line pb-2 pt-1">
          <NavBtn folded={folded} active={page === 'chat' && onFreshChat} label="New chat" ariaLabel="New chat" kbd={`${modKey}N`} icon={<Plus size={16} />} onClick={newChat} />
          {folded && (
            <NavBtn
              folded={folded}
              active={page === 'chat' && !onFreshChat}
              label="Chats"
              ariaLabel="Chat"
              attention={waiting}
              working={working}
              icon={<ChatCircleDots size={16} weight={page === 'chat' ? 'fill' : 'regular'} />}
              onClick={() => setPage('chat')}
            />
          )}
          {WORK_NAV.map(nav)}
        </div>

        {folded ? (
          <div className="flex-1" />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex shrink-0 items-center justify-between gap-2 pl-4 pr-2 pt-1">
              <h2 className="text-caption font-semibold text-muted">Chats</h2>
              <div className="flex items-center gap-0.5">
                <Tooltip content={`Filter chats (${isMac ? '⌘⇧F' : 'Ctrl+Shift+F'})`}>
                  <button
                    type="button"
                    onClick={() => (filterOpen || filter ? closeFilter() : openFilter())}
                    aria-label="Filter chats"
                    aria-pressed={filterOpen || !!filter}
                    className={clsx(ICON_BUTTON, 'h-8 w-8', (filterOpen || filter) && 'bg-tint/[0.08] text-fg')}
                  >
                    <MagnifyingGlass size={15} />
                  </button>
                </Tooltip>
                <Tooltip content="New project">
                  <button type="button" onClick={() => openProjectDialog(null)} aria-label="New project" className={clsx(ICON_BUTTON, 'h-8 w-8')}>
                    <FolderPlus size={16} />
                  </button>
                </Tooltip>
                <Tooltip content={`New chat (${modKey}N)`}>
                  <button type="button" onClick={newChat} aria-label="New chat" className={clsx(ICON_BUTTON, 'h-8 w-8')}>
                    <Plus size={16} />
                  </button>
                </Tooltip>
              </div>
            </div>

            {(filterOpen || filter) && (
              <div className="relative mx-2 mb-1.5 mt-0.5 shrink-0">
                <MagnifyingGlass size={13} className="pointer-events-none absolute left-2.5 top-2.5 text-dim" />
                <input
                  ref={filterRef}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      closeFilter()
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      focusFirstRow(listRef.current)
                    }
                  }}
                  placeholder="Filter chats"
                  aria-label="Filter chats"
                  spellCheck={false}
                  className="h-8 w-full rounded-lg border border-line-strong bg-bg pl-8 pr-8 text-ui text-fg outline-none placeholder:text-dim focus:border-tint/40"
                />
                <button type="button" onClick={closeFilter} aria-label="Clear filter" className={clsx(ICON_BUTTON, 'absolute right-1 top-1 h-6 w-6')}>
                  <X size={12} />
                </button>
              </div>
            )}

            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 [scrollbar-gutter:stable]">
              <ChatList />
            </div>
          </div>
        )}

        <div className="mx-2 shrink-0 space-y-0.5 border-t border-line pb-1 pt-2">
          {SYSTEM_NAV.map(nav)}
          <div className={clsx('flex items-center', folded ? 'flex-col-reverse gap-1' : 'justify-between pt-0.5')}>
            <BackgroundStatus folded={folded} />
            <Notifier folded={folded} />
          </div>
        </div>
      </nav>
      <ProjectDialogHost />
    </div>
  )
}

function BackgroundStatus({ folded }: { folded: boolean }) {
  const keep = useApp((s) => s.settings?.keepRunning)
  if (keep === undefined) return <span />
  const label = keep ? 'On in background' : 'Stops when closed'
  const detail = keep ? 'Cloth keeps working after you close this window' : 'Chats and automations stop when you close this window'
  return (
    <Tooltip content={folded ? `${label}. ${detail}` : detail} side={folded ? 'right' : 'top'}>
      <button
        type="button"
        onClick={() => openSettings('keepRunning')}
        aria-label={`${label}. ${detail}. Open Settings`}
        className={clsx('flex h-8 min-w-0 items-center gap-2 rounded-md text-caption text-muted transition-colors hover:bg-tint/[0.05] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line', folded ? 'w-10 justify-center' : 'px-3')}
      >
        <span aria-hidden="true" className={clsx('h-[7px] w-[7px] shrink-0 rounded-full', keep ? 'bg-ok' : 'bg-dim')} />
        {!folded && <span className="truncate">{label}</span>}
      </button>
    </Tooltip>
  )
}

function Notifier({ folded }: { folded: boolean }) {
  const open = useApp((s) => s.setNotificationsOpen)
  const unread = useApp((s) => s.unread)
  const failed = useApp((s) => s.notifications.some((n) => n.kind === 'error'))
  const waiting = useChatRuntime((s) => attentionCountFor(s.approvals, s.questions))
  const count = waiting + unread
  return (
    <Tooltip content={waiting ? `Notifications (${waiting} need you)` : 'Notifications'} side={folded ? 'right' : 'top'}>
      <button type="button" onClick={() => open(true)} aria-label={count ? `Notifications, ${count} new` : 'Notifications'} className={clsx(ICON_BUTTON, 'relative h-8 shrink-0', folded ? 'w-10' : 'w-8')}>
        <Bell size={16} />
        {count > 0 ? (
          <span className={clsx('absolute right-0 top-0 min-w-4 rounded-full px-1 text-center text-micro font-semibold leading-4 tabular-nums', waiting ? 'bg-warn text-bg' : 'bg-crimson text-white')}>{count}</span>
        ) : (
          failed && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-danger" />
        )}
      </button>
    </Tooltip>
  )
}

function NavBtn({
  folded,
  active,
  label,
  ariaLabel,
  icon,
  kbd,
  alert,
  attention = 0,
  working = false,
  onClick,
  onPrefetch
}: {
  folded: boolean
  active: boolean
  label: string
  ariaLabel?: string
  icon: ReactNode
  kbd?: string
  alert?: string
  attention?: number
  working?: boolean
  onClick(): void
  onPrefetch?(): void
}) {
  const btn = (
    <button
      type="button"
      onClick={onClick}
      onPointerEnter={onPrefetch}
      onFocus={onPrefetch}
      aria-current={active ? 'page' : undefined}
      aria-label={folded ? (ariaLabel ?? label) : ariaLabel}
      className={clsx(
        'relative flex h-8 items-center rounded-md text-left text-ui transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
        folded ? 'w-10 justify-center' : 'w-full gap-2.5 px-2.5 font-medium',
        active ? 'bg-tint/[0.09] text-fg' : 'text-muted hover:bg-tint/[0.05] hover:text-fg'
      )}
    >
      <span className="relative shrink-0">
        {icon}
        {folded && (attention > 0 || working) && (
          <span
            aria-hidden="true"
            className={clsx('absolute -right-1 -top-1 h-2 w-2 rounded-full ring-2 ring-panel', attention > 0 ? 'bg-warn' : 'animate-pulse bg-info')}
          />
        )}
      </span>
      {!folded && <span className="min-w-0 flex-1 truncate">{label}</span>}
      {!folded && (
        <span className="flex shrink-0 items-center gap-1.5">
          {alert && <span role="img" aria-label={alert} title={alert} className="h-1.5 w-1.5 rounded-full bg-danger" />}
          {kbd && <kbd className="text-caption text-dim">{kbd}</kbd>}
        </span>
      )}
    </button>
  )
  return folded ? (
    <Tooltip content={kbd ? `${label} (${kbd})` : label} side="right">
      {btn}
    </Tooltip>
  ) : (
    btn
  )
}
