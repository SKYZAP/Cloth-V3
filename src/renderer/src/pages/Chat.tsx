import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { Archive, ArrowCounterClockwise, ArrowElbowDownRight, CaretRight, ClockCountdown, Export, FolderPlus, FolderSimple, MagnifyingGlass, PencilSimple, Plus, Trash, X } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import type { ChatSession } from '@shared/types'
import { api } from '@/lib/api'
import { prefetchChat } from '@/lib/chatCache'
import { ensureThreadsBridge, LOOSE_GROUP, useThreads } from '@/lib/threads'
import { useApp } from '@/lib/store'
import { Button, Empty, Input, ListPane } from '@/components/ui'
import { Logo } from '@/components/Logo'
import { SplitDetail, SplitRoot } from '@/components/SplitView'
import { isMobile, useSideBySide } from '@/lib/platform'
import { ChatsHeader, ProjectDialog, ProjectHeader } from './chat/Projects'
import { ordered } from '@shared/chat-order'
import { ContextMenu, type MenuEntry } from '@/components/ContextMenu'
import { attentionCountFor, useChatRuntime } from '@/lib/chatRuntime'
import { ChatView } from './chat/ChatView'
import { SPRING_PRESS } from './chat/state'

export { armSpecShip } from './chat/state'

const LOOSE = LOOSE_GROUP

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

