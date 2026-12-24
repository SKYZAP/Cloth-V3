import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { Archive, CaretDown, CaretRight, ChatCircleDots, ClockCountdown, DotsThree, Export, FolderSimple, Palette, PencilSimple, Plus, PushPin, PushPinSlash, Trash, X } from '@phosphor-icons/react'
import type { ChatSession, Project } from '@shared/types'
import { countWaiting, groupChats, shortList } from '@shared/chat-order'
import { useApp } from '@/lib/store'
import { useHarness } from '@/lib/harness'
import { useChatRuntime } from '@/lib/chatRuntime'
import { prefetchChat } from '@/lib/chatCache'
import { LOOSE_GROUP, useThreads } from '@/lib/threads'
import { isMobile, useSideBySide } from '@/lib/platform'
import { ContextMenu, type MenuEntry } from '@/components/ContextMenu'
import { groupOf, useChatDrag } from './drag'
import { ChatRow, Mark, RowAction, RowTip, hideTip, type RowActions, type RowMark } from './ChatRow'

const FIRST_IN_PROJECT = 5
const FIRST_ALONE = 25
const FIRST_FILTERED = 30
const FIRST_JOBS = 3
const FOLD = { type: 'spring' as const, stiffness: 420, damping: 38 }

const wholeGroup = (group: string): ChatSession[] => {
  const { sessions, projects } = useThreads.getState()
  const all = groupChats(sessions, new Set(projects.map((p) => p.id)))
  return group === LOOSE_GROUP ? all.loose : (all.byProject.get(group) ?? [])
}

function chatMenu(chat: ChatSession, startRename: (id: string) => void): MenuEntry[] {
  const t = useThreads.getState()
  const here = groupOf(chat)
  return [
    { kind: 'item', label: 'Rename', icon: <PencilSimple size={15} />, hint: isMobile ? undefined : 'F2', run: () => startRename(chat.id) },
    { kind: 'item', label: chat.pinnedAt ? 'Unpin' : 'Pin', icon: chat.pinnedAt ? <PushPinSlash size={15} /> : <PushPin size={15} />, run: () => void t.pin(chat.id, !chat.pinnedAt) },
    {
      kind: 'sub',
      label: 'Move to project',
      icon: <FolderSimple size={15} />,
      entries: [...t.projects, null].map((p): MenuEntry => ({
        kind: 'item',
        label: p?.name ?? 'No project',
        icon: p ? <FolderSimple size={15} weight="fill" style={{ color: p.color }} /> : <X size={13} />,
        checked: (p?.id ?? LOOSE_GROUP) === here,
        run: () => void ((p?.id ?? LOOSE_GROUP) !== here && t.moveTo(chat, p?.id ?? null))
      }))
    },
    { kind: 'item', label: 'Archive', icon: <Archive size={15} />, run: () => void t.archive(chat.id, true) },
    { kind: 'item', label: 'Export chat…', icon: <Export size={15} />, run: () => void t.exportChats([chat.id], chat.title) },
    { kind: 'sep' },
    { kind: 'confirm', label: 'Delete…', icon: <Trash size={15} />, question: `“${chat.title}” and its messages are deleted. This can’t be undone.`, confirmLabel: 'Delete chat', run: () => void t.destroy(chat.id) }
  ]
}

function groupMenu(group: string): MenuEntry[] {
  const t = useThreads.getState()
  const project = t.projects.find((p) => p.id === group)
  const chats = wholeGroup(group)
  const placed = chats.filter((c) => typeof c.sortOrder === 'number')
  const entries: MenuEntry[] = [{ kind: 'item', label: project ? 'New chat in this project' : 'New chat', icon: <Plus size={15} />, run: () => void t.create(project?.id ?? null) }]
  if (project) {
    entries.push(
      { kind: 'item', label: 'Edit project', icon: <PencilSimple size={15} />, run: () => t.openProjectDialog(project) },
      { kind: 'item', label: 'Design system', icon: <Palette size={15} />, run: () => useApp.getState().openDesign({ designId: project.designId ?? undefined, projectId: project.id }) }
    )
  }
  if (chats.length) entries.push({ kind: 'item', label: chats.length === 1 ? 'Export chat…' : `Export ${chats.length} chats…`, icon: <Export size={15} />, run: () => void t.exportChats(chats.map((c) => c.id), project?.name ?? 'Chats') })
  if (placed.length) entries.push({ kind: 'item', label: 'Sort by date', icon: <ClockCountdown size={15} />, run: () => void t.saveOrder([], placed.map((c) => c.id)) })
  return entries
}

