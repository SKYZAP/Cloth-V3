import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Archive, ChatCircleDots, ClockCountdown, Export, FolderSimple, Palette, PencilSimple, Plus, PushPin, PushPinSlash, Trash, X } from '@phosphor-icons/react'
import type { ChatSession } from '@shared/types'
import { countWaiting, groupChats, shortList } from '@shared/chat-order'
import { useApp } from '@/lib/store'
import { timeShort } from '@/lib/format'
import { useChatRuntime } from '@/lib/chatRuntime'
import { prefetchChat } from '@/lib/chatCache'
import { groupShown, LOOSE_GROUP, useThreads } from '@/lib/threads'
import { isMobile, useSideBySide } from '@/lib/platform'
import { ContextMenu, type MenuEntry } from '@/components/ContextMenu'
import { groupOf, useChatDrag } from './drag'
import { ChatRow, RowTip, hideTip, type RowActions, type RowMark } from './ChatRow'
import { ProjectSwitcher, type SwitchItem } from './ProjectSwitcher'

const FIRST_IN_PROJECT = 5
const FIRST_ALONE = 25
const FIRST_FILTERED = 30
const FIRST_JOBS = 3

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
        icon: p ? <FolderSimple size={15} /> : <X size={13} />,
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
  return <div className="flex h-7 items-center px-2.5 pt-1 text-caption font-semibold text-muted">{children}</div>
}

function MoreRow({ job, label, onClick }: { job?: boolean; label: string; onClick(): void }) {
  return (
    <button
      type="button"
      data-nav-row=""
      onClick={onClick}
      className={`flex h-9 w-full items-center rounded-lg pr-2.5 text-left text-ui text-dim outline-none transition-colors hover:bg-tint/[0.05] hover:text-fg focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:h-11 ${job ? 'pl-8' : 'pl-2.5'}`}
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
  const shown = useThreads(groupShown)
  const freshIds = useThreads((s) => s.ephemeralIds)
  const showGroup = useThreads((s) => s.showGroup)
  const approvals = useChatRuntime((s) => s.approvals)
  const questions = useChatRuntime((s) => s.questions)
  const runningIds = useChatRuntime((s) => s.runningIds)
  const side = useSideBySide()

  const [renaming, setRenaming] = useState<string | null>(null)
  const [wide, setWide] = useState<ReadonlySet<string>>(new Set())
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; entries: MenuEntry[]; label: string } | null>(null)
  const { drag, overSwitcher, justDragged, start } = useChatDrag()

  const q = filter.trim()
  const onChat = page === 'chat' && side
  const fresh = onChat && activeId && freshIds.includes(activeId) ? activeId : null
  const waiting = useMemo(() => new Set([...approvals, ...questions].map((x) => x.sessionId)), [approvals, questions])
  const running = useMemo(() => new Set(runningIds), [runningIds])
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

  const more = (key: string, count: number, hidden: number, limit: number, job = false) => {
    if (hidden) return <MoreRow job={job} label={`${hidden} more`} onClick={() => widen(key, true)} />
    return wide.has(key) && count > limit + 1 ? <MoreRow job={job} label="Show fewer" onClick={() => widen(key, false)} /> : null
  }

  const row = (c: ChatSession, group: string, job: boolean, first: boolean) => (
    <ChatRow
      key={c.id}
      chat={c}
      group={group}
      job={job}
      mark={markOf(c.id)}
      when={timeShort(c.updatedAt)}
      current={onChat && c.id === activeId}
      tabStop={first || c.id === activeId || renaming === c.id}
      renaming={renaming === c.id}
      dragged={drag?.chat.id === c.id}
      drop={drag?.target?.before === c.id ? 'before' : drag?.target?.after === c.id ? 'after' : null}
      actions={actions}
    />
  )

  const rows = (chats: ChatSession[], group: string, limit: number) => {
    const list = wide.has(group) ? { shown: chats, more: 0 } : shortList(chats, limit, matters)
    return (
      <>
        {list.shown.map((c, i) => {
          const jobs = jobsOf.get(c.id)
          if (!jobs) return row(c, group, false, i === 0)
          const key = `jobs:${c.id}`
          const some = wide.has(key) ? { shown: jobs, more: 0 } : shortList(jobs, FIRST_JOBS, jobMatters)
          return (
            <div key={c.id}>
              {row(c, group, false, i === 0)}
              {some.shown.map((j) => row(j, group, true, false))}
              {more(key, jobs.length, some.more, FIRST_JOBS, true)}
            </div>
          )
        })}
        {more(group, chats.length, list.more, limit)}
      </>
    )
  }

  const chatsOf = (group: string) => (group === LOOSE_GROUP ? loose : (byProject.get(group) ?? []))
  const groupMark = (chats: ChatSession[]): RowMark => {
    if (countWaiting(chats, jobsOf, waiting)) return 'waiting'
    return countWaiting(chats, jobsOf, running) ? 'running' : null
  }
  const items: SwitchItem[] = [...projects, null].map((p) => {
    const id = p?.id ?? LOOSE_GROUP
    const chats = chatsOf(id)
    const newest = Math.max(0, ...chats.map((c) => c.updatedAt))
    return { id, name: p?.name ?? 'Other chats', mark: groupMark(chats), end: !p ? String(chats.length) : newest ? timeShort(newest) : '' }
  })
  const dropTo = drag?.target && drag.target.group !== groupOf(drag.chat) ? drag.target.group : null
  const dropProject = projects.find((p) => p.id === dropTo)
  const shownChats = chatsOf(shown)

  return (
    <div onKeyDown={moveFocus} onWheel={hideTip} className="pb-2">
      {pinned.length > 0 && (
        <section aria-label="Pinned" className="pb-1">
          <Heading>Pinned</Heading>
          {rows(pinned, 'pinned', pinned.length)}
        </section>
      )}

      {q ? (
        items
          .filter((it) => chatsOf(it.id).length)
          .map((it) => (
            <section key={it.id} aria-label={it.name}>
              {projects.length > 0 && <Heading>{it.name}</Heading>}
              {rows(chatsOf(it.id), it.id, FIRST_FILTERED)}
            </section>
          ))
      ) : projects.length > 0 ? (
        <>
          <ProjectSwitcher
            shown={shown}
            project={projects.find((p) => p.id === shown)}
            items={items}
            dragging={!!drag && overSwitcher}
            target={dropTo}
            onPick={showGroup}
            onMenu={(group, label, at) => setMenu({ at, entries: groupMenu(group), label })}
          />
          <section aria-label={items.find((it) => it.id === shown)?.name}>
            {rows(shownChats, shown, FIRST_IN_PROJECT)}
            {loaded && !shownChats.length && <div className="px-2.5 py-2 text-ui text-dim">No chats here yet.</div>}
          </section>
        </>
      ) : (
        <div className="pt-1">{rows(loose, LOOSE_GROUP, FIRST_ALONE)}</div>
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
          {dropTo && (
            <div className="mt-0.5 text-caption text-muted">
              Move to {dropProject?.name ?? 'Other chats'}
              {dropProject?.folder && !drag.chat.workspace && '. It will use that project’s folder.'}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