export function ChatPage() {
  const sessions = useThreads((s) => s.sessions)
  const projects = useThreads((s) => s.projects)
  const loaded = useThreads((s) => s.loaded)
  const activeId = useThreads((s) => s.activeId)
  const open = useThreads((s) => s.mobileOpen)
  const filter = useThreads((s) => s.filter)
  const collapsedArr = useThreads((s) => s.collapsed)
  const archivedOpen = useThreads((s) => s.archivedOpen)
  const editing = useThreads((s) => s.projectDialog)

  const load = useThreads((s) => s.load)
  const loadProjects = useThreads((s) => s.loadProjects)
  const setSessions = useThreads((s) => s.setSessions)
  const setActiveIdRaw = useThreads((s) => s.setActiveId)
  const setOpen = useThreads((s) => s.setMobileOpen)
  const setFilter = useThreads((s) => s.setFilter)
  const setCollapsedKey = useThreads((s) => s.setCollapsed)
  const setArchivedOpen = useThreads((s) => s.setArchivedOpen)
  const openProjectDialog = useThreads((s) => s.openProjectDialog)
  const closeProjectDialog = useThreads((s) => s.closeProjectDialog)
  const create = useThreads((s) => s.create)
  const remove = useThreads((s) => s.remove)
  const destroy = useThreads((s) => s.destroy)
  const archive = useThreads((s) => s.archive)
  const moveTo = useThreads((s) => s.moveTo)
  const saveOrder = useThreads((s) => s.saveOrder)
  const exportChats = useThreads((s) => s.exportChats)
  const replaceSession = useThreads((s) => s.replaceSession)
  const prependSession = useThreads((s) => s.prependSession)
  const renameSession = useThreads((s) => s.rename)

  const setActiveId = (id: string | null) => setActiveIdRaw(id)
  const collapsed = useMemo(() => new Set(collapsedArr), [collapsedArr])

  const runningIds = useChatRuntime((s) => s.runningIds)
  const running = useMemo(() => new Set(runningIds), [runningIds])
  const runtimeApprovals = useChatRuntime((s) => s.approvals)
  const runtimeQuestions = useChatRuntime((s) => s.questions)
  const reconnectTick = useApp((s) => s.reconnectTick)
  const side = useSideBySide()

  useEffect(() => {
    ensureThreadsBridge()
    if (!loaded) void load().catch(warned('loading chats'))
    void loadProjects().catch(warned('loading projects'))
    // lint-allow react-hooks/exhaustive-deps: mount only
  }, [])
  useEffect(() => {
    if (reconnectTick > 0) void load().catch(warned('reloading chats'))
  }, [reconnectTick, load])

  const chatToOpen = useApp((s) => s.chatToOpen)
  useEffect(() => {
    if (!chatToOpen) return
    void api.chat.list().then((list) => {
      setSessions(list)
      if (list.some((s) => s.id === chatToOpen)) {
        setActiveIdRaw(chatToOpen, { mobileOpen: true })
      }
      useApp.setState({ chatToOpen: null })
    }, warned('opening chat'))
  }, [chatToOpen, setSessions, setActiveIdRaw])

  const active = sessions.find((s) => s.id === activeId) ?? null
  const q = filter.trim().toLowerCase()
  const shown = sessions.filter((s) => !q || s.title.toLowerCase().includes(q) || !!s.preview?.toLowerCase().includes(q))

  const search = useRef<HTMLInputElement>(null)
  const pageKeyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  pageKeyRef.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null
    const isEditing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || !!t.closest('.xterm'))
    if (!isEditing && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && active && !active.archivedAt && !q) {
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
    if (e.shiftKey) return
    if (k === 'e' && active && !isEditing) {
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
  const groupOf = (c: ChatSession) => (c.projectId && known.has(c.projectId) ? c.projectId : LOOSE)

  const [menu, setMenu] = useState<{ at: { x: number; y: number }; entries: MenuEntry[]; label: string } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const rename = async (c: ChatSession, title: string) => {
    setRenaming(null)
    await renameSession(c, title)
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
      ...(p ? [{ kind: 'item', label: 'Edit project', icon: <PencilSimple size={15} />, run: () => openProjectDialog(p) } as MenuEntry] : []),
      ...(chats.length ? [{ kind: 'item', label: chats.length === 1 ? 'Export chat…' : `Export ${chats.length} chats…`, icon: <Export size={15} />, run: () => void exportChats(chats.map((c) => c.id), p?.name ?? 'Chats') } as MenuEntry] : []),
      ...(placed.length ? [{ kind: 'sep' } as MenuEntry, { kind: 'item', label: 'Sort by date', icon: <ClockCountdown size={15} />, run: () => void saveOrder([], placed.map((c) => c.id)) } as MenuEntry] : [])
    ], p?.name ?? 'Chats')
  }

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
      {isMobile && (
      <ListPane
        frame={false}
        width={280}
        header={
          <div className="flex gap-2">
            <div className="relative flex-1">
              <MagnifyingGlass size={13} className="absolute left-2.5 top-2.5 text-dim" />
              <Input ref={search} className="pl-7" placeholder="Filter chats" title="Filter chats" aria-label="Filter chats" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (setFilter(''), e.currentTarget.blur())} />
            </div>
            <motion.button
              whileTap={{ scale: 0.9 }}
              transition={SPRING_PRESS}
              onClick={() => openProjectDialog(null)}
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
              title="New chat"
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
          if (filter && !chats.length) return null
          const isCollapsed = !filter && chats.length > 0 && collapsed.has(p.id)
          return (
            <div key={p.id}>
              <div data-drop-group={p.id} onContextMenu={(e) => groupMenu(e, p.id, chats)} className={clsx('rounded-[10px]', drag?.target && !drag.target.before && !drag.target.after && drag.target.group === p.id && 'bg-crimson/10 shadow-[inset_0_0_0_1px_var(--color-crimson-line)]')}>
              <ProjectHeader
                project={p}
                count={chats.length}
                collapsed={isCollapsed}
                running={chats.some((s) => running.has(s.id))}
                onToggle={chats.length ? () => setCollapsedKey(p.id) : undefined}
                onNewChat={() => void create(p.id)}
                onEdit={() => openProjectDialog(p)}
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
              onToggle={() => setCollapsedKey(LOOSE)}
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
              onClick={() => setArchivedOpen(!archivedOpen)}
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
      {isMobile && menu && <ContextMenu at={menu.at} entries={menu.entries} label={menu.label} onClose={() => setMenu(null)} />}

      {isMobile && (
      <ProjectDialog
        open={editing.open}
        project={editing.project}
        from={active}
        onClose={closeProjectDialog}
        onSaved={(p) => {
          closeProjectDialog()
          void loadProjects()
          void load()
          setCollapsedKey(p.id, false)
        }}
        onDeleted={() => {
          closeProjectDialog()
          void loadProjects()
          void load()
        }}
      />
      )}

      <SplitDetail>
        {active ? (
          <ChatView
            key={active.id}
            session={active}
            project={projects.find((p) => p.id === active.projectId) ?? null}
            running={running.has(active.id)}
            onChange={(s) => replaceSession(s)}
            projects={projects}
            onArchive={(on) => void archive(active.id, on)}
            onDelete={() => void remove(active.id)}
            chats={sessions}
            onOpen={(id) => (setActiveId(id), setOpen(true))}
            onNewChat={(pid) => void create(pid)}
            onFork={(forked) => prependSession(forked)}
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
