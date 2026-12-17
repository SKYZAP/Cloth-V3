import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import {
  Archive,
  ArrowCounterClockwise,
  ArrowElbowDownRight,
  Bell,
  Books,
  CaretRight,
  ChatCircleDots,
  ClockCountdown,
  Cpu,
  Export,
  FlowArrow,
  FolderPlus,
  FolderSimple,
  GearSix,
  Kanban,
  MagnifyingGlass,
  PencilSimple,
  PlugsConnected,
  Plus,
  SidebarSimple,
  Sparkle,
  Trash,
  Tray,
  X
} from '@phosphor-icons/react'
import type { ChatSession, McpStatus, Project } from '@shared/types'
import { ordered } from '@shared/chat-order'
import { useApp, type Page } from '@/lib/store'
import { useHarness, type LibrarySubPage } from '@/lib/harness'
import { ensureThreadsBridge, LOOSE_GROUP, useThreads } from '@/lib/threads'
import { attentionCountFor, useChatRuntime } from '@/lib/chatRuntime'
import { preloadPage } from '@/lib/preload'
import { Logo } from './Logo'
import { Tooltip } from './Tooltip'
import { ContextMenu, type MenuEntry } from './ContextMenu'
import { ChatsHeader, ProjectDialog, ProjectHeader } from '@/pages/chat/Projects'

const LIBRARY_PAGES: readonly Page[] = ['agents', 'knowledge', 'memories', 'swatches', 'design']
const MODEL_PAGES: readonly Page[] = ['providers', 'run', 'arena', 'evals']
const EXT_PAGES: readonly Page[] = ['mcp', 'tools']
const SETTINGS_PAGES: readonly Page[] = ['settings', 'dashboard']

const SPRING_ACCORDION = { type: 'spring' as const, stiffness: 420, damping: 38 }

interface HarnessSidebarProps {
  mcp: McpStatus | null
  onPrefetchChat?(sessionId: string): void
}

/**
 * Single unified 256px Codex / Claude Code / Cursor Agent sidebar.
 * Eliminates the old 496px double-sidebar by placing Projects & Threads right in the primary nav rail.
 */