function moveFocus(e: KeyboardEvent<HTMLElement>): void {
  if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-nav-row]')
  if (!row) return
  e.preventDefault()
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-nav-row]')]
  const i = rows.indexOf(row)
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : i + (e.key === 'ArrowDown' ? 1 : -1)
  rows[next]?.focus()
}

export function focusFirstRow(list: HTMLElement | null): void {
  list?.querySelector<HTMLElement>('[data-nav-row]')?.focus()
}

function Heading({ children }: { children: ReactNode }) {
  return <div className="flex h-7 items-center px-2 pt-1 text-caption font-semibold text-muted">{children}</div>
}

function GroupRow({
  group,
  name,
  color,
  title,
  count,
  waiting,
  running,
  open,
  target,
  onToggle,
  onMenu
}: {
  group: string
  name: string
  color?: string
  title?: string
  count: number
  waiting: number
  running: boolean
  open: boolean
  target: boolean
  onToggle?(): void
  onMenu(at: { x: number; y: number }): void
}) {
  const project = group !== LOOSE_GROUP
  const label = project ? 'New chat in this project' : 'New chat'
  return (
    <div
      role="button"
      tabIndex={0}
      aria-expanded={onToggle ? open : undefined}
      aria-haspopup="menu"
      title={title}
      data-nav-row=""
      data-drop-group={group}
      onClick={onToggle}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu({ x: e.clientX, y: e.clientY })
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ' || (e.key === 'ArrowRight' && !open) || (e.key === 'ArrowLeft' && open)) {
          e.preventDefault()
          onToggle?.()
        } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
          e.preventDefault()
          const b = e.currentTarget.getBoundingClientRect()
          onMenu({ x: b.left + 24, y: b.bottom + 2 })
        }
      }}
      className={clsx(
        'group flex h-7 cursor-default select-none items-center gap-[7px] rounded-md px-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:h-11',
        target ? 'bg-crimson/10 shadow-[inset_0_0_0_1.5px_var(--color-crimson)]' : 'hover:bg-tint/[0.05]'
      )}
    >
      {project && (
        <span aria-hidden="true" className={clsx('flex w-3 shrink-0 justify-center text-dim', !onToggle && !open && 'invisible')}>
          {open ? <CaretDown size={11} /> : <CaretRight size={11} />}
        </span>
      )}
      {project && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />}
      <span className={clsx('min-w-0 flex-1 truncate', project ? 'text-ui font-semibold text-fg mobile:text-body' : 'text-caption font-semibold text-muted')}>{name}</span>
      {!open && running && !waiting && <Mark mark="running" />}
      {waiting > 0 && (
        <span role="img" aria-label={`${waiting} need${waiting === 1 ? 's' : ''} you`} title={`${waiting} chat${waiting === 1 ? '' : 's'} need${waiting === 1 ? 's' : ''} you`} className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-warn px-1 text-caption font-semibold leading-none tabular-nums text-bg">
          {waiting}
        </span>
      )}
      {(project || !open) && <span className={clsx('shrink-0 text-caption tabular-nums text-dim', !isMobile && 'group-focus-within:hidden group-hover:hidden')}>{count}</span>}
      <span className={clsx('-my-1 -mr-1 items-center', isMobile ? 'flex' : 'hidden group-focus-within:flex group-hover:flex')}>
        <button
          type="button"
          aria-label={`Actions for ${name}`}
          title="More"
          aria-haspopup="menu"
          onClick={(e) => {
            e.stopPropagation()
            const b = e.currentTarget.getBoundingClientRect()
            onMenu({ x: b.left, y: b.bottom + 4 })
          }}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-dim transition-colors hover:bg-tint/[0.08] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-9 mobile:w-9"
        >
          <DotsThree size={15} weight="bold" />
        </button>
        <RowAction label={label} onClick={() => void useThreads.getState().create(project ? group : null)}>
          <Plus size={13} />
        </RowAction>
      </span>
    </div>
  )
}

function MoreRow({ lined, job, label, onClick }: { lined: boolean; job?: boolean; label: string; onClick(): void }) {
  return (
    <button
      type="button"
      data-nav-row=""
      onClick={onClick}
      className={clsx(
        'flex h-7 w-full items-center rounded-md pr-2 text-left text-ui text-dim outline-none transition-colors hover:bg-tint/[0.05] hover:text-fg focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:h-11',
        lined ? (job ? 'pl-[63px]' : 'pl-[41px]') : job ? 'pl-[30px]' : 'pl-2'
      )}
    >
      {label}
    </button>
  )
}

