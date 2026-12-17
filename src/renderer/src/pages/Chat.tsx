import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { Archive, ArrowCounterClockwise, ArrowElbowDownRight, CaretRight, ChatCircleDots, ClockCountdown, Export, FolderPlus, FolderSimple, MagnifyingGlass, PencilSimple, Plus, Trash, X } from '@phosphor-icons/react'
import type { ChatSession, Project } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { lruSet } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { forgetUnsent } from '@/lib/drafts'
import { Button, Empty, Input, ListPane, chooseAction } from '@/components/ui'
import { Logo } from '@/components/Logo'
import { SplitDetail, SplitRoot } from '@/components/SplitView'
import { isMobile, useSideBySide } from '@/lib/platform'
import { ChatsHeader, ProjectDialog, ProjectHeader } from './chat/Projects'
import { ordered } from '@shared/chat-order'
import { ContextMenu, type MenuEntry } from '@/components/ContextMenu'
import { attentionCountFor, useChatRuntime } from '@/lib/chatRuntime'
import { ChatView } from './chat/ChatView'
import { SPRING_PRESS, chatMessagesCache } from './chat/state'

const COLLAPSED_KEY = 'cloth.projects.collapsed'
/** The collapse key for the chats that belong to no project. */
const LOOSE = 'chats'
const LIST_HIDDEN_KEY = 'cloth.chat.listHidden'
const ARCHIVED_OPEN_KEY = 'cloth.chat.archivedOpen'

const chatPrefetchInflight = new Set<string>()

function prefetchChat(sessionId: string): void {
  if (chatMessagesCache.has(sessionId) || chatPrefetchInflight.has(sessionId)) return
  chatPrefetchInflight.add(sessionId)
  void api.chat
    .messages(sessionId)
    .then((ms) => lruSet(chatMessagesCache, sessionId, ms, 30))
    .catch(() => undefined)
    .finally(() => chatPrefetchInflight.delete(sessionId))
}

/** A chat row's hover action (on phones always shown). */
function RowAction({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      title={label}
      aria-label={label}
      className={clsx(
        'flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-dim transition-colors hover:bg-hover',
        danger ? 'hover:text-danger' : 'hover:text-fg',
        isMobile ? 'opacity-100' : 'hidden group-focus-within:flex group-hover:flex'
      )}
    >
      {children}
    </button>
  )
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage unavailable */
  }
}