export function HarnessSidebar({ mcp, onPrefetchChat }: HarnessSidebarProps) {
  const page = useApp((s) => s.page)
  const setPage = useApp((s) => s.setPage)
  const folded = useApp((s) => s.sidebarFolded)
  const setFolded = useApp((s) => s.setSidebarFolded)
  const setPaletteOpen = useApp((s) => s.setPaletteOpen)
  const setNotificationsOpen = useApp((s) => s.setNotificationsOpen)
  const notifications = useApp((s) => s.notifications)
  const unread = useApp((s) => s.unread)
  const providers = useApp((s) => s.providers)
  const reconnectTick = useApp((s) => s.reconnectTick)

  const lastLibraryPage = useHarness((s) => s.lastLibraryPage)
  const setLastLibraryPage = useHarness((s) => s.setLastLibraryPage)
  const gitChanges = useHarness((s) => s.gitChanges)
  const zenMode = useHarness((s) => s.zenMode)

  const sessions = useThreads((s) => s.sessions)
  const projects = useThreads((s) => s.projects)
  const loaded = useThreads((s) => s.loaded)
  const activeId = useThreads((s) => s.activeId)
  const filter = useThreads((s) => s.filter)
  const collapsedArr = useThreads((s) => s.collapsed)
  const archivedOpen = useThreads((s) => s.archivedOpen)
  const projectDialog = useThreads((s) => s.projectDialog)

  const load = useThreads((s) => s.load)
  const loadProjects = useThreads((s) => s.loadProjects)
  const setActiveId = useThreads((s) => s.setActiveId)
  const setFilter = useThreads((s) => s.setFilter)
  const setCollapsed = useThreads((s) => s.setCollapsed)
  const setArchivedOpen = useThreads((s) => s.setArchivedOpen)
  const openProjectDialog = useThreads((s) => s.openProjectDialog)
  const closeProjectDialog = useThreads((s) => s.closeProjectDialog)
  const create = useThreads((s) => s.create)
  const rename = useThreads((s) => s.rename)
  const archive = useThreads((s) => s.archive)
  const remove = useThreads((s) => s.remove)
  const destroy = useThreads((s) => s.destroy)
  const moveTo = useThreads((s) => s.moveTo)
  const saveOrder = useThreads((s) => s.saveOrder)
  const exportChats = useThreads((s) => s.exportChats)

  const runningIds = useChatRuntime((s) => s.runningIds)
  const running = useMemo(() => new Set(runningIds), [runningIds])
  const approvals = useChatRuntime((s) => s.approvals)
  const questions = useChatRuntime((s) => s.questions)
  const totalAttention = attentionCountFor(approvals, questions)

  const [filterOpen, setFilterOpen] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; entries: MenuEntry[]; label: string } | null>(null)
  const filterRef = useRef<HTMLInputElement>(null)

  // Remember the last Library sub-page visited so clicking "Library" returns there.
  useEffect(() => {
    if (LIBRARY_PAGES.includes(page)) setLastLibraryPage(page as LibrarySubPage)
  }, [page, setLastLibraryPage])

  useEffect(() => {
    ensureThreadsBridge()
    void load().catch(() => undefined)
    void loadProjects().catch(() => undefined)
  }, [load, loadProjects])

  useEffect(() => {
    if (reconnectTick > 0) void load().catch(() => undefined)
  }, [reconnectTick, load])

  // Global Ctrl+Shift+F focuses the sidebar thread filter.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      if (e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        if (useApp.getState().sidebarFolded) setFolded(false)
        setFilterOpen(true)
        requestAnimationFrame(() => filterRef.current?.focus())
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setFolded])

  const collapsed = useMemo(() => new Set(collapsedArr), [collapsedArr])
  const known = useMemo(() => new Set(projects.map((p) => p.id)), [projects])
  const active = useMemo(() => sessions.find((s) => s.id === activeId) ?? null, [sessions, activeId])

  const q = filter.trim().toLowerCase()
  const shown = useMemo(
    () => sessions.filter((s) => !q || s.title.toLowerCase().includes(q) || !!s.preview?.toLowerCase().includes(q)),
    [sessions, q]
  )
  const listed = useMemo(() => shown.filter((s) => !s.archivedAt), [shown])
  const archivedChats = useMemo(() => shown.filter((s) => !!s.archivedAt), [shown])

  const { live, jobsOf } = useMemo(() => {
    const listedIds = new Set(listed.map((s) => s.id))
    const map = new Map<string, ChatSession[]>()
    const top: ChatSession[] = []
    for (const s of listed) {
      const parentId = s.origin?.kind === 'job' && listedIds.has(s.origin.parentId) ? s.origin.parentId : null
      if (parentId) {
        const arr = map.get(parentId) ?? []
        arr.push(s)
        map.set(parentId, arr)
      } else {
        top.push(s)
      }
    }
    return { live: top, jobsOf: map }
  }, [listed])

  const groupOf = (c: ChatSession) => (c.projectId && known.has(c.projectId) ? c.projectId : LOOSE_GROUP)
  const loose = useMemo(() => ordered(live.filter((s) => !s.projectId || !known.has(s.projectId))), [live, known])

  // Drag-and-drop thread reordering & moving across projects.
  type Drop = { group: string; before?: string; after?: string }
  const [drag, setDrag] = useState<{ id: string; title: string; x: number; y: number; target: Drop | null } | null>(null)
  const dragged = useRef(false)

  const dropChat = async (c: ChatSession, t: Drop) => {
    let moved: ChatSession | null = c
    if (t.group !== groupOf(c)) moved = await moveTo(c, t.group === LOOSE_GROUP ? null : t.group)
    const at = t.before ?? t.after
    if (!moved || !at) return
    const list = ordered(live.filter((x) => groupOf(x) === t.group && x.id !== c.id))
    const i = list.findIndex((x) => x.id === at)
    if (i < 0) return
    list.splice(t.after ? i + 1 : i, 0, moved)
    await saveOrder(list.map((x) => x.id))
  }

  const startDrag = (e: PointerEvent, c: ChatSession) => {
    if (e.button !== 0 || c.archivedAt || renaming === c.id || q) return
    const x0 = e.clientX
    const y0 = e.clientY
    let on = false
    let target: Drop | null = null
    const find = (x: number, y: number): Drop | null => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null
      const head = el?.closest<HTMLElement>('[data-drop-group]')
      if (head?.dataset.dropGroup) return head.dataset.dropGroup === groupOf(c) ? null : { group: head.dataset.dropGroup }
      const r = el?.closest<HTMLElement>('[data-chat-row]')
      if (!r?.dataset.group || r.dataset.chatRow === c.id) return null
      const b = r.getBoundingClientRect()
      return y < b.top + b.height / 2 ? { group: r.dataset.group, before: r.dataset.chatRow } : { group: r.dataset.group, after: r.dataset.chatRow }
    }
    let rafId = 0
    let lastX = x0
    let lastY = y0
    const flushDrag = () => {
      rafId = 0
      target = find(lastX, lastY)
      setDrag({ id: c.id, title: c.title, x: lastX, y: lastY, target })
    }
    const move = (ev: globalThis.PointerEvent) => {
      if (!on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return
      on = true
      lastX = ev.clientX
      lastY = ev.clientY
      if (!rafId) rafId = requestAnimationFrame(flushDrag)
    }
    const end = (drop: boolean) => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key, true)
      setDrag(null)
      if (!on) return
      dragged.current = true
      setTimeout(() => (dragged.current = false), 0)
      if (drop && target) void dropChat(c, target)
    }
    const up = () => end(true)
    const cancel = () => end(false)
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      end(false)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key, true)
  }

  const openMenu = (at: { x: number; y: number }, entries: MenuEntry[], label: string) => setMenu({ at, entries, label })
  const chatEntries = (c: ChatSession): MenuEntry[] => {
    const here = groupOf(c) === LOOSE_GROUP ? null : groupOf(c)
    return [
      { kind: 'item', label: 'Rename', icon: <PencilSimple size={15} />, run: () => setRenaming(c.id) },
      {
        kind: 'sub',
        label: 'Move to project',
        icon: <FolderSimple size={15} />,
        entries: [...projects, null].map(
          (p): MenuEntry => ({
            kind: 'item',
            label: p?.name ?? 'No project',
            icon: p ? <FolderSimple size={15} weight="fill" style={{ color: p.color }} /> : <X size={13} />,
            checked: (p?.id ?? null) === here,
            run: () => void ((p?.id ?? null) !== here && moveTo(c, p?.id ?? null))
          })
        )
      },
      c.archivedAt
        ? { kind: 'item', label: 'Unarchive', icon: <ArrowCounterClockwise size={15} />, run: () => void archive(c.id, false) }
        : { kind: 'item', label: 'Archive', icon: <Archive size={15} />, hint: c.id === activeId ? '⌘E' : undefined, run: () => void archive(c.id, true) },
      { kind: 'item', label: 'Export thread…', icon: <Export size={15} />, run: () => void exportChats([c.id], c.title) },
      { kind: 'sep' },
      {
        kind: 'confirm',
        label: 'Delete…',
        icon: <Trash size={15} />,
        question: `“${c.title}” and its messages are deleted. This can’t be undone.`,
        confirmLabel: 'Delete thread',
        run: () => void destroy(c.id)
      }
    ]
  }

  const groupMenu = (e: MouseEvent, group: string, chats: ChatSession[]) => {
    e.preventDefault()
    const p = projects.find((x) => x.id === group)
    const placed = chats.filter((c) => c.sortOrder !== null && c.sortOrder !== undefined)
    openMenu(
      { x: e.clientX, y: e.clientY },
      [
        { kind: 'item', label: p ? 'New chat in this project' : 'New chat', icon: <Plus size={15} />, run: () => void create(p?.id ?? null) },
        ...(p ? [{ kind: 'item', label: 'Edit project', icon: <PencilSimple size={15} />, run: () => openProjectDialog(p) } as MenuEntry] : []),
        ...(chats.length
          ? [
              {
                kind: 'item',
                label: chats.length === 1 ? 'Export thread…' : `Export ${chats.length} threads…`,
                icon: <Export size={15} />,
                run: () => void exportChats(chats.map((c) => c.id), p?.name ?? 'Threads')
              } as MenuEntry
            ]
          : []),
        ...(placed.length ? [{ kind: 'sep' } as MenuEntry, { kind: 'item', label: 'Sort by date', icon: <ClockCountdown size={15} />, run: () => void saveOrder([], placed.map((c) => c.id)) } as MenuEntry] : [])
      ],
      p?.name ?? 'Threads'
    )
  }

  const renderThreadRow = (s: ChatSession, nested: boolean, job = false) => {
    const isCurrent = page === 'chat' && s.id === activeId
    const archived = !!s.archivedAt
    const project = archived && s.projectId ? projects.find((p) => p.id === s.projectId) : undefined
    const drop = drag?.target && (drag.target.before === s.id ? 'before' : drag.target.after === s.id ? 'after' : null)
    const attn = attentionCountFor(approvals, questions, s.id)
    const changeCount = gitChanges[s.id] ?? 0

    if (renaming === s.id) {
      return (
        <div key={s.id} className={clsx('my-px flex h-8 items-center pr-1', nested ? 'pl-6' : 'pl-2')}>
          <input
            autoFocus
            aria-label="Thread title"
            defaultValue={s.title}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => {
              setRenaming(null)
              void rename(s, e.currentTarget.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                e.preventDefault()
                setRenaming(null)
              }
            }}
            className="h-7 min-w-0 flex-1 rounded-md border border-crimson-line bg-bg px-2 text-ui text-fg outline-none"
          />
        </div>
      )
    }

    return (
      <div
        key={s.id}
        role="button"
        tabIndex={0}
        aria-current={isCurrent ? 'page' : undefined}
        aria-haspopup="menu"
        title={s.title}
        data-chat-row={archived || job ? undefined : s.id}
        data-group={archived || job ? undefined : groupOf(s)}
        onClick={() => !dragged.current && setActiveId(s.id, { openPage: true, mobileOpen: true })}
        onPointerEnter={() => onPrefetchChat?.(s.id)}
        onFocus={() => onPrefetchChat?.(s.id)}
        onPointerDown={(e) => !job && startDrag(e, s)}
        onContextMenu={(e) => {
          e.preventDefault()
          openMenu({ x: e.clientX, y: e.clientY }, chatEntries(s), s.title)
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setActiveId(s.id, { openPage: true, mobileOpen: true })
          }
          if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
            e.preventDefault()
            const b = e.currentTarget.getBoundingClientRect()
            openMenu({ x: b.left + 24, y: b.bottom + 2 }, chatEntries(s), s.title)
          }
          if (e.key === 'F2') {
            e.preventDefault()
            setRenaming(s.id)
          }
        }}
        className={clsx(
          'group relative my-px flex h-8 cursor-default select-none items-center gap-1.5 rounded-md pr-2 outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-crimson-line',
          job ? (nested ? 'pl-10' : 'pl-6') : nested ? 'pl-6' : 'pl-2.5',
          drag?.id === s.id && 'opacity-35',
          isCurrent ? 'bg-white/[0.09] font-medium text-fg' : 'text-dim hover:bg-white/[0.04] hover:text-fg'
        )}
      >
        {drop && (
          <span
            aria-hidden="true"
            className={clsx('pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-crimson-hi', drop === 'before' ? '-top-px' : '-bottom-px')}
          />
        )}
        {job && <ArrowElbowDownRight size={12} aria-label="Background job" className="-ml-1 shrink-0 text-dim" />}
        {attn > 0 ? (
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" title={`${attn} waiting for your reply`} />
        ) : running.has(s.id) ? (
          <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-info motion-reduce:animate-none" title="Running" />
        ) : null}
        <span className={clsx('min-w-0 flex-1 truncate text-ui', archived && !isCurrent && 'text-dim')}>
          {s.title}
          {project && <span className="text-dim"> · {project.name}</span>}
        </span>
        {attn > 0 ? (
          <span
            title={`${attn} waiting for your reply`}
            className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-warn/15 px-1 font-mono text-[10px] font-semibold tabular-nums text-warn group-hover:hidden"
          >
            {attn}
          </span>
        ) : changeCount > 0 ? (
          <span
            title={`${changeCount} uncommitted change${changeCount === 1 ? '' : 's'}`}
            className="shrink-0 font-mono text-micro tabular-nums text-ok group-hover:hidden"
          >
            ±{changeCount}
          </span>
        ) : null}
        {archived ? (
          <span className="hidden items-center gap-0.5 group-focus-within:flex group-hover:flex">
            <RowAction label="Unarchive" onClick={() => void archive(s.id, false)}>
              <ArrowCounterClockwise size={13} />
            </RowAction>
            <RowAction label="Delete thread" danger onClick={() => void remove(s.id)}>
              <Trash size={13} />
            </RowAction>
          </span>
        ) : (
          <span className="hidden items-center group-focus-within:flex group-hover:flex">
            <RowAction label="Archive thread (⌘E)" onClick={() => void archive(s.id, true)}>
              <Archive size={13} />
            </RowAction>
          </span>
        )}
      </div>
    )
  }

  const renderThreadTree = (s: ChatSession, nested: boolean) => (
    <Fragment key={s.id}>
      {renderThreadRow(s, nested)}
      {(jobsOf.get(s.id) ?? []).map((j) => renderThreadRow(j, nested, true))}
    </Fragment>
  )

  const isMac = window.cloth.platform === 'darwin'
  const modKey = isMac ? '⌘' : 'Ctrl+'
  const hasEnabledProvider = providers.some((p) => p.enabled)
  const mcpLabel = mcp ? (mcp.running ? `MCP connected · port ${mcp.port}` : 'MCP server offline') : 'Starting MCP…'

  if (zenMode) return null

  return (
    <div className="group/side relative flex shrink-0">
      <nav
        aria-label="Pages"
        className={clsx(
          'atelier-pane flex shrink-0 flex-col overflow-hidden bg-panel transition-[width] duration-200 ease-out motion-reduce:transition-none',
          folded ? 'w-14' : 'w-[238px]'
        )}
      >
        {/* Top drag clearance & brand / quick actions */}
        <div className={clsx('drag shrink-0', isMac ? 'h-7' : 'h-1')} aria-hidden="true" />
        <div className={clsx('no-drag flex h-10 shrink-0 items-center gap-2', folded ? 'justify-center px-2' : 'justify-between px-3')}>
          {folded ? (
            <Tooltip content="Expand sidebar (⌘B)" side="right">
              <button
                type="button"
                onClick={() => setFolded(false)}
                aria-label="Expand sidebar"
                className="flex h-8 w-8 items-center justify-center rounded-md text-fg transition-colors hover:bg-elev focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
              >
                <Logo size={18} />
              </button>
            </Tooltip>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setPage('chat')}
                className="flex min-w-0 items-center gap-2 rounded-md py-1 pr-1.5 text-left outline-none transition-colors hover:opacity-90 focus-visible:ring-2 focus-visible:ring-crimson-line"
              >
                <Logo size={18} />
                <span className="truncate text-[14px] font-semibold tracking-tight text-fg">Cloth</span>
              </button>
              <div className="flex items-center gap-0.5">
                <Tooltip content={`Quick jump (${modKey}K)`}>
                  <button
                    type="button"
                    onClick={() => setPaletteOpen(true)}
                    aria-label={`Quick jump (${modKey}K)`}
                    className="flex h-7 w-7 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
                  >
                    <MagnifyingGlass size={15} />
                  </button>
                </Tooltip>
                <Tooltip content={`Collapse sidebar (${modKey}B)`}>
                  <button
                    type="button"
                    onClick={() => setFolded(true)}
                    aria-label={`Collapse sidebar (${modKey}B)`}
                    className="flex h-7 w-7 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
                  >
                    <SidebarSimple size={15} />
                  </button>
                </Tooltip>
              </div>
            </>
          )}
        </div>

        {/* Top Harness Actions (Codex / Claude Code pattern: New thread, Inbox, Automations, Skills, Boards) */}
        <div className="shrink-0 space-y-0.5 border-b border-line px-2 pb-2 pt-1">
          <NavBtn
            folded={folded}
            active={false}
            label="New chat"
            ariaLabel="New chat"
            kbd={`${modKey}N`}
            icon={<Plus size={16} weight="bold" />}
            onClick={() => void create(active?.projectId ?? null)}
          />
          <NavBtn
            folded={folded}
            active={page === 'inbox'}
            label="Inbox"
            ariaLabel="Inbox"
            attention={totalAttention}
            icon={<Tray size={16} weight={page === 'inbox' ? 'fill' : 'regular'} />}
            onClick={() => setPage('inbox')}
            onPrefetch={() => preloadPage('inbox')}
          />
          {folded && (
            <NavBtn
              folded={folded}
              active={page === 'chat'}
              label="Threads"
              ariaLabel="Chat"
              attention={totalAttention}
              working={runningIds.length > 0}
              icon={<ChatCircleDots size={16} weight={page === 'chat' ? 'fill' : 'regular'} />}
              onClick={() => setPage('chat')}
            />
          )}
          <NavBtn
            folded={folded}
            active={page === 'workflows'}
            label="Automations"
            icon={<FlowArrow size={16} weight={page === 'workflows' ? 'fill' : 'regular'} />}
            onClick={() => setPage('workflows')}
            onPrefetch={() => preloadPage('workflows')}
          />
          <NavBtn
            folded={folded}
            active={page === 'skills'}
            label="Skills"
            icon={<Sparkle size={16} weight={page === 'skills' ? 'fill' : 'regular'} />}
            onClick={() => setPage('skills')}
            onPrefetch={() => preloadPage('skills')}
          />
          <NavBtn
            folded={folded}
            active={page === 'boards'}
            label="Boards"
            icon={<Kanban size={16} weight={page === 'boards' ? 'fill' : 'regular'} />}
            onClick={() => setPage('boards')}
            onPrefetch={() => preloadPage('boards')}
          />
        </div>

        {/* Projects & Threads Hero List */}
        {!folded ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-1 pt-2.5">
              <span className="text-caption font-medium text-dim">Projects &amp; threads</span>
              <div className="flex items-center gap-0.5">
                <Tooltip content="Filter threads (Ctrl+Shift+F)">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !filterOpen
                      setFilterOpen(next)
                      if (next) requestAnimationFrame(() => filterRef.current?.focus())
                      else setFilter('')
                    }}
                    aria-label="Filter chats"
                    aria-pressed={filterOpen}
                    className={clsx(
                      'flex h-6 w-6 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                      filterOpen || filter ? 'bg-elev-2 text-fg' : 'text-dim hover:bg-elev hover:text-fg'
                    )}
                  >
                    <MagnifyingGlass size={13} />
                  </button>
                </Tooltip>
                <Tooltip content="New project">
                  <button
                    type="button"
                    onClick={() => openProjectDialog(null)}
                    aria-label="New project"
                    className="flex h-6 w-6 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
                  >
                    <FolderPlus size={14} />
                  </button>
                </Tooltip>
              </div>
            </div>

            {(filterOpen || filter) && (
              <div className="shrink-0 px-2 pb-1.5">
                <div className="relative">
                  <MagnifyingGlass size={12} className="pointer-events-none absolute left-2 top-2 text-dim" />
                  <input
                    ref={filterRef}
                    type="search"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setFilter('')
                        setFilterOpen(false)
                        e.currentTarget.blur()
                      }
                    }}
                    placeholder="Filter threads…"
                    aria-label="Filter chats"
                    className="h-7 w-full rounded-md border border-line bg-bg pl-7 pr-2 text-caption text-fg outline-none placeholder:text-dim focus:border-crimson-line"
                  />
                </div>
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
              {projects.map((p) => {
                const chats = ordered(live.filter((s) => s.projectId === p.id))
                if (filter && !chats.length) return null
                const isCollapsed = !filter && chats.length > 0 && collapsed.has(p.id)
                return (
                  <div key={p.id} className="mb-1">
                    <div
                      data-drop-group={p.id}
                      onContextMenu={(e) => groupMenu(e, p.id, chats)}
                      className={clsx(
                        'rounded-md',
                        drag?.target && !drag.target.before && !drag.target.after && drag.target.group === p.id && 'bg-crimson/10 shadow-[inset_0_0_0_1px_var(--color-crimson-line)]'
                      )}
                    >
                      <ProjectHeader
                        project={p}
                        count={chats.length}
                        collapsed={isCollapsed}
                        running={chats.some((s) => running.has(s.id))}
                        onToggle={chats.length ? () => setCollapsed(p.id) : undefined}
                        onNewChat={() => void create(p.id)}
                        onEdit={() => openProjectDialog(p)}
                      />
                    </div>
                    <AnimatePresence initial={false}>
                      {!isCollapsed && (
                        <motion.div
                          key="chats"
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={SPRING_ACCORDION}
                          className="overflow-hidden"
                        >
                          {chats.map((s) => renderThreadTree(s, true))}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )
              })}

              {projects.length > 0 && loose.length > 0 ? (
                <div className="mb-1">
                  <div
                    data-drop-group={LOOSE_GROUP}
                    onContextMenu={(e) => groupMenu(e, LOOSE_GROUP, loose)}
                    className={clsx(
                      'rounded-md',
                      drag?.target && !drag.target.before && !drag.target.after && drag.target.group === LOOSE_GROUP && 'bg-crimson/10 shadow-[inset_0_0_0_1px_var(--color-crimson-line)]'
                    )}
                  >
                    <ChatsHeader
                      count={loose.length}
                      collapsed={!filter && collapsed.has(LOOSE_GROUP)}
                      running={loose.some((s) => running.has(s.id))}
                      onToggle={() => setCollapsed(LOOSE_GROUP)}
                      onNewChat={() => void create(null)}
                    />
                  </div>
                  <AnimatePresence initial={false}>
                    {!(!filter && collapsed.has(LOOSE_GROUP)) && (
                      <motion.div
                        key="loose"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={SPRING_ACCORDION}
                        className="overflow-hidden"
                      >
                        {loose.map((s) => renderThreadTree(s, true))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              ) : (
                loose.map((s) => renderThreadTree(s, false))
              )}

              {archivedChats.length > 0 && (
                <div className="mt-2 border-t border-line pt-1.5">
                  <button
                    type="button"
                    onClick={() => setArchivedOpen(!archivedOpen)}
                    aria-expanded={!!filter || archivedOpen}
                    className="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-caption font-medium text-dim transition-colors hover:bg-elev hover:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
                  >
                    <CaretRight size={11} className={clsx('shrink-0 transition-transform', (filter || archivedOpen) && 'rotate-90')} />
                    <Archive size={13} className="shrink-0" />
                    <span className="flex-1">Archived</span>
                    <span className="font-mono text-micro tabular-nums">{archivedChats.length}</span>
                  </button>
                  <AnimatePresence initial={false}>
                    {(!!filter || archivedOpen) && (
                      <motion.div
                        key="archived"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={SPRING_ACCORDION}
                        className="overflow-hidden"
                      >
                        {archivedChats.map((s) => renderThreadRow(s, false))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {loaded && !sessions.length && !projects.length && (
                <div className="px-3 py-6 text-center text-caption text-dim">
                  No threads yet. Press <span className="font-mono">{modKey}N</span> to start one.
                </div>
              )}
              {q && !listed.length && !archivedChats.length && (
                <div className="px-3 py-4 text-center text-caption text-dim">No threads match “{filter.trim()}”.</div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1" />
        )}

        {/* Quiet Bottom Utility Footer (Models, Library, Extensions, Settings + Notifications) */}
        <div className="shrink-0 space-y-0.5 border-t border-line px-2 py-2">
          <NavBtn
            folded={folded}
            active={MODEL_PAGES.includes(page)}
            label="Models"
            dot={hasEnabledProvider ? 'ok' : undefined}
            icon={<Cpu size={16} weight={MODEL_PAGES.includes(page) ? 'fill' : 'regular'} />}
            onClick={() => setPage('providers')}
            onPrefetch={() => preloadPage('providers')}
          />
          <NavBtn
            folded={folded}
            active={LIBRARY_PAGES.includes(page)}
            label="Library"
            icon={<Books size={16} weight={LIBRARY_PAGES.includes(page) ? 'fill' : 'regular'} />}
            onClick={() => setPage(lastLibraryPage)}
            onPrefetch={() => preloadPage(lastLibraryPage)}
          />
          <NavBtn
            folded={folded}
            active={EXT_PAGES.includes(page)}
            label="Extensions"
            dot={mcp ? (mcp.running ? 'ok' : 'danger') : undefined}
            dotTitle={mcpLabel}
            icon={<PlugsConnected size={16} weight={EXT_PAGES.includes(page) ? 'fill' : 'regular'} />}
            onClick={() => setPage('mcp')}
            onPrefetch={() => preloadPage('mcp')}
          />
          <div className={clsx('flex items-center gap-1', folded && 'flex-col')}>
            <div className={clsx(!folded && 'min-w-0 flex-1')}>
              <NavBtn
                folded={folded}
                active={SETTINGS_PAGES.includes(page)}
                label="Settings"
                kbd={`${modKey},`}
                icon={<GearSix size={16} weight={SETTINGS_PAGES.includes(page) ? 'fill' : 'regular'} />}
                onClick={() => setPage('settings')}
                onPrefetch={() => preloadPage('settings')}
              />
            </div>
            <Tooltip content={notifications.length ? `Notifications (${notifications.length})` : 'Notification log'} side={folded ? 'right' : 'top'}>
              <button
                type="button"
                onClick={() => setNotificationsOpen(true)}
                aria-label={unread ? `Notifications, ${unread} unread` : 'Notification and error log'}
                className={clsx(
                  'relative flex h-8 shrink-0 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                  folded ? 'w-10' : 'w-8'
                )}
              >
                <Bell size={15} />
                {unread > 0 ? (
                  <span className="absolute right-0.5 top-0.5 min-w-[14px] rounded-full bg-crimson px-1 text-center text-[9.5px] font-semibold leading-[14px] text-white tabular-nums">
                    {unread}
                  </span>
                ) : (
                  notifications.some((n) => n.kind === 'error') && (
                    <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-danger" />
                  )
                )}
              </button>
            </Tooltip>
          </div>
        </div>
      </nav>

      {menu && <ContextMenu at={menu.at} entries={menu.entries} label={menu.label} onClose={() => setMenu(null)} />}
      {drag && (
        <div
          className="pointer-events-none fixed z-[70] flex h-8 max-w-64 -rotate-1 items-center gap-2 rounded-md border border-line-strong bg-elev-2 px-3 text-ui text-fg shadow-xl shadow-black/60"
          style={{ left: drag.x + 12, top: drag.y - 16 }}
        >
          <ChatCircleDots size={13} className="shrink-0 text-dim" />
          <span className="truncate">{drag.title}</span>
        </div>
      )}
      <ProjectDialog
        open={projectDialog.open}
        project={projectDialog.project}
        from={active}
        onClose={closeProjectDialog}
        onSaved={(p: Project) => {
          closeProjectDialog()
          void loadProjects()
          void load()
          setCollapsed(p.id, false)
        }}
        onDeleted={() => {
          closeProjectDialog()
          void loadProjects()
          void load()
        }}
      />
    </div>
  )
}

function NavBtn({
  folded,
  active,
  label,
  ariaLabel,
  icon,
  kbd,
  dot,
  dotTitle,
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
  dot?: 'ok' | 'danger'
  dotTitle?: string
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
        folded ? 'w-10 justify-center' : 'w-full gap-2 px-2',
        active ? 'bg-white/[0.09] font-medium text-fg' : 'text-dim hover:bg-white/[0.04] hover:text-fg'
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
          {attention > 0 && <span className="rounded-full bg-white/[0.1] px-1.5 py-px font-mono text-[11px] tabular-nums text-fg">{attention}</span>}
          {dot && <span title={dotTitle} className={clsx('h-1.5 w-1.5 rounded-full', dot === 'ok' ? 'bg-ok' : 'bg-danger')} />}
          {kbd && <kbd className="font-mono text-micro text-dim">{kbd}</kbd>}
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

function RowAction({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      title={label}
      aria-label={label}
      className={clsx(
        'flex h-6 w-6 shrink-0 items-center justify-center rounded text-dim transition-colors hover:bg-elev-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
        danger ? 'hover:text-danger' : 'hover:text-fg'
      )}
    >
      {children}
    </button>
  )
}