export function ChatList() {
  const page = useApp((s) => s.page)
  const sessions = useThreads((s) => s.sessions)
  const projects = useThreads((s) => s.projects)
  const loaded = useThreads((s) => s.loaded)
  const activeId = useThreads((s) => s.activeId)
  const filter = useThreads((s) => s.filter)
  const collapsedIds = useThreads((s) => s.collapsed)
  const freshIds = useThreads((s) => s.ephemeralIds)
  const setCollapsed = useThreads((s) => s.setCollapsed)
  const approvals = useChatRuntime((s) => s.approvals)
  const questions = useChatRuntime((s) => s.questions)
  const runningIds = useChatRuntime((s) => s.runningIds)
  const gitChanges = useHarness((s) => s.gitChanges)
  const side = useSideBySide()

  const [renaming, setRenaming] = useState<string | null>(null)
  const [wide, setWide] = useState<ReadonlySet<string>>(new Set())
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; entries: MenuEntry[]; label: string } | null>(null)
  const { drag, justDragged, start } = useChatDrag()

  const q = filter.trim()
  const onChat = page === 'chat' && side
  const fresh = onChat && activeId && freshIds.includes(activeId) ? activeId : null
  const waiting = useMemo(() => new Set([...approvals, ...questions].map((x) => x.sessionId)), [approvals, questions])
  const running = useMemo(() => new Set(runningIds), [runningIds])
  const collapsed = useMemo(() => new Set(collapsedIds), [collapsedIds])
  const { pinned, byProject, loose, jobsOf, total } = useMemo(() => groupChats(sessions, new Set(projects.map((p) => p.id)), q, fresh), [sessions, projects, q, fresh])

  const markOf = (id: string): RowMark => (waiting.has(id) ? 'waiting' : running.has(id) ? 'running' : null)
  const jobMatters = (c: ChatSession) => c.id === activeId || markOf(c.id) !== null
  const matters = (c: ChatSession) => jobMatters(c) || (jobsOf.get(c.id) ?? []).some(jobMatters)

  const latest = useRef({ filtering: !!q, justDragged, start })
  latest.current = { filtering: !!q, justDragged, start }
  const actions = useMemo<RowActions>(
    () => ({
      open: (id) => !latest.current.justDragged() && useThreads.getState().setActiveId(id, { openPage: true, mobileOpen: true }),
      prefetch: prefetchChat,
      menu: (chat, at) => {
        hideTip()
        setMenu({ at, entries: chatMenu(chat, setRenaming), label: chat.title })
      },
      drag: (e, chat) => !latest.current.filtering && latest.current.start(e, chat),
      startRename: setRenaming,
      rename: (chat, title) => void useThreads.getState().rename(chat, title),
      archive: (id) => void useThreads.getState().archive(id, true),
      pin: (id, on) => void useThreads.getState().pin(id, on)
    }),
    []
  )

  const widen = (key: string, on: boolean) =>
    setWide((cur) => {
      const next = new Set(cur)
      if (on) next.add(key)
      else next.delete(key)
      return next
    })

  const more = (key: string, count: number, hidden: number, limit: number, lined: boolean, job = false) => {
    if (hidden) return <MoreRow lined={lined} job={job} label={`${hidden} more`} onClick={() => widen(key, true)} />
    return wide.has(key) && count > limit + 1 ? <MoreRow lined={lined} job={job} label="Show fewer" onClick={() => widen(key, false)} /> : null
  }

  const row = (c: ChatSession, group: string, lined: boolean, job: boolean, first: boolean) => (
    <ChatRow
      key={c.id}
      chat={c}
      group={group}
      lined={lined}
      job={job}
      mark={markOf(c.id)}
      changes={gitChanges[c.id] ?? 0}
      current={onChat && c.id === activeId}
      tabStop={first || c.id === activeId || renaming === c.id}
      renaming={renaming === c.id}
      dragged={drag?.chat.id === c.id}
      drop={drag?.target?.before === c.id ? 'before' : drag?.target?.after === c.id ? 'after' : null}
      actions={actions}
    />
  )

  const rows = (chats: ChatSession[], group: string, lined: boolean, limit: number) => {
    const cut = q ? FIRST_FILTERED : limit
    const list = wide.has(group) ? { shown: chats, more: 0 } : shortList(chats, cut, matters)
    return (
      <>
        {list.shown.map((c, i) => {
          const jobs = jobsOf.get(c.id)
          if (!jobs) return row(c, group, lined, false, !lined && i === 0)
          const key = `jobs:${c.id}`
          const some = wide.has(key) ? { shown: jobs, more: 0 } : shortList(jobs, FIRST_JOBS, jobMatters)
          return (
            <div key={c.id}>
              {row(c, group, lined, false, !lined && i === 0)}
              {some.shown.map((j) => row(j, group, lined, true, false))}
              {more(key, jobs.length, some.more, FIRST_JOBS, lined, true)}
            </div>
          )
        })}
        {more(group, chats.length, list.more, cut, lined)}
      </>
    )
  }

  const targeted = (group: string) => !!drag?.target && drag.target.group === group && !drag.target.before && !drag.target.after
  const openGroupMenu = (group: string, label: string) => (at: { x: number; y: number }) => setMenu({ at, entries: groupMenu(group), label })
  const shownProjects = q ? projects.filter((p) => byProject.has(p.id)) : projects
  const looseOpen = !!q || !collapsed.has(LOOSE_GROUP)
  const dropProject = drag?.target ? projects.find((p) => p.id === drag.target?.group) : undefined

  return (
    <div onKeyDown={moveFocus} onWheel={hideTip} className="pb-2">
      {pinned.length > 0 && (
        <section aria-label="Pinned">
          <Heading>Pinned</Heading>
          {rows(pinned, 'pinned', false, pinned.length)}
        </section>
      )}

      {shownProjects.length > 0 && (
        <section aria-label="Projects">
          {!q && <Heading>Projects</Heading>}
          {shownProjects.map((p: Project) => {
            const chats = byProject.get(p.id) ?? []
            const open = chats.length > 0 && (!!q || !collapsed.has(p.id))
            return (
              <div key={p.id}>
                <GroupRow
                  group={p.id}
                  name={p.name}
                  color={p.color}
                  title={p.folder ?? undefined}
                  count={chats.length}
                  waiting={countWaiting(chats, jobsOf, waiting)}
                  running={chats.some((c) => running.has(c.id) || (jobsOf.get(c.id) ?? []).some((j) => running.has(j.id)))}
                  open={open}
                  target={targeted(p.id)}
                  onToggle={chats.length && !q ? () => setCollapsed(p.id) : undefined}
                  onMenu={openGroupMenu(p.id, p.name)}
                />
                <AnimatePresence initial={false}>
                  {open && (
                    <motion.div
                      key="chats"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={FOLD}
                      className="relative overflow-hidden before:pointer-events-none before:absolute before:inset-y-0 before:left-[21px] before:z-10 before:w-px before:bg-line-strong"
                    >
                      {rows(chats, p.id, true, FIRST_IN_PROJECT)}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )
          })}
        </section>
      )}

      {projects.length > 0 ? (
        (loose.length > 0 || (drag && !q)) && (
          <section aria-label="No project" className="pt-1">
            <GroupRow
              group={LOOSE_GROUP}
              name="No project"
              count={loose.length}
              waiting={looseOpen ? 0 : countWaiting(loose, jobsOf, waiting)}
              running={loose.some((c) => running.has(c.id))}
              open={looseOpen}
              target={targeted(LOOSE_GROUP)}
              onToggle={q ? undefined : () => setCollapsed(LOOSE_GROUP)}
              onMenu={openGroupMenu(LOOSE_GROUP, 'No project')}
            />
            {looseOpen && rows(loose, LOOSE_GROUP, false, FIRST_IN_PROJECT)}
          </section>
        )
      ) : (
        <div className="pt-1">{rows(loose, LOOSE_GROUP, false, FIRST_ALONE)}</div>
      )}

      {loaded && !total && !projects.length && !q && <div className="px-3 py-6 text-center text-caption text-dim">Your chats will show here.</div>}
      {q && !total && <div className="px-3 py-4 text-center text-caption text-dim">No chats match “{q}”.</div>}

      <RowTip />
      {menu && <ContextMenu at={menu.at} entries={menu.entries} label={menu.label} onClose={() => setMenu(null)} />}
      {drag && (
        <div className="pointer-events-none fixed z-[70] max-w-64 rounded-lg border border-line-strong bg-elev-2 px-3 py-1.5 shadow-xl shadow-black/40" style={{ left: drag.x + 12, top: drag.y - 16 }}>
          <div className="flex items-center gap-2 text-ui text-fg">
            <ChatCircleDots size={13} className="shrink-0 text-dim" />
            <span className="truncate">{drag.chat.title}</span>
          </div>
          {drag.target && drag.target.group !== groupOf(drag.chat) && (
            <div className="mt-0.5 text-caption text-muted">
              Move to {dropProject?.name ?? 'No project'}
              {dropProject?.folder && !drag.chat.workspace && '. It will use that project’s folder.'}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