export function ChatPage() {
  const [sessions, setSessions] = useState<ChatSession[]>([])
  // Only say there are no chats once the list has actually loaded (not while the phone is reconnecting).
  const [loaded, setLoaded] = useState(false)
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem('cloth.chat') || null)
  const runningIds = useChatRuntime((s) => s.runningIds)
  const running = useMemo(() => new Set(runningIds), [runningIds])
  const runtimeApprovals = useChatRuntime((s) => s.approvals)
  const runtimeQuestions = useChatRuntime((s) => s.questions)
  const reconnectTick = useApp((s) => s.reconnectTick)
  const [filter, setFilter] = useState('')
  const [open, setOpen] = useState(false)
  const side = useSideBySide()
  // The chat list folds away (Ctrl+Shift+B; Ctrl+B folds the page sidebar) so the conversation can take the room; remembered per device.
  const [listHidden, setListHidden] = useState(() => readJson<boolean>(LIST_HIDDEN_KEY, false))
  useEffect(() => writeJson(LIST_HIDDEN_KEY, listHidden), [listHidden])

  const load = async () => {
    const list = await api.chat.list()
    setSessions(list)
    setLoaded(true)
    if (!activeId || !list.some((s) => s.id === activeId)) setActiveId(list[0]?.id ?? null)
  }
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (reconnectTick > 0) void api.chat.list().then(setSessions).catch(() => undefined)
  }, [reconnectTick])
  // Another screen (first-run setup) made a chat and asked for it: reload the list and show it.
  const chatToOpen = useApp((s) => s.chatToOpen)
  useEffect(() => {
    if (!chatToOpen) return
    void api.chat.list().then((list) => {
      setSessions(list)
      setLoaded(true)
      if (list.some((s) => s.id === chatToOpen)) {
        setActiveId(chatToOpen)
        setOpen(true)
      }
      useApp.setState({ chatToOpen: null })
    })
  }, [chatToOpen])
  useEffect(() => {
    try {
      if (activeId) localStorage.setItem('cloth.chat', activeId)
    } catch {
      /* storage unavailable */
    }
    useApp.getState().setActiveChatId(activeId)
    if (!isMobile) void api.chat.setActive(activeId).catch(() => undefined)
  }, [activeId])

  useEvent('chat', (e) => {
    if (e.type === 'end') {
      // The list shows each chat's latest line and order by activity. (Queue draining & running state live in useChatRuntimeBridge.)
      void api.chat.list().then(setSessions)
    }
    if (e.type === 'title') setSessions((ss) => ss.map((s) => (s.id === e.sessionId ? { ...s, title: e.title } : s)))
    // Setup is shared between chats: one chat's change shows in the others.
    if (e.type === 'setup') void api.chat.list().then(setSessions)
  })

  const create = async (projectId: string | null = null) => {
    const s = await attempt(() => api.chat.create(projectId ? { projectId } : {}))
    if (s) {
      setSessions((ss) => [s, ...ss])
      setActiveId(s.id)
      setOpen(true)
      setCollapsed((c) => toggled(c, projectId ?? LOOSE, false))
    }
  }

  const remove = async (id: string) => {
    const chat = sessions.find((s) => s.id === id)
    const title = chat?.title ?? 'this chat'
    const choice = await chooseAction(`“${title}” and its messages are deleted. This can’t be undone.${chat?.archivedAt ? '' : ' Archive it instead to hide it and keep it.'}`, {
      title: 'Delete chat?',
      confirmLabel: 'Delete chat',
      danger: true,
      ...(chat?.archivedAt ? {} : { alternative: 'Archive instead' })
    })
    if (choice === 'alternative') return archive(id, true)
    if (choice !== 'confirm') return
    await destroy(id)
  }
  /** Delete a chat already confirmed (in its dialog, or in the list's menu). */
  const destroy = async (id: string) => {
    const title = sessions.find((s) => s.id === id)?.title
    if (!(await attempt(async () => (await api.chat.remove(id), true)))) return
    const rest = sessions.filter((s) => s.id !== id)
    setSessions(rest)
    if (activeId === id) setActiveId(rest.find((s) => !s.archivedAt)?.id ?? rest[0]?.id ?? null)
    if (title) useApp.getState().toast(`“${title}” deleted`, 'info')
    // After its view has gone (which keeps what was in the box on the way out).
    setTimeout(() => forgetUnsent(id))
  }

  /** Archive a chat (hidden from its project, every message kept) or bring it back; archiving offers Undo. */
  const archive = async (id: string, on: boolean) => {
    const s = await attempt(() => api.chat.update(id, { archivedAt: on ? Date.now() : null }))
    if (!s) return
    setSessions((ss) => ss.map((x) => (x.id === id ? s : x)))
    if (on) {
      // The open chat steps aside to the next one still in the list.
      if (activeId === id && side) setActiveId(sessions.find((x) => x.id !== id && !x.archivedAt)?.id ?? id)
      useApp.getState().toast(`“${s.title}” archived`, 'info', { label: 'Undo', run: () => void archive(id, false).then(() => setActiveId(id)) })
    }
  }

  // Projects: collapsible groups of chats, remembered per device.
  const [projects, setProjects] = useState<Project[]>([])
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(readJson<string[]>(COLLAPSED_KEY, [])))
  const [editing, setEditing] = useState<{ open: boolean; project: Project | null }>({ open: false, project: null })
  const loadProjects = async () => setProjects(await api.projects.list())
  useEffect(() => {
    void loadProjects().catch(() => undefined)
  }, [])
  useEffect(() => writeJson(COLLAPSED_KEY, [...collapsed]), [collapsed])
  const toggled = (set: Set<string>, id: string, value = !set.has(id)) => {
    const next = new Set(set)
    if (value) next.add(id)
    else next.delete(id)
    return next
  }

  const active = sessions.find((s) => s.id === activeId) ?? null
  const q = filter.trim().toLowerCase()
  const shown = sessions.filter((s) => !q || s.title.toLowerCase().includes(q) || !!s.preview?.toLowerCase().includes(q))

  // Ctrl+N starts a chat (in the current chat's project); Ctrl+K jumps to the chat search.
  const search = useRef<HTMLInputElement>(null)
  const pageKeyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  pageKeyRef.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null
    const editing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || !!t.closest('.xterm'))
    // Alt+↑/↓ moves the open chat up or down its group (its place is then set by hand).
    if (!editing && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && active && !active.archivedAt && !q) {
      e.preventDefault()
      const list = ordered(live.filter((c) => groupOf(c) === groupOf(active)))
      const i = list.findIndex((c) => c.id === active.id)
      const j = i + (e.key === 'ArrowUp' ? -1 : 1)
      if (i < 0 || j < 0 || j >= list.length) return
      ;[list[i], list[j]] = [list[j], list[i]]
      void saveOrder(list.map((c) => c.id))
      return
    }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    const k = e.key.toLowerCase()
    if (k === 'b' && e.shiftKey && side) {
      e.preventDefault()
      setListHidden((h) => !h)
      return
    }
    if (k === 'f' && e.shiftKey) {
      e.preventDefault()
      setOpen(false)
      setListHidden(false)
      requestAnimationFrame(() => search.current?.focus())
      return
    }
    if (e.shiftKey) return
    if (k === 'n') {
      e.preventDefault()
      void create(active?.projectId ?? null)
    } else if (k === 'e' && active && !editing) {
      e.preventDefault()
      void archive(active.id, !active.archivedAt)
    }
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => pageKeyRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const known = new Set(projects.map((p) => p.id))
  const listed = shown.filter((s) => !s.archivedAt)
  const archivedChats = shown.filter((s) => !!s.archivedAt)
  // Background jobs sit under the chat that started them while it's listed; otherwise they're listed like any chat.
  const listedIds = new Set(listed.map((s) => s.id))
  const jobParent = (s: ChatSession) => (s.origin?.kind === 'job' && listedIds.has(s.origin.parentId) ? s.origin.parentId : null)
  const jobsOf = new Map<string, ChatSession[]>()
  for (const s of listed) {
    const p = jobParent(s)
    if (p) {
      let arr = jobsOf.get(p)
      if (!arr) {
        arr = []
        jobsOf.set(p, arr)
      }
      arr.push(s)
    }
  }
  const live = listed.filter((s) => !jobParent(s))
  const loose = ordered(live.filter((s) => !s.projectId || !known.has(s.projectId)))
  /** The group a chat shows in: its project, or LOOSE. */
  const groupOf = (c: ChatSession) => (c.projectId && known.has(c.projectId) ? c.projectId : LOOSE)

  /** Move a chat to a project (null: out of any). It goes to the top of its new group, newest first. */
  const moveTo = async (c: ChatSession, projectId: string | null) => {
    const p = projects.find((x) => x.id === projectId)
    const next = await attempt(() => api.chat.update(c.id, { projectId, sortOrder: null, ...(p?.folder && !c.workspace ? { workspace: p.folder } : {}) }))
    if (!next) return null
    setSessions((ss) => ss.map((x) => (x.id === next.id ? next : x)))
    setCollapsed((cs) => toggled(cs, projectId ?? LOOSE, false))
    useApp.getState().toast(`Moved to ${p?.name ?? 'Chats'}`, 'info')
    return next
  }
  /** Save a group's order by hand. */
  const saveOrder = async (ids: string[], clear: string[] = []) => {
    const next = await attempt(() => api.chat.reorder(ids, clear))
    if (next) setSessions(next)
  }

  // Right-click menus (a chat, or a group's heading) and renaming a chat in place in the list.
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; entries: MenuEntry[]; label: string } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const rename = async (c: ChatSession, title: string) => {
    setRenaming(null)
    const t = title.trim()
    if (!t || t === c.title) return
    const next = await attempt(() => api.chat.update(c.id, { title: t }))
    if (next) setSessions((ss) => ss.map((x) => (x.id === next.id ? next : x)))
  }
  const exportChats = async (ids: string[], name: string) => {
    const file = await attempt(() => api.chat.exportChats(ids, name))
    if (file) useApp.getState().toast(`Exported to ${file.split(/[\\/]/).pop()}`, 'ok')
  }
  const chatEntries = (c: ChatSession): MenuEntry[] => {
    const here = groupOf(c) === LOOSE ? null : groupOf(c)
    return [
      { kind: 'item', label: 'Rename', icon: <PencilSimple size={15} />, run: () => setRenaming(c.id) },
      {
        kind: 'sub',
        label: 'Move to project',
        icon: <FolderSimple size={15} />,
        entries: [...projects, null].map((p): MenuEntry => ({ kind: 'item', label: p?.name ?? 'No project', icon: p ? <FolderSimple size={15} weight="fill" style={{ color: p.color }} /> : <X size={13} />, checked: (p?.id ?? null) === here, run: () => void ((p?.id ?? null) !== here && moveTo(c, p?.id ?? null)) }))
      },
      c.archivedAt
        ? { kind: 'item', label: 'Unarchive', icon: <ArrowCounterClockwise size={15} />, run: () => void archive(c.id, false) }
        : { kind: 'item', label: 'Archive', icon: <Archive size={15} />, hint: c.id === activeId && !isMobile ? 'Ctrl+E' : undefined, run: () => void archive(c.id, true) },
      { kind: 'item', label: 'Export chat…', icon: <Export size={15} />, run: () => void exportChats([c.id], c.title) },
      { kind: 'sep' },
      { kind: 'confirm', label: 'Delete…', icon: <Trash size={15} />, question: `“${c.title}” and its messages are deleted. This can’t be undone.`, confirmLabel: 'Delete chat', run: () => void destroy(c.id) }
    ]
  }
  const openMenu = (at: { x: number; y: number }, entries: MenuEntry[], label: string) => setMenu({ at, entries, label })
  const groupMenu = (e: React.MouseEvent, group: string, chats: ChatSession[]) => {
    e.preventDefault()
    const p = projects.find((x) => x.id === group)
    const placed = chats.filter((c) => c.sortOrder !== null && c.sortOrder !== undefined)
    openMenu({ x: e.clientX, y: e.clientY }, [
      { kind: 'item', label: p ? 'New chat in this project' : 'New chat', icon: <Plus size={15} />, run: () => void create(p?.id ?? null) },
      ...(p ? [{ kind: 'item', label: 'Edit project', icon: <PencilSimple size={15} />, run: () => setEditing({ open: true, project: p }) } as MenuEntry] : []),
      ...(chats.length ? [{ kind: 'item', label: chats.length === 1 ? 'Export chat…' : `Export ${chats.length} chats…`, icon: <Export size={15} />, run: () => void exportChats(chats.map((c) => c.id), p?.name ?? 'Chats') } as MenuEntry] : []),
      ...(placed.length ? [{ kind: 'sep' } as MenuEntry, { kind: 'item', label: 'Sort by date', icon: <ClockCountdown size={15} />, run: () => void saveOrder([], placed.map((c) => c.id)) } as MenuEntry] : [])
    ], p?.name ?? 'Chats')
  }

  // Dragging a chat: between chats sets its place by hand; onto a project's heading moves it there. Starts after a
  // 4px move so a click still opens the chat; Esc cancels. Not on phones (the list scrolls by touch) or while searching.
  type Drop = { group: string; before?: string; after?: string }
  const [drag, setDrag] = useState<{ id: string; title: string; x: number; y: number; target: Drop | null } | null>(null)
  const dragged = useRef(false)
  const dropChat = async (c: ChatSession, t: Drop) => {
    let moved: ChatSession | null = c
    if (t.group !== groupOf(c)) moved = await moveTo(c, t.group === LOOSE ? null : t.group)
    const at = t.before ?? t.after
    if (!moved || !at) return
    const list = ordered(live.filter((x) => groupOf(x) === t.group && x.id !== c.id))
    const i = list.findIndex((x) => x.id === at)
    if (i < 0) return
    list.splice(t.after ? i + 1 : i, 0, moved)
    await saveOrder(list.map((x) => x.id))
  }
  const startDrag = (e: React.PointerEvent, c: ChatSession) => {
    if (e.button !== 0 || isMobile || c.archivedAt || renaming === c.id || q) return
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
    const move = (ev: PointerEvent) => {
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
      // The click that ends a drag doesn't open the chat.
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
  // The Archived section: closed by default; a search opens it on its matches.
  const [archivedOpen, setArchivedOpen] = useState(() => readJson<boolean>(ARCHIVED_OPEN_KEY, false))
  useEffect(() => writeJson(ARCHIVED_OPEN_KEY, archivedOpen), [archivedOpen])

  /** A chat's row, then its background jobs' rows indented under it. */
  const rows = (s: ChatSession, nested: boolean) => (
    <Fragment key={s.id}>
      {row(s, nested)}
      {(jobsOf.get(s.id) ?? []).map((j) => row(j, nested, true))}
    </Fragment>
  )
  const row = (s: ChatSession, nested: boolean, job = false) => {
    const on = s.id === activeId
    const archived = !!s.archivedAt
    const project = archived && s.projectId ? projects.find((p) => p.id === s.projectId) : undefined
    const drop = drag?.target && (drag.target.before === s.id ? 'before' : drag.target.after === s.id ? 'after' : null)
    if (renaming === s.id)
      return (
        <div key={s.id} className={clsx('mx-0.5 my-px flex h-8 items-center pr-1 mobile:h-12', nested ? 'pl-[26px]' : 'pl-2')}>
          <input
            autoFocus
            aria-label="Chat title"
            defaultValue={s.title}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => void rename(s, e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') (e.preventDefault(), setRenaming(null))
            }}
            className="h-7 min-w-0 flex-1 rounded-md border border-crimson-line bg-bg px-2 text-ui text-fg outline-none"
          />
        </div>
      )
    return (
      <div
        key={s.id}
        role="button"
        tabIndex={0}
        aria-current={on && side ? 'true' : undefined}
        aria-haspopup="menu"
        title={s.title}
        data-chat-row={archived || job ? undefined : s.id}
        data-group={archived || job ? undefined : groupOf(s)}
        onClick={() => !dragged.current && (setActiveId(s.id), setOpen(true))}
        onPointerEnter={() => prefetchChat(s.id)}
        onFocus={() => prefetchChat(s.id)}
        onPointerDown={(e) => !job && startDrag(e, s)}
        onContextMenu={(e) => (e.preventDefault(), openMenu({ x: e.clientX, y: e.clientY }, chatEntries(s), s.title))}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), setActiveId(s.id), setOpen(true))
          // The menu key or Shift+F10 opens the same menu as a right-click, under the row.
          if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
            e.preventDefault()
            const b = e.currentTarget.getBoundingClientRect()
            openMenu({ x: b.left + 24, y: b.bottom + 2 }, chatEntries(s), s.title)
          }
          if (e.key === 'F2') (e.preventDefault(), setRenaming(s.id))
        }}
        className={clsx(
          'group relative mx-0.5 my-px flex h-8 cursor-default select-none items-center gap-2 rounded-[8px] pr-1 outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-12',
          job ? (nested ? 'pl-[46px]' : 'pl-[30px]') : nested ? 'pl-[30px]' : 'pl-3',
          drag?.id === s.id && 'opacity-35',
          on && side ? 'bg-elev-2 text-fg shadow-[inset_0_0_0_1px_var(--color-line-strong)]' : 'text-muted hover:bg-elev hover:text-fg mobile:text-fg'
        )}
      >
        {drop && <span aria-hidden="true" className={clsx('pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-crimson-hi shadow-[0_0_10px_var(--color-crimson)]', drop === 'before' ? '-top-px' : '-bottom-px')} />}
        {job && <ArrowElbowDownRight size={12} aria-label="Background job" className="-ml-1 shrink-0 text-dim" />}
        {running.has(s.id) && <span className="animate-pulse h-1.5 w-1.5 shrink-0 rounded-full bg-info" title="Working" />}
        <span className={clsx('min-w-0 flex-1 truncate text-ui mobile:text-body', on && side && 'font-medium', archived && !on && 'text-dim')}>
          {s.title}
          {project && <span className="text-dim"> · {project.name}</span>}
        </span>
        {(() => {
          const attn = attentionCountFor(runtimeApprovals, runtimeQuestions, s.id)
          return attn > 0 ? (
            <span
              title={`${attn} waiting for your reply`}
              className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-warn/15 px-1 font-mono text-[10px] font-medium tabular-nums text-warn"
            >
              {attn}
            </span>
          ) : null
        })()}
        {archived ? (
          <>
            <RowAction label="Unarchive" onClick={() => void archive(s.id, false)}>
              <ArrowCounterClockwise size={14} />
            </RowAction>
            <RowAction label="Delete chat" danger onClick={() => void remove(s.id)}>
              <Trash size={14} />
            </RowAction>
          </>
        ) : (
          <RowAction label={isMobile ? 'Archive chat' : 'Archive chat (Ctrl+E)'} onClick={() => void archive(s.id, true)}>
            <Archive size={14} />
          </RowAction>
        )}
      </div>
    )
  }

  return (
    <SplitRoot open={open} onBack={() => setOpen(false)}>
      {!(side && listHidden) && (
      <ListPane
        frame={!isMobile}
        width={280}
        header={
          <div className="flex gap-2">
            <div className="relative flex-1">
              <MagnifyingGlass size={13} className="absolute left-2.5 top-2.5 text-dim" />
              <Input ref={search} className="pl-7" placeholder="Filter chats" title={isMobile ? 'Filter chats' : 'Filter chats (Ctrl+Shift+F)'} aria-label="Filter chats" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (setFilter(''), e.currentTarget.blur())} />
            </div>
            <motion.button
              whileTap={{ scale: 0.9 }}
              transition={SPRING_PRESS}
              onClick={() => setEditing({ open: true, project: null })}
              title="New project"
              aria-label="New project"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line text-muted hover:border-line-strong hover:text-fg"
            >
              <FolderPlus size={16} />
            </motion.button>
            <motion.button
              whileTap={{ scale: 0.9 }}
              transition={SPRING_PRESS}
              onClick={() => void create()}
              title={isMobile ? 'New chat' : 'New chat (Ctrl+N)'}
              aria-label="New chat"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-crimson text-white hover:bg-crimson-hi"
            >
              <Plus size={16} weight="bold" />
            </motion.button>
          </div>
        }
      >
        {projects.map((p) => {
          const chats = ordered(live.filter((s) => s.projectId === p.id))
          // While searching, only projects with matches show, opened up.
          if (filter && !chats.length) return null
          // An empty project is just its header (its + starts a chat), with nothing to fold.
          const isCollapsed = !filter && chats.length > 0 && collapsed.has(p.id)
          return (
            <div key={p.id}>
              <div data-drop-group={p.id} onContextMenu={(e) => groupMenu(e, p.id, chats)} className={clsx('rounded-[10px]', drag?.target && !drag.target.before && !drag.target.after && drag.target.group === p.id && 'bg-crimson/10 shadow-[inset_0_0_0_1px_var(--color-crimson-line)]')}>
              <ProjectHeader
                project={p}
                count={chats.length}
                collapsed={isCollapsed}
                running={chats.some((s) => running.has(s.id))}
                onToggle={chats.length ? () => setCollapsed((c) => toggled(c, p.id)) : undefined}
                onNewChat={() => void create(p.id)}
                onEdit={() => setEditing({ open: true, project: p })}
              />
              </div>
              <AnimatePresence initial={false}>
                {!isCollapsed && (
                  <motion.div key="chats" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 38 }} className="overflow-hidden">
                    {chats.map((s) => rows(s, true))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )
        })}
        {projects.length && loose.length ? (
          <div>
            <div data-drop-group={LOOSE} onContextMenu={(e) => groupMenu(e, LOOSE, loose)} className={clsx('rounded-[10px]', drag?.target && !drag.target.before && !drag.target.after && drag.target.group === LOOSE && 'bg-crimson/10 shadow-[inset_0_0_0_1px_var(--color-crimson-line)]')}>
            <ChatsHeader
              count={loose.length}
              collapsed={!filter && collapsed.has(LOOSE)}
              running={loose.some((s) => running.has(s.id))}
              onToggle={() => setCollapsed((c) => toggled(c, LOOSE))}
              onNewChat={() => void create(null)}
            />
            </div>
            <AnimatePresence initial={false}>
              {!(!filter && collapsed.has(LOOSE)) && (
                <motion.div key="chats" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 38 }} className="overflow-hidden">
                  {loose.map((s) => rows(s, true))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        ) : (
          loose.map((s) => rows(s, false))
        )}
        {archivedChats.length > 0 && (
          <div className="mt-1.5 border-t border-line pt-1.5">
            <button
              onClick={() => setArchivedOpen((o) => !o)}
              aria-expanded={!!filter || archivedOpen}
              className="flex h-8 w-full items-center gap-1.5 rounded-[8px] px-2 text-left text-ui font-medium text-dim transition-colors hover:bg-elev hover:text-muted"
            >
              <CaretRight size={11} className={clsx('shrink-0 transition-transform', (filter || archivedOpen) && 'rotate-90')} />
              <Archive size={14} className="shrink-0" />
              <span className="flex-1">Archived</span>
              <span className="text-micro tabular-nums">{archivedChats.length}</span>
            </button>
            <AnimatePresence initial={false}>
              {(!!filter || archivedOpen) && (
                <motion.div key="archived" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 38 }} className="overflow-hidden">
                  {archivedChats.map((s) => row(s, false))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
        {loaded && !sessions.length && !projects.length && <div className="p-4 text-center text-caption text-dim">No chats yet</div>}
      </ListPane>
      )}
      {menu && <ContextMenu at={menu.at} entries={menu.entries} label={menu.label} onClose={() => setMenu(null)} />}
      {drag && (
        <div className="pointer-events-none fixed z-[70] flex h-8 max-w-64 -rotate-2 items-center gap-2 rounded-[8px] border border-line-strong bg-elev-2 px-3 text-ui text-fg shadow-[0_16px_40px_-10px_rgb(0_0_0/0.9)]" style={{ left: drag.x + 12, top: drag.y - 16 }}>
          <ChatCircleDots size={13} className="shrink-0 text-dim" />
          <span className="truncate">{drag.title}</span>
        </div>
      )}

      <ProjectDialog
        open={editing.open}
        project={editing.project}
        from={active}
        onClose={() => setEditing((e) => ({ ...e, open: false }))}
        onSaved={(p) => {
          setEditing({ open: false, project: null })
          void loadProjects()
          // A new folder may have moved chats with it.
          void load()
          setCollapsed((c) => toggled(c, p.id, false))
        }}
        onDeleted={() => {
          setEditing({ open: false, project: null })
          void loadProjects()
          void load()
        }}
      />

      <SplitDetail>
        {active ? (
          <ChatView
            key={active.id}
            session={active}
            project={projects.find((p) => p.id === active.projectId) ?? null}
            running={running.has(active.id)}
            listHidden={side && listHidden}
            onToggleList={() => setListHidden((h) => !h)}
            onChange={(s) => setSessions((ss) => ss.map((x) => (x.id === s.id ? s : x)))}
            projects={projects}
            onArchive={(on) => void archive(active.id, on)}
            onDelete={() => void remove(active.id)}
            chats={sessions}
            onOpen={(id) => (setActiveId(id), setOpen(true))}
            onNewChat={(pid) => void create(pid)}
            onFork={(forked) => {
              setSessions((ss) => [forked, ...ss])
              setActiveId(forked.id)
              setOpen(true)
            }}
          />
        ) : (
          <Empty icon={<Logo size={22} />} title="Start a conversation" action={<Button variant="primary" onClick={() => void create()}>New chat</Button>}>
            Chat with any registered model. The agent can search your knowledge base and the web, load skills, call your tools, and read or edit files in a workspace folder — every tool call is traced.
          </Empty>
        )}
      </SplitDetail>
    </SplitRoot>
  )
}

