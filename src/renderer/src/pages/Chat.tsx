import { lazy, Fragment, memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import {
  Archive,
  ArrowClockwise,
  ArrowCounterClockwise,
  DotsThree,
  ArrowDown,
  ArrowUp,
  ArrowBendDownRight,
  ArrowElbowDownLeft,
  ArrowElbowDownRight,
  ArrowSquareOut,
  Books,
  Brain,
  CaretDown,
  CaretLeft,
  CaretRight,
  Check,
  ClockCountdown,
  CornersIn,
  CornersOut,
  Export,
  Copy,
  FileText,
  FolderPlus,
  FolderSimple,
  GitBranch,
  GitFork,
  GlobeHemisphereWest,
  ListBullets,
  SidebarSimple,
  SlidersHorizontal,
  MagnifyingGlass,
  NotePencil,
  Paperclip,
  PencilSimple,
  Plus,
  Sparkle,
  Stop,
  TerminalWindow,
  Trash,
  X
} from '@phosphor-icons/react'
import type { Agent, ApprovalDecision, ChatSession, WorkspaceFile, Project, ContextUsage, PendingApproval, PendingNudge, PendingQuestion, PlanProposal, RagHit, Skill, SpecWorkflow, UiBlock, UiMessage, UiUsage } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { lruSet } from '@/lib/cache'
import { chatMessagesCache, chatUsageCache, prefetchChat } from '@/lib/chatCache'
import { resolveOverviewToggle, resolveOverviewUnpin, resolveSidebarToggle, useHarness } from '@/lib/harness'
import { ensureThreadsBridge, LOOSE_GROUP, useThreads } from '@/lib/threads'
import { attempt, useApp } from '@/lib/store'
import { openSwatchInPanel } from '@/lib/swatchNav'
import { loadUnsent, loadUnsentFiles, saveUnsent, saveUnsentFiles, takeDraft } from '@/lib/drafts'
import { copyMarkdown, copySelection, joinText, markdownFromPaste } from '@/lib/copy'
import { Button, Empty, Input, ListPane, confirmAction } from '@/components/ui'
import { Markdown } from '@/components/Markdown'
import { ReferenceCard, ToolTraceCard } from '@/components/ToolTrace'
import { SwatchBlock } from '@/components/SwatchBlock'
import { ActivityGroup, ChangedFiles, LiveUsage, PhaseDot, UsageNote } from '@/components/Activity'
import { useSince } from '@/lib/since'
import { AgentRunLine } from '@/components/AgentRun'
import { BackgroundJobLine, JobBranchPanel, JobBriefNote, JobReportsLine } from '@/components/JobLine'
import { groupTurn, planRun } from '@/lib/activity'
import { RunCard } from '@/components/RunCard'
import { Tooltip } from '@/components/Tooltip'
import { Logo } from '@/components/Logo'
import { ApprovalCard } from '@/components/ApprovalCard'
import { QuestionCard } from '@/components/QuestionCard'
import { WorkBar, WorkBarBody, WorkBarTrigger } from '@/components/WorkBar'
import { buildWorkBar } from '@/lib/workbar'
import { stageRecords } from '@/lib/stages'
import { SplitBack, SplitDetail, SplitRoot } from '@/components/SplitView'
import { isMobile, useSideBySide } from '@/lib/platform'
import { formatCost, formatTokens } from '@/lib/format'
import { agentCost } from '@/lib/agentCost'
import { ChatsHeader, ProjectDialog, ProjectHeader } from './chat/Projects'
import { Breadcrumb } from './chat/Switcher'
import { ordered } from '@shared/chat-order'
import { ContextMenu, type MenuEntry } from '@/components/ContextMenu'
import { ContainerPill } from './chat/ContainerChanges'
import { MAX_ATTACHMENTS, PendingAttachments, readAttachments, restorePending, SentAttachments, type Pending } from './chat/Attachments'
import { SidePanel, usePanelState, useSessionGitInfo } from './chat/SidePanel'
import { BottomDrawer } from './chat/BottomDrawer'
const ThreadOverview = lazy(() => import('./chat/ThreadOverview').then((m) => ({ default: m.ThreadOverview })))
import { SideChat } from './chat/SideChat'
import { ComposerPopover, FolderMenu } from './chat/StatusLine'
import { BranchWorktreeMenu } from './chat/BranchWorktreeMenu'
import { FileLinks } from '@/components/FileLink'
import { ChatBackdrop } from '@/components/ChatBackdrop'
import { showTab, shownTabs } from '@shared/panel-stack'
import { ComposerBar } from './chat/ComposerBar'
import { OpenSpecBar, OpenSpecStepCard } from './chat/OpenSpec'
import { PlanApprovalLine, PlanCard } from './chat/PlanCard'
import { RoundCard, StageDivider, StageGateCard } from './chat/Workflow'
import { SquadRoom, squadHint, useSquadRoom } from './chat/SquadRoom'
import { openSetupSection, openSpecDocs } from './chat/setupNav'
import { docsVersion, ticketProgress } from '@/lib/tickets'
import { cyclesPermission, nextModePatch, planStatus } from '@/lib/permissions'
import { drain, enqueue, promote, requeue, setNudges, unqueue, useQueue, type QueuedMessage } from '@/lib/queue'
import { attentionCountFor, useChatRuntime } from '@/lib/chatRuntime'
import { agentSlug, invokedSkills, mentionAt, mentionedAgents, SkillText, slashAt, unknownSkills } from './chat/slash'
import { AgentFace } from '@/components/AgentFace'

const SPRING_PRESS = { type: 'spring', stiffness: 700, damping: 14 } as const
/** A citation in a reply: [n], not a Markdown link [n](…). The same pattern Markdown turns into chips. */
const CITATION = /\[(\d{1,2})\](?!\()/g
const ENTER = { type: 'spring', stiffness: 260, damping: 28 } as const
/** The collapse key for the chats that belong to no project. */
const LOOSE = LOOSE_GROUP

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
    if (!loaded) void load().catch(() => undefined)
    void loadProjects().catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (reconnectTick > 0) void load().catch(() => undefined)
  }, [reconnectTick, load])

  // Another screen (first-run setup, notification, command palette) asked for a specific chat.
  const chatToOpen = useApp((s) => s.chatToOpen)
  useEffect(() => {
    if (!chatToOpen) return
    void api.chat.list().then((list) => {
      setSessions(list)
      if (list.some((s) => s.id === chatToOpen)) {
        setActiveIdRaw(chatToOpen, { mobileOpen: true })
      }
      useApp.setState({ chatToOpen: null })
    })
  }, [chatToOpen, setSessions, setActiveIdRaw])

  const active = sessions.find((s) => s.id === activeId) ?? null
  const q = filter.trim().toLowerCase()
  const shown = sessions.filter((s) => !q || s.title.toLowerCase().includes(q) || !!s.preview?.toLowerCase().includes(q))

  const search = useRef<HTMLInputElement>(null)
  const pageKeyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  pageKeyRef.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null
    const isEditing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || !!t.closest('.xterm'))
    // Alt+↑/↓ moves the open chat up or down its group (its place is then set by hand).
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

  // Right-click menus (mobile / narrow fallback) and renaming a chat in place.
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
      {/* On desktop, Projects & Threads live inside the unified left HarnessSidebar — no duplicate 280px ListPane! */}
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

/** Chats switched to Spec → Ship that wait for their first message (kept while you look at other chats). */
const specWaiting = new Set<string>()
/** Opens a chat with Spec → Ship picked: its first message is the idea it starts from (first-run setup uses it). */
export function armSpecShip(sessionId: string): void {
  specWaiting.add(sessionId)
}

function ChatView({
  session,
  project,
  running,
  onChange,
  projects,
  onArchive,
  onDelete,
  chats,
  onOpen,
  onNewChat,
  onFork
}: {
  session: ChatSession
  project: Project | null
  running: boolean
  onChange(s: ChatSession): void
  projects: Project[]
  onArchive(on: boolean): void
  onDelete(): void
  /** Every chat, for the header's switchers. */
  chats: ChatSession[]
  onOpen(id: string): void
  onNewChat(projectId: string | null): void
  onFork(session: ChatSession): void
}) {
  const toggleBottom = useHarness((s) => s.toggleBottom)
  const overviewOpen = useHarness((s) => s.overviewOpen)
  const setOverviewOpen = useHarness((s) => s.setOverviewOpen)
  const zenMode = useHarness((s) => s.zenMode)
  const setZenMode = useHarness((s) => s.setZenMode)
  const pendingDiffComment = useHarness((s) => s.pendingDiffComment)
  const consumeDiffComment = useHarness((s) => s.consumeDiffComment)
  const gitInfo = useSessionGitInfo(session)
  const titleInput = useRef<HTMLInputElement>(null)
  // The title is the chat switcher; Rename (in the ··· menu) turns it into a box to type in.
  const [renamingTitle, setRenamingTitle] = useState(false)
  useEffect(() => setRenamingTitle(false), [session.id])
  const cachedMsgs = chatMessagesCache.get(session.id)
  const [messages, setMessages] = useState<UiMessage[]>(() => cachedMsgs ?? [])
  const msgsSynced = useRef(cachedMsgs !== undefined)
  // The box starts with what was left unsent in this chat last time.
  const [draft, setDraft] = useState(() => loadUnsent(session.id))
  // A message another page started for this chat (Boards' "Open in chat"): in the box, ready to edit and send.
  useEffect(() => {
    const text = takeDraft(session.id)
    if (text) setDraft(text)
  }, [session.id])
  // Kept as you type (a moment after you stop), and on leaving the chat or closing Cloth, so it's never lost.
  const latestDraft = useRef(draft)
  latestDraft.current = draft
  useEffect(() => {
    const t = setTimeout(() => saveUnsent(session.id, draft), 300)
    return () => clearTimeout(t)
  }, [draft, session.id])
  useEffect(() => {
    const id = session.id
    const flush = () => saveUnsent(id, latestDraft.current)
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [session.id])
  const [approvals, setApprovals] = useState<PendingApproval[]>([])
  const [questions, setQuestions] = useState<PendingQuestion[]>([])
  const [workOpen, setWorkOpen] = useState(false)
  const [usage, setUsage] = useState<ContextUsage | null>(() => chatUsageCache.get(session.id) ?? null)
  const [compacting, setCompacting] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [skills, setSkills] = useState<Skill[]>([])
  const [slash, setSlash] = useState<{ query: string; start: number; end: number } | null>(null)
  const [slashIndex, setSlashIndex] = useState(0)
  const [savedAgents, setSavedAgents] = useState<Agent[]>([])
  const [mention, setMention] = useState<{ query: string; start: number; end: number } | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionFiles, setMentionFiles] = useState<string[]>([])
  const [altVersions, setAltVersions] = useState<Record<string, { versions: UiMessage[]; index: number }>>({})
  const pendingRegenUser = useRef<string | null>(null)
  const lastEscRef = useRef(0)
  const reconnectTick = useApp((s) => s.reconnectTick)
  const [attachments, setAttachments] = useState<Pending[]>([])
  // Attachments left unsent in this chat come back with its text; they're saved whenever they change, once loaded.
  const filesLoaded = useRef(false)
  useEffect(() => {
    let cancelled = false
    filesLoaded.current = false
    void loadUnsentFiles(session.id).then((files) => {
      if (cancelled) return
      if (files.length) setAttachments((cur) => [...files.map(restorePending), ...cur])
      filesLoaded.current = true
    })
    return () => {
      cancelled = true
    }
  }, [session.id])
  useEffect(() => {
    if (filesLoaded.current) void saveUnsentFiles(session.id, attachments)
  }, [attachments, session.id])
  const [dragging, setDragging] = useState(false)
  // A one-off prompt in the empty message box (after "Change the plan…"); cleared on send.
  const [hint, setHint] = useState<string | null>(null)
  // Messages written while the chat works: sent in order once it's free (lib/queue.ts).
  const queued = useQueue((s) => s.bySession[session.id]) ?? NO_QUEUE
  // Backup to the end-of-reply drain in ChatPage: whenever this chat stops working, its queue moves on.
  useEffect(() => {
    if (!running) void drain(session.id)
  }, [running, session.id])
  // Nudges the agent hasn't read yet (kept in step by ChatPage's 'nudges' events; fetched again when the chat opens).
  const nudges = useQueue((s) => s.nudges[session.id]) ?? NO_NUDGES
  useEffect(() => {
    void api.chat.nudges(session.id).then((p) => setNudges(session.id, p), () => undefined)
  }, [session.id])
  /** Hand a message to the running agent for its next step; if it isn't running after all, it waits in the queue. */
  const nudge = (m: Omit<QueuedMessage, 'id'>) =>
    void api.chat.nudge(session.id, m).catch((e: unknown) => {
      requeue(session.id, [m])
      const msg = e instanceof Error ? e.message : String(e)
      if (!/isn't running/i.test(msg)) useApp.getState().toast(`Couldn’t nudge, so it was queued: ${msg}`, 'error')
      else void drain(session.id)
    })
  /** Send a queued message now: while the chat works, as a nudge for its next step (nothing stops). */
  const sendNow = (m: QueuedMessage) => {
    if (!running) {
      promote(session.id, m.id)
      return void drain(session.id)
    }
    unqueue(session.id, m.id)
    nudge(m)
  }
  const editQueued = (m: QueuedMessage) => {
    unqueue(session.id, m.id)
    setDraft((d) => (d.trim() ? `${d}\n${m.text}` : m.text))
    textarea.current?.focus()
  }
  // Spec → Ship picked but not started: the next message is the idea it starts from.
  const [specArmed, setSpecArmedState] = useState(() => specWaiting.has(session.id))
  const setSpecArmed = (on: boolean) => {
    if (on) specWaiting.add(session.id)
    else specWaiting.delete(session.id)
    setSpecArmedState(on)
  }
  const flowRunning = !!session.workflow && session.workflow.stage !== 'done'
  if (specArmed && flowRunning) setSpecArmed(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const collections = useApp((s) => s.collections)
  const providers = useApp((s) => s.providers)
  const scroller = useRef<HTMLDivElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const mirror = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  /** The scroll position at the last scroll event: only a scroll upward leaves the bottom. */
  const lastTop = useRef(0)
  const [away, setAway] = useState(false)
  const [unseen, setUnseen] = useState(false)
  // Messages present when the chat opened render still; anything after animates in.
  const initialIds = useRef<Set<string> | null>(cachedMsgs ? new Set(cachedMsgs.map((m) => m.id)) : null)

  useEffect(() => {
    void api.skills.list().then(setSkills).catch(() => undefined)
  }, [])
  const [agent, setAgent] = useState<Agent | null>(null)
  useEffect(() => {
    if (!session.agentId) return setAgent(null)
    void api.agents.list().then((list) => setAgent(list.find((a) => a.id === session.agentId) ?? null), () => undefined)
  }, [session.agentId])
  // Saved agents the message can tag with @name.
  const loadAgents = () => void api.agents.list().then(setSavedAgents, () => undefined)
  useEffect(loadAgents, [])
  useEvent('agents', (e) => e.type === 'changed' && loadAgents())

  const pendingMsgs = useRef(new Map<string, UiMessage>())
  const msgRaf = useRef(0)
  const cancelPendingMsgs = () => {
    if (msgRaf.current) {
      cancelAnimationFrame(msgRaf.current)
      msgRaf.current = 0
    }
    pendingMsgs.current.clear()
  }
  const flushPendingMsgs = () => {
    msgRaf.current = 0
    if (!pendingMsgs.current.size) return
    const batch = new Map(pendingMsgs.current)
    pendingMsgs.current.clear()
    setMessages((ms) => {
      const next = ms.slice()
      for (const msg of batch.values()) {
        const i = next.findIndex((m) => m.id === msg.id)
        if (i < 0) next.push(msg)
        else next[i] = msg
      }
      return next
    })
  }

  useEffect(() => {
    if (msgsSynced.current) lruSet(chatMessagesCache, session.id, messages, 30)
  }, [session.id, messages])

  useEffect(() => {
    cancelPendingMsgs()
    let live = true
    void api.chat.messages(session.id).then((ms) => {
      if (!live) return
      msgsSynced.current = true
      lruSet(chatMessagesCache, session.id, ms, 30)
      initialIds.current = new Set(ms.map((m) => m.id))
      setMessages(ms)
    })
    void api.chat.pendingApprovals(session.id).then((as) => live && setApprovals(as))
    void api.chat.pendingQuestions(session.id).then((qs) => live && setQuestions(qs))
    setShowArchived(false)
    setAltVersions({})
    pendingRegenUser.current = null
    return () => {
      live = false
      cancelPendingMsgs()
    }
  }, [session.id])
  // Quietly re-sync after mobile/remote reconnect without losing unsent drafts or scroll.
  useEffect(() => {
    if (!reconnectTick) return
    void api.chat.messages(session.id).then((ms) => {
      msgsSynced.current = true
      lruSet(chatMessagesCache, session.id, ms, 30)
      setMessages(ms)
    }).catch(() => undefined)
    void api.chat.pendingApprovals(session.id).then(setApprovals).catch(() => undefined)
    void api.chat.pendingQuestions(session.id).then(setQuestions).catch(() => undefined)
  }, [reconnectTick, session.id])

  const refreshUsage = () =>
    void api.chat
      .contextUsage(session.id)
      .then((u) => {
        lruSet(chatUsageCache, session.id, u, 30)
        setUsage(u)
      })
      .catch(() => setUsage(null))
  useEffect(refreshUsage, [session.id, session.model?.modelId, session.contextLimit])

  useEvent('chat', (e) => {
    if (e.sessionId !== session.id) return
    // The model's limits changed (read again in the background), or the setup did: the meter looks again.
    if (e.type === 'setup') refreshUsage()
    if (e.type === 'message') {
      pendingMsgs.current.set(e.message.id, e.message)
      if (!msgRaf.current) msgRaf.current = requestAnimationFrame(flushPendingMsgs)
    }
    if (e.type === 'approval') setApprovals((as) => (as.some((a) => a.id === e.approval.id) ? as : [...as, e.approval]))
    if (e.type === 'approval-done') setApprovals((as) => as.filter((a) => a.id !== e.id))
    if (e.type === 'question') setQuestions((qs) => (qs.some((q) => q.id === e.question.id) ? qs : [...qs, e.question]))
    if (e.type === 'question-done') setQuestions((qs) => qs.filter((q) => q.id !== e.id))
    if (e.type === 'compacting') setCompacting(true)
    if (e.type === 'compacted') {
      cancelPendingMsgs()
      setCompacting(false)
      // Keep a message sent while summarising: it shows before it is saved, so the reload doesn't have it yet.
      void api.chat.messages(session.id).then((ms) =>
        setMessages((cur) => {
          const ids = new Set(ms.map((m) => m.id))
          const last = ms.at(-1)?.createdAt ?? 0
          return [...ms, ...cur.filter((m) => !ids.has(m.id) && m.createdAt > last)]
        })
      )
      refreshUsage()
      if (e.error) useApp.getState().toast(`Couldn't summarise: ${e.error}`, 'error')
    }
    if (e.type === 'end') {
      cancelPendingMsgs()
      setApprovals([])
      setQuestions([])
      refreshUsage()
      void api.chat.messages(session.id).then((ms) => {
        setMessages(ms)
        const uId = pendingRegenUser.current
        if (uId) {
          pendingRegenUser.current = null
          const ui = ms.findIndex((m) => m.id === uId)
          const nextReply = ui >= 0 ? ms[ui + 1] : undefined
          if (nextReply?.role === 'assistant') {
            setAltVersions((prev) => {
              const cur = prev[uId]
              if (!cur) return prev
              const versions = cur.versions.some((v) => v.id === nextReply.id)
                ? cur.versions.map((v) => (v.id === nextReply.id ? nextReply : v))
                : [...cur.versions, nextReply]
              return { ...prev, [uId]: { versions, index: versions.length - 1 } }
            })
          }
        }
      })
      if (e.error && !/abort/i.test(e.error)) useApp.getState().toast(e.error, 'error')
    }
  })

  useEffect(() => {
    if (!stick.current && messages.length) setUnseen(true)
  }, [messages])
  // Another chat opens at its newest message.
  useEffect(() => {
    stick.current = true
    setAway(false)
    setUnseen(false)
  }, [session.id])
  // The conversation grew or shrank without a scroll (a card folded, the last turn reloaded, nothing left to scroll):
  // "Jump to latest" shows only while there really is more below.
  useEffect(() => {
    const el = scroller.current
    const log = el?.firstElementChild
    if (!el || !log) return
    const check = () => {
      if (stick.current) el.scrollTop = el.scrollHeight
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
        stick.current = true
        setAway(false)
        setUnseen(false)
      }
    }
    const ro = new ResizeObserver(check)
    ro.observe(log)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: !running && initialIds.current && initialIds.current.size !== messages.length ? 'smooth' : 'auto' })
    }
  }, [messages, running])

  // Opening a chat puts the cursor in its message box (not on the phone: that would pop the keyboard).
  useEffect(() => {
    if (!isMobile) textarea.current?.focus()
    setHint(null)
  }, [session.id])

  useLayoutEffect(() => {
    const el = textarea.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(220, el.scrollHeight)}px`
  }, [draft])

  const [titling, setTitling] = useState(false)
  const update = async (patch: Partial<ChatSession>) => {
    // Show the change at once (a model, an effort, a mode); keep per-chat edits local by default.
    onChange({ ...session, ...patch })
    const s = await attempt(() => api.chat.update(session.id, patch, { local: true }))
    onChange(s ?? session)
  }

  // Skills are invoked inline: every "/name" in the message that names an installed skill.
  const known = useMemo(() => new Set(skills.map((sk) => sk.name)), [skills])
  const inline = useMemo(() => invokedSkills(draft, known), [draft, known])
  // Agents are tagged inline: every "@slug" that names a saved agent (not the one this chat runs as).
  const taggable = useMemo(() => savedAgents.filter((a) => a.id !== session.agentId), [savedAgents, session.agentId])
  const agentsBySlug = useMemo(() => new Map(taggable.map((a) => [agentSlug(a.name), a.name] as const)), [taggable])
  const slugs = useMemo(() => new Set(agentsBySlug.keys()), [agentsBySlug])
  const tagged = useMemo(() => mentionedAgents(draft, slugs), [draft, slugs])

  /** `later`: while the chat works, wait for the reply to finish instead of nudging it. */
  const send = async (text = draft, later = false) => {
    const t = text.trim()
    const files = attachments
    const withSkills = invokedSkills(t, known)
    const withAgents = mentionedAgents(t, slugs).map((slug) => agentsBySlug.get(slug)!)
    if (!t && !files.length) return
    // Still working: a nudge the agent reads after its current step, or (asked for) a message that waits for the reply to end.
    if (running) {
      const m = { text: t, skills: withSkills, agents: withAgents, attachments: files.map(({ name, mimeType, data }) => ({ name, mimeType, data })) }
      if (later) enqueue(session.id, m)
      else nudge(m)
      setDraft('')
      setHint(null)
      setSlash(null)
      setMention(null)
      setAttachments([])
      files.forEach((f) => f.preview && URL.revokeObjectURL(f.preview))
      return
    }
    if (specArmed) return startSpec(t, files.length > 0)
    stick.current = true
    setDraft('')
    setHint(null)
    setSlash(null)
    setMention(null)
    setAttachments([])
    const sent = await attempt(async () => {
      await api.chat.send(session.id, t, withSkills, files.map(({ name, mimeType, data }) => ({ name, mimeType, data })), withAgents)
      return true
    })
    // Keep what the user wrote and attached when the send is refused (an unreadable file, no model).
    if (!sent) {
      setDraft((d) => d || t)
      setAttachments(files)
    } else files.forEach((f) => f.preview && URL.revokeObjectURL(f.preview))
  }

  const attach = async (files: File[]) => {
    if (!files.length) return
    const room = MAX_ATTACHMENTS - attachments.length
    if (room <= 0) return void useApp.getState().toast(`Attach up to ${MAX_ATTACHMENTS} files at a time`, 'error')
    const { ok, errors } = await readAttachments(files.slice(0, room))
    if (files.length > room) errors.push(`Only the first ${room} file${room > 1 ? 's were' : ' was'} added (${MAX_ATTACHMENTS} at most)`)
    setAttachments((cur) => [...cur, ...ok])
    if (errors.length) useApp.getState().toast(errors.join(' · '), 'error')
    textarea.current?.focus()
  }
  // ─── Right Inspector Drawer (Changes, Preview, Plan, Files, Agents, Setup) ───
  const [panel, setPanel] = usePanelState()
  const prevPanelBeforeZen = useRef(false)
  const toggleSidebarExclusive = () => {
    const res = resolveSidebarToggle(panel.open, panel.tabs, overviewOpen)
    setOverviewOpen(res.overviewOpen)
    if (res.panelOpen && zenMode) setZenMode(false)
    if (res.tabs && res.activeTab) {
      setPanel({ open: res.panelOpen, tabs: res.tabs, stack: [res.activeTab], picker: res.picker ?? false })
    } else {
      setPanel({ open: res.panelOpen })
    }
  }
  const toggleOverviewExclusive = () => {
    const res = resolveOverviewToggle(panel.open, panel.tabs, shownTabs(panel, isMobile)[0], !!panel.picker, overviewOpen)
    setOverviewOpen(res.overviewOpen)
    if (res.tabs && res.activeTab) {
      setPanel({ open: res.panelOpen, tabs: res.tabs, stack: [res.activeTab], picker: res.picker ?? false })
    }
  }
  const unpinOverview = () => {
    const res = resolveOverviewUnpin(panel.tabs)
    setOverviewOpen(res.overviewOpen)
    setPanel({ open: res.panelOpen, tabs: res.tabs, stack: [res.activeTab], picker: res.picker })
  }
  const toggleZenFocus = () => {
    if (!zenMode) {
      prevPanelBeforeZen.current = panel.open
      setOverviewOpen(false)
      setPanel({ open: false })
      setZenMode(true)
    } else {
      setZenMode(false)
      if (prevPanelBeforeZen.current) setPanel({ open: true })
    }
  }
  const prevPanelOpen = useRef(panel.open)
  useEffect(() => {
    if (panel.open && !prevPanelOpen.current && !isMobile && window.innerWidth <= 1220) {
      useApp.getState().setSidebarFolded(true)
    }
    prevPanelOpen.current = panel.open
  }, [panel.open])
  const panelKeyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  panelKeyRef.current = (e: KeyboardEvent) => {
    // Ctrl+. toggles the right inspector drawer (auto-pinning Overview if open); on mobile Ctrl+` opens terminal.
    if (e.key === '.' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !isMobile) {
      e.preventDefault()
      toggleSidebarExclusive()
      return
    }
    if (isMobile && e.key === '`' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      setPanel(panel.open && shownTabs(panel, true).includes('terminal') ? { open: false } : { open: true, ...showTab(panel, 'terminal', true) })
    }
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => panelKeyRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Receive click-to-comment inline diff reviews (⌘↵) from GitPanel and send straight into this thread.
  const sendRef = useRef(send)
  sendRef.current = send
  useEffect(() => {
    if (!pendingDiffComment || pendingDiffComment.sessionId !== session.id) return
    const { seq, file, line, code, text } = pendingDiffComment
    consumeDiffComment(seq)
    const loc = line ? `${file}:${line}` : file
    const snippet = code.trim() ? `\n> \`${code.trim().slice(0, 140)}\`\n\n` : '\n\n'
    const formatted = `Review comment on \`${loc}\`:${snippet}${text}`
    if (session.model) {
      void sendRef.current(formatted)
      useApp.getState().toast(`Sent review comment on ${file.split('/').pop()}`, 'ok')
    } else {
      setDraft((d) => (d.trim() ? `${d}\n\n${formatted}` : formatted))
      textarea.current?.focus()
    }
  }, [pendingDiffComment, session.id, session.model, consumeDiffComment])
  // Shift+Tab switches between Chat and Plan while the message box has focus or nothing does (Spec → Ship is left from the mode menu).
  const cyclePermission = () => {
    // Spec → Ship still waiting for its first message: Shift+Tab goes back to Chat.
    if (specArmed) return setSpecArmed(false)
    const patch = nextModePatch(session)
    if (patch) void update(patch)
  }
  const permKeyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  permKeyRef.current = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return
    const active = document.activeElement
    const focus = active === textarea.current ? 'composer' : !active || active === document.body ? 'none' : 'other'
    // The message box handles its own keys (its menus take Tab first).
    if (focus === 'composer' || !cyclesPermission(e, focus)) return
    e.preventDefault()
    cyclePermission()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => permKeyRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const approvePlan = async (mode: 'auto' | 'manual') => {
    stick.current = true
    const s = await attempt(() => api.chat.approvePlan(session.id, mode))
    if (s) onChange(s)
  }
  const workflowAction = async (action: 'arm' | 'disarm' | 'stop' | 'docs') => {
    if (action === 'docs') return openSpecDocs()
    if (action === 'arm' || action === 'disarm') {
      setSpecArmed(action === 'arm')
      if (action === 'arm') textarea.current?.focus()
      return
    }
    const s = await attempt(() => api.chat.stopWorkflow(session.id))
    if (s) onChange(s)
  }
  /** The first message in Spec → Ship: start it with the message as the idea. */
  const startSpec = async (idea: string, hasFiles: boolean) => {
    if (!idea) return void useApp.getState().toast('Describe what you want to build to start Spec → Ship', 'error')
    if (hasFiles) return void useApp.getState().toast('Spec → Ship starts from text: remove the attachments, then send', 'error')
    stick.current = true
    setDraft('')
    setHint(null)
    const s = await attempt(() => api.chat.startWorkflow(session.id, idea))
    if (s) {
      setSpecArmed(false)
      onChange(s)
      openSpecDocs()
    } else setDraft(idea)
  }
  const answerRound = async (text: string) => {
    stick.current = true
    await attempt(() => api.chat.send(session.id, text))
  }
  const approveStage = async () => {
    stick.current = true
    const s = await attempt(() => api.chat.advanceWorkflow(session.id))
    if (s) onChange(s)
  }
  const fixFindings = async (text: string) => {
    stick.current = true
    await attempt(() => api.chat.send(session.id, text))
  }
  const setAutoContinue = async (on: boolean) => {
    const s = await attempt(() => api.chat.setWorkflowAutoContinue(session.id, on))
    if (s) onChange(s)
  }
  const reviseStage = () => {
    setHint('Say what to change')
    textarea.current?.focus()
  }
  const revisePlan = () => {
    setHint('Say what to change in the plan')
    textarea.current?.focus()
  }
  const attachWorkspaceFile = async (f: WorkspaceFile) => {
    const bytes = f.kind === 'image' && f.data ? Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)) : new TextEncoder().encode(f.text ?? '')
    await attach([new File([bytes], f.path.split('/').pop() || 'file', { type: f.mimeType ?? 'text/plain' })])
    if (isMobile) setPanel({ open: false })
  }
  const insertPath = (path: string) => {
    setDraft((d) => `${d}${d && !/\s$/.test(d) ? ' ' : ''}\`${path}\` `)
    if (isMobile) setPanel({ open: false })
    textarea.current?.focus()
  }
  const pickFolder = async () => {
    const [folder] = await api.app.pickPaths({ directory: true, title: 'Choose a folder for this chat' })
    if (folder) await update({ workspace: folder })
  }

  const unattach = (key: string) =>
    setAttachments((cur) => {
      const gone = cur.find((a) => a.key === key)
      if (gone?.preview) URL.revokeObjectURL(gone.preview)
      return cur.filter((a) => a.key !== key)
    })

  const exportMarkdown = () => {
    const md = messages
      .filter((m) => !m.archived)
      .map((m) => {
        const body = joinText(m.blocks).trim()
        if (!body) return ''
        return `### ${m.role === 'user' ? 'User' : m.model || 'Assistant'}\n\n${body}`
      })
      .filter(Boolean)
      .join('\n\n---\n\n')
    if (!md) return void useApp.getState().toast('Nothing to export yet', 'info')
    void copyMarkdown(md)
    useApp.getState().toast('Conversation copied as Markdown', 'ok')
  }

  const undoLatestEdit = () => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]
      if (m.role !== 'assistant' || m.archived) continue
      for (let j = m.blocks.length - 1; j >= 0; j--) {
        const b = m.blocks[j]
        if (b.type === 'tool' && b.trace.changes?.length) {
          void undo(b.trace.id)
          return
        }
      }
    }
    useApp.getState().toast('No file edit to undo in this chat', 'info')
  }

  const toggleWorktree = async () => {
    if (!session.workspace) return void useApp.getState().toast('Choose a folder for this chat first', 'info')
    if (session.worktree) return void setPanel({ open: true, ...showTab(panel, 'git', isMobile) })
    const res = await attempt(() => api.worktrees.start(session.id), 'Worktree branch created')
    if (res) {
      const fresh = (await api.chat.list()).find((c) => c.id === session.id)
      if (fresh) onChange(fresh)
    }
  }

  // Slash commands: built-in actions + installed "/name" skills.
  const builtinCommands = useMemo<BuiltinSlash[]>(
    () => [
      { id: 'plan', name: 'plan', description: session.permissions === 'plan' ? 'Switch back to Chat mode' : 'Switch to Plan mode (Shift+Tab)', run: () => cyclePermission() },
      { id: 'model', name: 'model', description: 'Switch the active chat model', run: () => useApp.getState().setPaletteOpen(true, 'Switch model: ') },
      { id: 'compact', name: 'compact', description: 'Summarise earlier messages to free context', run: () => void compactNow() },
      { id: 'strip', name: 'strip', description: 'Trim large tool outputs from context', run: () => void stripNow() },
      { id: 'fork', name: 'fork', description: 'Branch this conversation into a new chat', run: () => void forkChat() },
      { id: 'worktree', name: 'worktree', description: session.worktree ? 'Open worktree status in Git panel' : 'Isolate this chat in its own git worktree', run: () => void toggleWorktree() },
      { id: 'undo', name: 'undo', description: 'Undo the most recent agent file edit', run: () => undoLatestEdit() },
      {
        id: 'terminal',
        name: 'terminal',
        description: 'Toggle the worktree terminal drawer (Ctrl+`)',
        run: () => (isMobile ? setPanel(panel.open && shownTabs(panel, true).includes('terminal') ? { open: false } : { open: true, ...showTab(panel, 'terminal', true) }) : toggleBottom('terminal'))
      },
      { id: 'export', name: 'export', description: 'Copy this conversation as Markdown', run: () => exportMarkdown() },
      { id: 'clear', name: 'clear', description: 'Start a fresh chat in this project', run: () => onNewChat(session.projectId ?? null) },
      { id: 'new', name: 'new', description: 'Start a new chat in this project', run: () => onNewChat(session.projectId ?? null) }
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session.permissions, session.id, session.projectId, session.workspace, session.worktree, panel, messages]
  )
  const builtinNames = useMemo(() => new Set(builtinCommands.map((c) => c.name)), [builtinCommands])

  const slashItems = useMemo<SlashItem[]>(() => {
    if (!slash) return []
    const q = slash.query.toLowerCase()
    const cmds: SlashItem[] = builtinCommands
      .filter((c) => !q || c.name.includes(q) || c.description.toLowerCase().includes(q))
      .map((cmd) => ({ kind: 'cmd', cmd }))
    const sks: SlashItem[] = skills
      .filter((sk) => (sk.name === q || !inline.includes(sk.name)) && (!q || sk.name.includes(q) || sk.description.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.name.startsWith(q)) - Number(a.name.startsWith(q)) || a.name.localeCompare(b.name))
      .slice(0, 8)
      .map((skill) => ({ kind: 'skill', skill }))
    return [...cmds, ...sks]
  }, [slash, builtinCommands, skills, inline])
  // A "/name" that matches no skill or built-in command goes as plain text; say so (not while the menu is still open for it).
  const unknown = useMemo(
    () => (slash || !skills.length ? [] : unknownSkills(draft, new Set([...known, ...builtinNames]))),
    [slash, skills.length, draft, known, builtinNames]
  )

  const detectSlash = (value: string, caret: number) => {
    detectMention(value, caret)
    const at = slashAt(value, caret)
    if (!at) return setSlash(null)
    if (!slash) void api.skills.list().then(setSkills).catch(() => undefined)
    setSlash(at)
    setSlashIndex(0)
  }

  // Mentions: "@name" opens unified Files + Folders + Git + Knowledge + URL + Agents picker.
  useEffect(() => {
    if (!mention || !session.workspace) {
      setMentionFiles([])
      return
    }
    let cancelled = false
    void api.panel
      .searchFiles(session.id, mention.query, true)
      .then((files) => !cancelled && setMentionFiles(files.slice(0, 8)))
      .catch(() => !cancelled && setMentionFiles([]))
    return () => {
      cancelled = true
    }
  }, [mention, session.id, session.workspace])

  const mentionItems = useMemo<MentionItem[]>(() => {
    if (!mention) return []
    const q = mention.query.toLowerCase()
    const items: MentionItem[] = []
    const matchedAgents = taggable
      .map((a) => ({ agent: a, slug: agentSlug(a.name) }))
      .filter(({ agent: a, slug }) => (slug === q || !tagged.includes(slug)) && (!q || 'agents'.startsWith(q) || slug.includes(q) || a.name.toLowerCase().includes(q) || a.purpose.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.slug.startsWith(q)) - Number(a.slug.startsWith(q)) || Number(b.agent.name.toLowerCase().startsWith(q)) - Number(a.agent.name.toLowerCase().startsWith(q)) || a.agent.name.localeCompare(b.agent.name))
      .slice(0, 12)
    for (const entry of matchedAgents) items.push({ kind: 'agent', agent: entry.agent, slug: entry.slug })
    if (session.workspace) {
      const gitOpts: { label: string; description: string; insert: string }[] = [
        { label: 'git:diff', description: 'Review current uncommitted workspace changes', insert: 'Please inspect the current uncommitted `git diff` in this workspace. ' },
        { label: 'git:staged', description: 'Review currently staged git changes', insert: 'Please inspect the currently staged changes (`git diff --cached`). ' },
        { label: 'git:branch', description: 'Compare current branch against its base', insert: 'Please inspect the commits and diff on the current git branch. ' }
      ]
      for (const g of gitOpts) {
        if (!q || g.label.includes(q) || g.description.toLowerCase().includes(q)) items.push({ kind: 'git', ...g })
      }
      for (const path of mentionFiles.slice(0, q ? 8 : 5)) {
        items.push(path.endsWith('/') ? { kind: 'folder', path } : { kind: 'file', path })
      }
    }
    if (!q || 'url'.includes(q) || 'web'.includes(q) || 'fetch'.includes(q)) {
      items.push({ kind: 'url', label: 'url', description: 'Fetch and reference a web page in this turn' })
    }
    for (const col of collections) {
      const slug = col.name.toLowerCase()
      if (!q || `knowledge:${slug}`.includes(q) || slug.includes(q) || 'knowledge'.startsWith(q)) {
        items.push({ kind: 'knowledge', id: col.id, name: col.name, docs: col.docCount })
      }
    }
    return items
  }, [mention, session.workspace, mentionFiles, collections, taggable, tagged])

  const detectMention = (value: string, caret: number) => {
    const at = mentionAt(value, caret)
    if (!at) return setMention(null)
    if (!mention) loadAgents()
    setMention(at)
    setMentionIndex(0)
  }

  const pickMention = (item: MentionItem) => {
    if (!mention) return
    let insert = ''
    if (item.kind === 'agent') insert = `@${item.slug} `
    else if (item.kind === 'file' || item.kind === 'folder') insert = `\`${item.path}\` `
    else if (item.kind === 'git') insert = item.insert
    else if (item.kind === 'url') insert = 'Fetch and reference https://'
    else if (item.kind === 'knowledge') {
      insert = `Search the "${item.name}" knowledge collection for context. `
      if (!session.knowledgeEnabled || (session.collectionIds.length && !session.collectionIds.includes(item.id))) {
        const nextIds = session.collectionIds.length ? [...new Set([...session.collectionIds, item.id])] : []
        void update({ knowledgeEnabled: true, collectionIds: nextIds })
      }
    }
    const head = `${draft.slice(0, mention.start)}${insert}`
    setDraft(head + draft.slice(mention.end).replace(/^\s/, ''))
    setMention(null)
    requestAnimationFrame(() => {
      const el = textarea.current
      if (!el) return
      el.focus()
      el.setSelectionRange(head.length, head.length)
    })
  }

  const pickSlash = (item: SlashItem) => {
    if (!slash) return
    if (item.kind === 'cmd') {
      const cleaned = `${draft.slice(0, slash.start)}${draft.slice(slash.end).replace(/^\s/, '')}`
      setDraft(cleaned)
      setSlash(null)
      item.cmd.run()
      requestAnimationFrame(() => textarea.current?.focus())
      return
    }
    const head = `${draft.slice(0, slash.start)}/${item.skill.name} `
    setDraft(head + draft.slice(slash.end).replace(/^\s/, ''))
    setSlash(null)
    requestAnimationFrame(() => {
      const el = textarea.current
      if (!el) return
      el.focus()
      el.setSelectionRange(head.length, head.length)
    })
  }

  const decide = async (a: PendingApproval, decision: ApprovalDecision, reason?: string) => {
    await attempt(() => api.chat.resolveApproval(a.id, decision, reason))
    // "always" changes this chat's approval policy.
    if (decision === 'always') {
      const s = (await api.chat.list()).find((x) => x.id === session.id)
      if (s) onChange(s)
    }
  }

  const undo = async (toolCallId: string) => {
    try {
      setMessages(await api.chat.undoChange(session.id, toolCallId))
      useApp.getState().toast('Changes undone', 'ok')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!/changed since/.test(msg)) return void useApp.getState().toast(msg, 'error')
      if (!(await confirmAction(`${msg}.`, { title: 'Undo anyway?', confirmLabel: 'Overwrite newer changes', danger: true }))) return
      const ms = await attempt(() => api.chat.undoChange(session.id, toolCallId, true))
      if (ms) setMessages(ms)
    }
  }
  const compactNow = async () => {
    const ms = await attempt(() => api.chat.compact(session.id), 'Earlier messages summarised')
    if (ms) setMessages(ms)
  }
  const stripNow = async () => {
    const out = await attempt(() => api.chat.stripToolResults(session.id))
    if (!out) return
    setMessages(out.messages)
    refreshUsage()
    useApp.getState().toast(out.count ? `Removed ${out.count} tool result${out.count === 1 ? '' : 's'} from the context` : 'No tool results big enough to remove', out.count ? 'ok' : 'info')
  }

  // Auto-open the Swatches side panel on desktop when the active running chat publishes a swatch (Claude Artifacts ergonomics).
  const openedSwatches = useRef<Set<string>>(new Set())
  useEvent('swatches', (e) => {
    if (isMobile || !running || e.type !== 'changed' || !e.id) return
    const id = e.id
    if (openedSwatches.current.has(id)) return
    void api.swatches
      .list()
      .then((list) => {
        const hit = list.find((sw) => sw.id === id)
        if (hit && hit.sessionId === session.id) {
          openedSwatches.current.add(id)
          openSwatchInPanel(id)
        }
      })
      .catch(() => undefined)
  })
  // Spec → Ship hands each stage over with a fresh context, archiving the stages before it: those stay in place in the chat,
  // from the chat's first workflow on (a chat may run several, one after another).
  const flowStart = useMemo(() => (session.workflow ? messages.findIndex((m) => m.workflowStage === 'grill') : -1), [messages, session.workflow])
  const archived = useMemo(() => messages.filter((m, i) => m.archived && (flowStart < 0 || i < flowStart)), [messages, flowStart])
  const live = useMemo(() => messages.filter((m, i) => !m.archived || (flowStart >= 0 && i >= flowStart)), [messages, flowStart])
  // The current turn's plan and agent runs; stays as a summary after the turn until the next message is sent.
  const workBar = useMemo(() => buildWorkBar(messages), [messages])
  const flowBar = !!session.workflow && session.workflow.stage !== 'done'
  // What each Spec → Ship stage did and cost, for the work bar's stage rows.
  const stages = useMemo(() => (flowBar ? stageRecords(messages) : undefined), [flowBar, messages])
  // Tickets agents are working on now, for the board's In progress column.
  // Tickets being built and finished (agents at work, Build's todo list), and a version that moves mid-reply so ticked boxes show.
  const tix = useMemo(() => ticketProgress(messages), [messages])
  const docsAt = useMemo(() => docsVersion(messages), [messages])
  const specDocs = useMemo(() => (session.workflow ? { sessionId: session.id, slug: session.workflow.slug, version: docsAt, active: tix.active, finished: tix.finished } : undefined), [session.id, session.workflow, docsAt, tix])
  const openspecRun = session.openspec && session.openspec.step !== 'done' ? session.openspec : null
  const showBar = !!workBar || flowBar || !!openspecRun
  const squadRoom = useSquadRoom(session.workflow?.squadId)
  const awaiting = useMemo(() => new Set([...approvals, ...questions].map((a) => a.toolCallId).filter((x): x is string => !!x)), [approvals, questions])

  const regenerate = async (assistantId: string) => {
    const idx = messages.findIndex((m) => m.id === assistantId)
    const user = [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')
    const current = messages[idx]
    if (!user) return
    if (current?.role === 'assistant') {
      pendingRegenUser.current = user.id
      setAltVersions((prev) => {
        const cur = prev[user.id]
        const versions = cur
          ? cur.versions.some((v) => v.id === current.id)
            ? cur.versions
            : [...cur.versions, current]
          : [current]
        return { ...prev, [user.id]: { versions, index: versions.length - 1 } }
      })
    }
    setMessages((ms) => ms.slice(0, ms.indexOf(user)))
    await attempt(() => api.chat.resend(session.id, user.id))
    void api.chat.messages(session.id).then(setMessages)
  }

  const editAndResend = async (message: UiMessage) => {
    if (running) return
    const text = message.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('')
    const rewound = await attempt(() => api.chat.rewind(session.id, message.id))
    if (!rewound) return
    setMessages(rewound)
    setDraft(text)
    refreshUsage()
    requestAnimationFrame(() => {
      const el = textarea.current
      if (!el) return
      el.focus()
      el.setSelectionRange(text.length, text.length)
    })
  }

  const forkChat = async (upToMessageId?: string) => {
    const forked = await attempt(() => api.chat.fork(session.id, upToMessageId), 'Chat forked')
    if (forked) onFork(forked)
  }

  // The turns' buttons go through these, which never change: a streamed update then re-renders only the turn it changed.
  const latest = useRef({ regenerate, editAndResend, forkChat, undo, approvePlan, revisePlan, answerRound, approveStage, reviseStage, fixFindings, setAutoContinue })
  latest.current = { regenerate, editAndResend, forkChat, undo, approvePlan, revisePlan, answerRound, approveStage, reviseStage, fixFindings, setAutoContinue }
  const turnActions = useMemo(
    () => ({
      regenerate: (id: string) => void latest.current.regenerate(id),
      editAndResend: (m: UiMessage) => void latest.current.editAndResend(m),
      forkFrom: (id: string) => void latest.current.forkChat(id),
      undo: (toolCallId: string) => latest.current.undo(toolCallId),
      approvePlan: (mode: 'auto' | 'manual') => latest.current.approvePlan(mode),
      revisePlan: () => latest.current.revisePlan(),
      answerRound: (text: string) => latest.current.answerRound(text),
      approveStage: () => latest.current.approveStage(),
      reviseStage: () => latest.current.reviseStage(),
      fixFindings: (text: string) => latest.current.fixFindings(text),
      setAutoContinue: (on: boolean) => void latest.current.setAutoContinue(on)
    }),
    []
  )

  const provider = providers.find((p) => p.id === session.model?.providerId)
  const waiting = running && messages.at(-1)?.role === 'user'
  const noVision = !!provider && !provider.models.find((m) => m.id === session.model?.modelId)?.vision
  // File paths in the chat open in the side panel's file viewer when the chat has a folder.
  const fileLinks = useMemo(() => (session.workspace ? { root: session.workspace } : null), [session.workspace])

  const folderName = (session.worktree?.origin ?? session.workspace)?.split(/[\\/]/).pop()
  const isMac = !isMobile && window.cloth.platform === 'darwin'

  const overviewControlActive = !panel.open ? overviewOpen : !panel.picker && shownTabs(panel, isMobile)[0] === 'overview'

  return (
    <FileLinks.Provider value={fileLinks}>
    {/* Atelier Floating Stage: Center Thread Canvas (+ collapsible BottomDrawer) + Floating Right Inspector */}
    <div className={clsx('relative flex h-full min-w-0', isMobile ? 'bg-bg' : 'gap-2 bg-shell')}>
    <div className={clsx('flex h-full min-w-0 flex-1 flex-col overflow-hidden', !isMobile && 'atelier-pane bg-bg')}>
    <div
      className="relative isolate flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-bg"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        setDragging(false)
        void attach([...e.dataTransfer.files])
      }}
    >
      <ChatBackdrop />
      <AnimatePresence>
        {dragging && (
          <motion.div
            key="drop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-2 rounded-[20px] border-2 border-dashed border-crimson-line bg-bg/85 text-body text-fg backdrop-blur-sm"
          >
            <Paperclip size={26} className="text-muted" />
            Drop files or images to attach
          </motion.div>
        )}
      </AnimatePresence>

      {/* Atelier Detached Top Bar (Frosted Breadcrumb Pill + Trimmed Controls Island + Icon-Only Zen Focus) */}
      <header className={clsx('@container z-10 flex h-12 shrink-0 items-center justify-between gap-2 px-4 mobile:border-b mobile:border-line mobile:bg-bg/95 mobile:px-3', isMac && 'drag', isMac && zenMode && !isMobile && 'pl-[76px]')}>
        <div className="no-drag flex min-w-0 flex-1 items-center gap-2">
          <SplitBack />
          {renamingTitle ? (
            <input
              ref={titleInput}
              autoFocus
              aria-label="Chat title"
              className="min-w-0 flex-1 truncate rounded-md border border-crimson-line bg-bg px-2 py-1 text-body font-semibold tracking-tight outline-none"
              defaultValue={session.title}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => {
                setRenamingTitle(false)
                if (e.target.value.trim() && e.target.value !== session.title) void update({ title: e.target.value.trim() })
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') (e.preventDefault(), (e.currentTarget.value = session.title), e.currentTarget.blur())
              }}
            />
          ) : (
            <Breadcrumb session={session} project={project} projects={projects} chats={chats} showProject={!isMobile} onOpen={onOpen} onNewChat={onNewChat} />
          )}
          {session.titleSource && (
            <Tooltip content={titling ? 'Writing a title…' : 'Write a new title with AI'}>
              <button
                type="button"
                onClick={async () => {
                  setTitling(true)
                  await attempt(() => api.chat.retitle(session.id))
                  setTitling(false)
                }}
                disabled={titling}
                aria-label="Write a new title with AI"
                className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev hover:text-fg disabled:opacity-60 @[540px]:flex mobile:hidden"
              >
                <Sparkle size={14} className={titling ? 'animate-pulse text-fg' : undefined} />
              </button>
            </Tooltip>
          )}
          {session.archivedAt && (
            <Tooltip content="Unarchive thread">
              <button
                type="button"
                onClick={() => onArchive(false)}
                aria-label="Unarchive thread"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
              >
                <Archive size={15} />
              </button>
            </Tooltip>
          )}
          {session.container && <ContainerPill session={session} running={running} />}
        </div>

        {/* Right Harness Utility Controls (Trimmed Controls Island + Icon-Only Zen Focus) */}
        <div className="no-drag flex shrink-0 items-center gap-1.5">
          {!isMobile ? (
            <div className="inline-flex items-center gap-0.5 rounded-full border border-line bg-panel/85 p-[3px] backdrop-blur-md shadow-[0_6px_18px_-6px_rgb(0_0_0/0.5)]">
              {session.workspace && (
                <Tooltip content={`Open ${folderName ?? 'folder'} externally`}>
                  <button
                    type="button"
                    onClick={() => void attempt(() => api.app.openPath(session.workspace!))}
                    aria-label={`Open ${folderName ?? 'folder'} externally`}
                    className="flex h-7 w-7 items-center justify-center rounded-full text-dim transition-colors hover:bg-white/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
                  >
                    <ArrowSquareOut size={15} />
                  </button>
                </Tooltip>
              )}
              <Tooltip content={panel.open ? 'Toggle Overview tab' : 'Thread Overview'}>
                <button
                  type="button"
                  onClick={toggleOverviewExclusive}
                  aria-label="Toggle thread overview"
                  aria-pressed={overviewControlActive}
                  className={clsx(
                    'flex h-7 w-7 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                    overviewControlActive ? 'bg-elev-2 text-fg' : 'text-dim hover:bg-white/[0.07] hover:text-fg'
                  )}
                >
                  <ListBullets size={15} weight={overviewControlActive ? 'bold' : 'regular'} />
                </button>
              </Tooltip>
              <Tooltip content={panel.open ? 'Hide inspector (⌘⇧D)' : overviewOpen ? 'Pin Overview & open inspector (⌘⇧D)' : gitInfo.changes > 0 ? `Open inspector (${gitInfo.changes} changed) (⌘⇧D)` : 'Open Changes, Preview, Plan & Files (⌘⇧D)'}>
                <button
                  type="button"
                  onClick={toggleSidebarExclusive}
                  aria-label="Toggle side panel"
                  aria-pressed={panel.open}
                  className={clsx(
                    'relative flex h-7 w-7 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                    panel.open ? 'bg-elev-2 text-fg' : 'text-dim hover:bg-white/[0.07] hover:text-fg'
                  )}
                >
                  <SidebarSimple size={15} weight={panel.open ? 'fill' : 'regular'} className="-scale-x-100" />
                  {gitInfo.changes > 0 && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-ok" aria-hidden="true" />}
                </button>
              </Tooltip>
              <ChatMenu
                archived={!!session.archivedAt}
                projects={projects}
                projectId={session.projectId}
                onRename={() => setRenamingTitle(true)}
                onSetup={() => openSetupSection('knowledge')}
                onMove={(p) => void update({ projectId: p?.id ?? null, sortOrder: null, ...(p?.folder && !session.workspace ? { workspace: p.folder } : {}) })}
                onArchive={onArchive}
                onDelete={onDelete}
              />
            </div>
          ) : (
            <ChatMenu
              archived={!!session.archivedAt}
              projects={projects}
              projectId={session.projectId}
              onRename={() => setRenamingTitle(true)}
              onSetup={() => openSetupSection('knowledge')}
              onMove={(p) => void update({ projectId: p?.id ?? null, sortOrder: null, ...(p?.folder && !session.workspace ? { workspace: p.folder } : {}) })}
              onArchive={onArchive}
              onDelete={onDelete}
            />
          )}
          {!isMobile && (
            <Tooltip content={zenMode ? 'Exit Zen Focus' : 'Zen Focus'}>
              <button
                type="button"
                onClick={toggleZenFocus}
                aria-label="Toggle Zen Focus"
                aria-pressed={zenMode}
                className={clsx(
                  'flex h-8 w-8 items-center justify-center rounded-full border transition-colors backdrop-blur-md shadow-[0_6px_18px_-6px_rgb(0_0_0/0.5)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                  zenMode ? 'border-line-strong bg-elev-2 text-fg' : 'border-line bg-panel/85 text-dim hover:border-line-strong hover:text-fg'
                )}
              >
                {zenMode ? <CornersIn size={15} /> : <CornersOut size={15} />}
              </button>
            </Tooltip>
          )}
          {isMobile && (
            <Tooltip content={panel.open ? 'Hide the side panel' : 'Changes, files, terminal, preview and setup'}>
              <motion.button
                whileTap={{ scale: 0.88 }}
                transition={SPRING_PRESS}
                onClick={() => setPanel({ open: !panel.open })}
                aria-pressed={panel.open}
                aria-label="Toggle side panel"
                className={clsx('flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-elev-2', panel.open ? 'bg-elev-2 text-fg' : 'text-dim hover:text-fg')}
              >
                <SidebarSimple size={17} weight={panel.open ? 'fill' : 'regular'} className="-scale-x-100" />
              </motion.button>
            </Tooltip>
          )}
        </div>
      </header>

      {/* Floating Unpinned Overview Concept #1 (Strict mutual exclusivity: only renders when Right Sidebar is closed) */}
      {!isMobile && overviewOpen && !panel.open && (
        <section
          aria-label="Floating Thread Overview"
          className="absolute right-3.5 top-14 z-30 flex max-h-[calc(100%-72px)] w-[320px] flex-col overflow-hidden rounded-[14px] border border-line-strong bg-panel/95 shadow-[0_24px_56px_-12px_rgb(0_0_0/0.85)] backdrop-blur-xl"
        >
          <Suspense fallback={null}>
            <ThreadOverview
              session={session}
              messages={messages}
              gitChanges={gitInfo.changes}
              running={running}
              pinned={false}
              onPinToggle={() => {
                const res = resolveSidebarToggle(false, panel.tabs, true)
                setOverviewOpen(false)
                setPanel({
                  open: true,
                  tabs: res.tabs ?? [...panel.tabs, 'overview'],
                  stack: [res.activeTab ?? 'overview'],
                  picker: false
                })
              }}
              onClose={() => setOverviewOpen(false)}
              onOpenTab={(tab) => {
                setOverviewOpen(false)
                setPanel({ open: true, ...showTab(panel, tab, false) })
              }}
            />
          </Suspense>
        </section>
      )}

      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        onCopy={copySelection}
        // Attached images load after the scroll to the bottom and push the latest message down.
        onLoadCapture={(e) => {
          const el = e.currentTarget
          if (stick.current && e.target instanceof HTMLImageElement) el.scrollTo({ top: el.scrollHeight })
        }}
        onScroll={(e) => {
          const el = e.currentTarget
          // Near the bottom: following again. Scrolled up by the person: stop following. Cloth's own scrolls only go
          // down, so a smooth scroll still on its way (or chasing a streaming reply) never counts as leaving.
          const near = el.scrollHeight - el.scrollTop - el.clientHeight < 120
          if (near) stick.current = true
          else if (el.scrollTop < lastTop.current - 2) stick.current = false
          lastTop.current = el.scrollTop
          if (away === stick.current) setAway(!stick.current)
          if (stick.current && unseen) setUnseen(false)
        }}
      >
        {/* A chat log: screen readers announce new turns, and wait while a reply is still streaming. */}
        <div role="log" aria-label="Conversation" aria-live="polite" aria-busy={running} className={clsx('mx-auto w-[min(var(--chat-col),calc(100%-48px))] pt-6 mobile:w-[calc(100%-28px)] mobile:pt-4', showBar ? 'pb-[300px] mobile:pb-[240px]' : 'pb-[250px] mobile:pb-[190px]')}>
          {squadRoom && session.workflow && <SquadRoom room={squadRoom} flow={session.workflow} />}
          {!messages.length && <Welcome onPick={(t) => void send(t)} session={session} project={project} agent={agent} hasKnowledge={collections.length > 0 && session.knowledgeEnabled} />}
          {archived.length > 0 && (
            <div className="mb-6">
              <button onClick={() => setShowArchived(!showArchived)} className="mx-auto flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-caption text-dim transition-colors hover:border-line-strong hover:text-muted">
                <CaretRight size={11} className={clsx('transition-transform', showArchived && 'rotate-90')} />
                {showArchived ? 'Hide' : 'Show'} {archived.length} earlier message{archived.length === 1 ? '' : 's'}
              </button>
              {showArchived && (
                <div className="mt-6 opacity-55">
                  {archived.map((m) =>
                    m.role === 'user' ? <UserBubble key={m.id} message={m} fresh={false} /> : <AssistantTurn key={m.id} message={m} fresh={false} streaming={false} onRegenerate={() => undefined} awaiting={awaiting} />
                  )}
                </div>
              )}
            </div>
          )}
          <LiveUsage.Provider value={running ? liveUsage(live.at(-1), usage?.cost ?? 0) : null}>
          {live.map((m, i) => {
            const fresh = !!initialIds.current && !initialIds.current.has(m.id)
            const isTail = i === live.length - 1
            const offscreenOpt = !isTail && !fresh ? { contentVisibility: 'auto' as const, containIntrinsicSize: 'auto 180px' } : undefined
            return m.role === 'user' ? (
              <div key={m.id} style={offscreenOpt}>
                {m.summary !== undefined && !m.workflowStage && <SummaryDivider summary={m.summary} />}
                {m.workflowStage ? (
                  <StageDivider message={m} fresh={fresh} />
                ) : m.jobReports ? (
                  <JobReportsLine message={m} fresh={fresh} />
                ) : m.planApproval ? (
                  <PlanApprovalLine message={m} fresh={fresh} />
                ) : (
                  <UserBubble message={m} fresh={fresh} onEdit={running ? undefined : () => turnActions.editAndResend(m)} onFork={() => turnActions.forkFrom(m.id)} />
                )}
              </div>
            ) : (
              (() => {
                const prevUser = live[i - 1]?.role === 'user' ? live[i - 1] : undefined
                const alt = prevUser ? altVersions[prevUser.id] : undefined
                const shownMsg = !running && alt && alt.versions.length > 1 ? (alt.versions[alt.index] ?? m) : m
                const version =
                  !running && alt && alt.versions.length > 1 && prevUser
                    ? {
                        index: alt.index,
                        total: alt.versions.length,
                        onSelect: (nextIdx: number) =>
                          setAltVersions((prev) => {
                            const cur = prev[prevUser.id]
                            return cur ? { ...prev, [prevUser.id]: { ...cur, index: nextIdx } } : prev
                          })
                      }
                    : undefined
                return (
                  <div key={m.id} style={offscreenOpt}>
                    <AssistantTurn
                      message={shownMsg}
                      invoked={prevUser?.skills}
                      tagged={prevUser?.agents}
                      fresh={fresh}
                      streaming={running && isTail}
                      onRegenerate={() => turnActions.regenerate(m.id)}
                      awaiting={awaiting}
                      onUndo={running || m.archived ? undefined : turnActions.undo}
                      version={version}
                      plan={{ actionable: planStatus(live, i, running) === 'open', onApprove: turnActions.approvePlan, onRevise: turnActions.revisePlan }}
                      workflow={{ actionable: !running && isTail && !!session.workflow && session.workflow.stage !== 'done', onAnswer: turnActions.answerRound, onApprove: turnActions.approveStage, onRevise: turnActions.reviseStage, onFix: turnActions.fixFindings, flow: session.workflow, onAutoContinue: turnActions.setAutoContinue, docs: specDocs }}
                    />
                  </div>
                )
              })()
            )
          })}
          {session.origin?.kind === 'job' && session.worktree && <JobBranchPanel chatId={session.id} />}
          <AnimatePresence>
            {approvals.map((a) => (
              <ApprovalCard key={a.id} approval={a} permissions={session.permissions} onDecide={(d, reason) => decide(a, d, reason)} />
            ))}
            {questions.map((q) => (
              <QuestionCard key={q.id} question={q} onAnswer={(answer) => attempt(() => api.chat.answerQuestion(q.id, answer)).then(() => undefined)} />
            ))}
          </AnimatePresence>
          <AnimatePresence>
            {compacting && (
              <motion.div key="compacting" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mb-9 flex items-center justify-center gap-2 text-ui text-dim">
                <NotePencil size={14} />
                <span className="shimmer-text">Summarising earlier conversation</span>
              </motion.div>
            )}
          </AnimatePresence>
          <AnimatePresence>
            {waiting && (
              <motion.div key="thinking" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={ENTER} className="mb-7 flex items-center gap-2 text-ui text-dim">
                <Brain size={14} />
                <span className="shimmer-text">Thinking</span>
              </motion.div>
            )}
          </AnimatePresence>
          {running && <WritingLine tail={live.at(-1)} />}
          </LiveUsage.Provider>
        </div>
      </div>

      <AnimatePresence>
        {away && messages.length > 0 && (
          <motion.button
            key="jump"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.18 }}
            onClick={() => {
              stick.current = true
              setUnseen(false)
              scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
            }}
            className={clsx('absolute left-1/2 z-30', showBar ? 'bottom-[220px] mobile:bottom-[200px]' : 'bottom-[170px] mobile:bottom-[150px]', 'flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-line-strong bg-panel px-3 text-caption text-muted shadow-lg shadow-black/40 hover:text-fg')}
          >
            <ArrowDown size={13} />
            {unseen && running ? 'New output' : 'Jump to latest'}
          </motion.button>
        )}
      </AnimatePresence>

      {/* Composer: floats over a gradient fade — no divider line */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 has-[[role=menu]]:z-40 has-[[role=dialog]]:z-40 has-[[role=listbox]]:z-40 bg-gradient-to-b from-transparent via-bg/90 via-40% to-bg pb-[22px] pt-12 mobile:pb-2.5 mobile:pt-8">
        {/* The current turn's plan and agents, just above the message box. Opening it grows upward. */}
        <AnimatePresence>
          {openspecRun && (
            <div key="openspec" className="pointer-events-auto mx-auto mb-2 w-[min(var(--chat-col),calc(100%-48px))] mobile:w-[calc(100%-20px)]">
              <OpenSpecBar
                run={openspecRun}
                running={running}
                onWait={(on) => void update({ openspec: { ...openspecRun, waitAfterPropose: on, ...(on ? {} : { awaitingReview: false }) } })}
                onStop={() => {
                  if (running) void api.chat.abort(session.id)
                  void update({ openspec: null })
                }}
              />
            </div>
          )}
          {isMobile && (!!workBar || flowBar) && (
            <div key="workbar" className="pointer-events-auto mx-auto mb-2 w-[min(var(--chat-col),calc(100%-48px))] mobile:w-[calc(100%-20px)]">
              <WorkBar bar={workBar} flow={session.workflow} stages={stages} onAutoContinue={(on) => void setAutoContinue(on)} />
            </div>
          )}
        </AnimatePresence>
        <div
          className={clsx(
            'group/composer pointer-events-auto relative mx-auto w-[min(var(--chat-col),calc(100%-48px))] rounded-[14px] mobile:w-[calc(100%-20px)] border transition-all duration-200',
            'bg-gradient-to-b from-[#1e1e23] via-elev to-[#19191d]',
            running
              ? 'border-crimson/30 shadow-[0_24px_56px_-12px_rgb(0_0_0/0.8),0_0_28px_-10px_rgb(239_61_92/0.28),inset_0_1px_0_rgb(255_255_255/0.06)]'
              : 'border-line-strong shadow-[0_20px_48px_-12px_rgb(0_0_0/0.72),0_4px_14px_rgb(0_0_0/0.45),inset_0_1px_0_rgb(255_255_255/0.055)] focus-within:border-white/20 focus-within:shadow-[0_24px_56px_-12px_rgb(0_0_0/0.78),0_4px_16px_rgb(0_0_0/0.5),inset_0_1px_0_rgb(255_255_255/0.07)]'
          )}
        >
          <div className="loom-orbit-ring" data-streaming={running ? 'true' : 'false'} aria-hidden="true" />
          {/* Tier 1 (Loom Ribbon): Expandable steps inside upper monolith seam + unified magnetic micro-rail */}
          {!isMobile && (
            <>
              <AnimatePresence initial={false}>
                {workOpen && (!!workBar || flowBar) && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ type: 'spring', stiffness: 320, damping: 32 }}
                    className="overflow-hidden rounded-t-[14px] border-b border-line bg-bg/50"
                  >
                    <WorkBarBody bar={workBar} flow={session.workflow} stages={stages} onAutoContinue={(on) => void setAutoContinue(on)} />
                  </motion.div>
                )}
              </AnimatePresence>
              <div
                className={clsx(
                  'flex flex-wrap items-center justify-between gap-2 border-b border-line bg-white/[0.015] px-3.5 py-1.5 text-caption',
                  !(workOpen && (!!workBar || flowBar)) && 'rounded-t-[14px]'
                )}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <ComposerPopover
                    width={360}
                    sheetTitle="Folder"
                    trigger={(open, toggle) => (
                      <button
                        type="button"
                        onClick={toggle}
                        aria-haspopup="dialog"
                        aria-expanded={open}
                        aria-label={`Folder: ${folderName ?? 'none chosen'}`}
                        className={clsx(
                          'inline-flex h-6 min-w-0 items-center gap-1.5 rounded px-1.5 transition-colors',
                          open ? 'bg-white/[0.08] text-fg' : 'text-dim hover:bg-white/[0.05] hover:text-fg'
                        )}
                      >
                        <FolderSimple size={13} className="shrink-0" />
                        <span className="max-w-[160px] truncate">{project?.name ?? folderName ?? 'Workspace'}</span>
                        <span className="opacity-40">·</span>
                        <span className="text-fg">
                          {session.container ? 'Linux Docker' : session.worktree ? 'Worktree' : session.workspace ? 'Local' : 'No folder'}
                        </span>
                        <CaretDown size={10} className="shrink-0 opacity-70" />
                      </button>
                    )}
                  >
                    {() => <FolderMenu session={session} update={update} />}
                  </ComposerPopover>
                  {(gitInfo.repo || gitInfo.branch || session.worktree) && (
                    <>
                      <span className="text-dim/35" aria-hidden="true">|</span>
                      <ComposerPopover
                        width={360}
                        sheetTitle="Branch & Worktree"
                        trigger={(open, toggle) => (
                          <button
                            type="button"
                            onClick={toggle}
                            aria-haspopup="dialog"
                            aria-expanded={open}
                            aria-label={`Branch: ${gitInfo.branch ?? session.worktree?.branch ?? 'detached HEAD'}`}
                            title="Switch branch or worktree"
                            className={clsx(
                              'inline-flex h-6 min-w-0 items-center gap-1 rounded px-1.5 font-mono text-micro transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                              open ? 'bg-white/[0.08] text-fg' : 'text-dim hover:bg-white/[0.05] hover:text-fg'
                            )}
                          >
                            <GitBranch size={12} className={clsx('shrink-0', session.worktree ? 'text-ok' : undefined)} />
                            <span className="max-w-[200px] truncate">{gitInfo.branch ?? session.worktree?.branch ?? 'detached HEAD'}</span>
                            <CaretDown size={10} className={clsx('shrink-0 opacity-60 transition-transform', open && 'rotate-180')} />
                          </button>
                        )}
                      >
                        {(close) => (
                          <BranchWorktreeMenu
                            session={session}
                            currentBranch={gitInfo.branch ?? session.worktree?.branch ?? null}
                            running={running}
                            onSessionChange={(s) => {
                              onChange(s)
                              gitInfo.refresh()
                            }}
                            onGitChanged={() => gitInfo.refresh()}
                            onClose={close}
                          />
                        )}
                      </ComposerPopover>
                    </>
                  )}
                  {gitInfo.changes > 0 && (
                    <>
                      <span className="text-dim/35" aria-hidden="true">|</span>
                      <div className="flex items-center gap-2 font-mono text-micro tabular-nums">
                        <span className="text-dim">
                          {gitInfo.changes} {gitInfo.changes === 1 ? 'file' : 'files'} changed
                        </span>
                        <button
                          type="button"
                          onClick={() => setPanel({ open: true, stack: ['git'], sizes: [1], focus: 0 })}
                          className="font-sans text-caption font-medium text-fg underline decoration-white/25 underline-offset-4 transition-colors hover:decoration-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
                        >
                          Review
                        </button>
                      </div>
                    </>
                  )}
                </div>
                {(!!workBar || flowBar) && (
                  <WorkBarTrigger bar={workBar} flow={session.workflow} open={workOpen} onToggle={() => setWorkOpen((o) => !o)} />
                )}
              </div>
            </>
          )}
          <AnimatePresence>
            {slash && <SlashMenu key="slash" items={slashItems} totalSkills={skills.length} index={slashIndex} query={slash.query} onPick={pickSlash} onHover={setSlashIndex} />}
            {mention && <AgentMenu key="mention" items={mentionItems} totalAgents={taggable.length} hasWorkspace={!!session.workspace} index={mentionIndex} query={mention.query} onPick={pickMention} onHover={setMentionIndex} />}
          </AnimatePresence>
          <NudgeList items={nudges} approving={approvals.length > 0 || questions.length > 0} onRemove={(n) => void api.chat.unnudge(session.id, n.id).catch(() => undefined)} />
          <QueuedList items={queued} running={running} onSendNow={sendNow} onEdit={editQueued} onRemove={(m) => unqueue(session.id, m.id)} />
          <PendingAttachments items={attachments} onRemove={unattach} noVision={noVision} />
          <div className="relative">
          {(inline.length > 0 || tagged.length > 0) && (
            <div ref={mirror} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words px-[18px] pb-1.5 pt-4 text-body leading-relaxed text-fg [scrollbar-gutter:stable]">
              <SkillText text={`${draft}\u200b`} known={known} agents={agentsBySlug} />
            </div>
          )}
          <textarea
            ref={textarea}
            onScroll={(e) => mirror.current && (mirror.current.scrollTop = e.currentTarget.scrollTop)}
            value={draft}
            onPaste={(e) => {
              const files = [...e.clipboardData.files]
              if (files.length) {
                e.preventDefault()
                void attach(files)
                return
              }
              // Formatted text (a web page, a document, an email) comes in as Markdown, keeping its lists, links and code.
              const markdown = markdownFromPaste(e.clipboardData.getData('text/plain'), e.clipboardData.getData('text/html'))
              if (!markdown) return
              e.preventDefault()
              // As typing does, so Ctrl+Z takes it back out.
              document.execCommand('insertText', false, markdown)
            }}
            onChange={(e) => {
              setDraft(e.target.value)
              detectSlash(e.target.value, e.target.selectionStart)
            }}
            onSelect={(e) => {
              const el = e.currentTarget
              if (slash && (el.selectionStart < slash.start || el.selectionStart !== el.selectionEnd)) setSlash(null)
              if (mention && (el.selectionStart < mention.start || el.selectionStart !== el.selectionEnd)) setMention(null)
            }}
            onBlur={() =>
              setTimeout(() => {
                setSlash(null)
                setMention(null)
              }, 120)
            }
            onKeyDown={(e) => {
              if (mention && mentionItems.length) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault()
                  setMentionIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : mentionItems.length - 1)) % mentionItems.length)
                  return
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault()
                  pickMention(mentionItems[Math.min(mentionIndex, mentionItems.length - 1)])
                  return
                }
              }
              if (mention && e.key === 'Escape') {
                e.preventDefault()
                setMention(null)
                return
              }
              if (slash && slashItems.length) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault()
                  setSlashIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : slashItems.length - 1)) % slashItems.length)
                  return
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault()
                  pickSlash(slashItems[Math.min(slashIndex, slashItems.length - 1)])
                  return
                }
              }
              if (slash && e.key === 'Escape') {
                e.preventDefault()
                setSlash(null)
                return
              }
              if (e.key === 'Escape' && running) {
                const now = Date.now()
                if (now - lastEscRef.current < 450) {
                  lastEscRef.current = 0
                  e.preventDefault()
                  void api.chat.abort(session.id)
                } else {
                  lastEscRef.current = now
                  useApp.getState().toast('Press Esc again to stop', 'info')
                }
                return
              }
              if (cyclesPermission(e, 'composer')) {
                e.preventDefault()
                cyclePermission()
                return
              }
              // Phones: Enter is a newline; the send button sends.
              // While it works: Enter nudges, Alt+Enter queues for after the reply.
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !isMobile) {
                e.preventDefault()
                void send(draft, e.altKey)
              }
            }}
            rows={1}
            placeholder={!session.model ? 'Pick a model below to start' : specArmed ? 'Describe what you want to build. Spec → Ship starts when you send it.' : (hint ?? squadHint(squadRoom, session.workflow) ?? 'Ask anything — / for commands & skills, @ for files & agents')}
            className={clsx(
              'relative block max-h-[220px] w-full resize-none bg-transparent px-[18px] pb-1.5 pt-4 text-body leading-relaxed text-fg outline-none [scrollbar-gutter:stable] placeholder:text-dim focus-visible:outline-none',
              (inline.length > 0 || tagged.length > 0) && 'text-transparent caret-fg'
            )}
          />
          </div>
          {unknown.length > 0 && (
            <div className="truncate px-[18px] pb-0.5 text-caption text-dim" role="status">
              No skill called {unknown.join(', ')}. It will be sent as text.
            </div>
          )}
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              void attach([...(e.target.files ?? [])])
              e.target.value = ''
            }}
          />
          <ComposerBar
            session={session}
            update={update}
            usage={usage}
            compacting={compacting}
            onCompact={() => void compactNow()}
            onStrip={() => void stripNow()}
            attach={{ count: attachments.length, onClick: () => fileInput.current?.click() }}
            onWorkflow={workflowAction}
            specArmed={specArmed}
            send={<SendButton running={running} queue={running && (!!draft.trim() || attachments.length > 0)} disabled={!running && ((!draft.trim() && !attachments.length) || !session.model)} onSend={() => void send()} onLater={() => void send(draft, true)} onStop={() => void api.chat.abort(session.id)} />}
          />
        </div>
      </div>
    </div>
    {!isMobile && <BottomDrawer session={session} onPickFolder={() => void pickFolder()} />}
    </div>
    {panel.open && (
      <SidePanel
        session={session}
        messages={messages}
        update={update}
        state={panel}
        set={setPanel}
        gitChanges={gitInfo.changes}
        running={running}
        onUnpinOverview={unpinOverview}
        onAttach={(f) => void attachWorkspaceFile(f)}
        onInsert={insertPath}
        onPickFolder={() => void pickFolder()}
      />
    )}
    {!isMobile && <SideChat sessionId={session.id} sessionTitle={session.title} />}
    </div>
    </FileLinks.Provider>
  )
}

/** The chat header's ··· menu: rename, thread setup, move to a project, archive, and delete. */
function ChatMenu({ archived, projects, projectId, onRename, onSetup, onMove, onArchive, onDelete }: { archived: boolean; projects: Project[]; projectId: string | null; onRename(): void; onSetup(): void; onMove(p: Project | null): void; onArchive(on: boolean): void; onDelete(): void }) {
  const [open, setOpen] = useState<'menu' | 'move' | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    ref.current?.querySelector<HTMLElement>('[role=menuitem], [role=menuitemradio]')?.focus()
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(null)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null)
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  const item = 'flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-ui text-fg transition-colors hover:bg-elev-2 focus-visible:bg-elev-2 focus-visible:outline-none'
  const run = (fn: () => void) => () => {
    setOpen(null)
    fn()
  }
  return (
    <div ref={ref} className="relative shrink-0">
      <Tooltip content="More">
        <button
          type="button"
          onClick={() => setOpen((o) => (o ? null : 'menu'))}
          aria-haspopup="menu"
          aria-expanded={!!open}
          aria-label="Chat actions"
          className="flex h-7 w-7 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
        >
          <DotsThree size={16} weight="bold" />
        </button>
      </Tooltip>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-40 mt-1 w-60 rounded-xl border border-line-strong bg-panel p-1 shadow-[0_20px_50px_-10px_rgb(0_0_0/0.8)]">
          {open === 'menu' ? (
            <>
              <button role="menuitem" className={item} onClick={run(onRename)}>
                <PencilSimple size={15} className="text-muted" /> Rename
              </button>
              <button role="menuitem" className={item} onClick={run(onSetup)}>
                <SlidersHorizontal size={15} className="text-muted" /> Thread setup
              </button>
              <button role="menuitem" className={item} onClick={() => setOpen('move')}>
                <FolderSimple size={15} className="text-muted" /> <span className="flex-1">Move to project</span> <CaretRight size={11} className="text-dim" />
              </button>
              <button role="menuitem" className={item} onClick={run(() => onArchive(!archived))}>
                {archived ? <ArrowCounterClockwise size={15} className="text-muted" /> : <Archive size={15} className="text-muted" />}
                <span className="flex-1">{archived ? 'Unarchive' : 'Archive'}</span>
                {!isMobile && <span className="font-mono text-micro text-dim">Ctrl+E</span>}
              </button>
              <div className="mx-1.5 my-1 border-t border-line" />
              <button role="menuitem" className={clsx(item, 'text-danger')} onClick={run(onDelete)}>
                <Trash size={15} /> Delete…
              </button>
            </>
          ) : (
            <>
              <button role="menuitem" className={clsx(item, 'text-muted')} onClick={() => setOpen('menu')}>
                <CaretRight size={11} className="rotate-180" /> Move to project
              </button>
              <div className="mx-1.5 my-1 border-t border-line" />
              <div className="max-h-64 overflow-y-auto">
                {[null, ...projects].map((p) => {
                  const on = (p?.id ?? null) === projectId
                  return (
                    <button key={p?.id ?? 'none'} role="menuitemradio" aria-checked={on} className={item} onClick={run(() => onMove(p))}>
                      {p ? <FolderSimple size={15} weight="fill" style={{ color: p.color }} /> : <X size={13} className="text-dim" />}
                      <span className="flex-1 truncate">{p?.name ?? 'No project'}</span>
                      {on && <Check size={13} className="text-crimson-hi" />}
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

type BuiltinSlash = { id: string; name: string; description: string; run(): void }
type SlashItem = { kind: 'cmd'; cmd: BuiltinSlash } | { kind: 'skill'; skill: Skill }
type MentionItem =
  | { kind: 'git'; label: string; description: string; insert: string }
  | { kind: 'folder'; path: string }
  | { kind: 'file'; path: string }
  | { kind: 'url'; label: string; description: string }
  | { kind: 'knowledge'; id: string; name: string; docs: number }
  | { kind: 'agent'; agent: Agent; slug: string }

function SlashMenu({ items, totalSkills, index, query, onPick, onHover }: { items: SlashItem[]; totalSkills: number; index: number; query: string; onPick(item: SlashItem): void; onHover(i: number): void }) {
  const firstSkill = items.findIndex((it) => it.kind === 'skill')
  const activeIndex = items.length ? Math.min(index, items.length - 1) : 0
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])
  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, scale: 0.98, transition: { duration: 0.12 } }}
      transition={{ type: 'spring', stiffness: 520, damping: 34 }}
      style={{ transformOrigin: 'bottom left' }}
      className="absolute bottom-full left-0 z-30 mb-2 w-[min(480px,100%)] overflow-hidden rounded-xl border border-line-strong bg-elev shadow-[0_16px_40px_-12px_rgb(0_0_0/0.75)]"
      onMouseDown={(e) => e.preventDefault()}
    >
      {items.length ? (
        <LayoutGroup id="slash">
          <div ref={listRef} role="listbox" aria-label="Commands and skills" className="max-h-72 overflow-y-auto p-1.5">
            {items.map((item, i) => (
              <Fragment key={item.kind === 'cmd' ? `cmd:${item.cmd.id}` : `skill:${item.skill.name}`}>
                {i === 0 && item.kind === 'cmd' && <div className="px-2.5 pb-1 pt-1 text-micro font-medium uppercase tracking-wider text-dim">Commands</div>}
                {i === firstSkill && <div className={clsx('px-2.5 pb-1 text-micro font-medium uppercase tracking-wider text-dim', i > 0 ? 'pt-2' : 'pt-1')}>Skills</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={i === activeIndex}
                  onMouseEnter={() => onHover(i)}
                  onClick={() => onPick(item)}
                  className="relative grid w-full grid-cols-[auto_1fr_auto] items-baseline gap-3 rounded-[10px] px-2.5 py-2 text-left"
                >
                  {i === activeIndex && <motion.span layoutId="slash-hl" transition={{ type: 'spring', stiffness: 520, damping: 38 }} className="absolute inset-0 rounded-[10px] bg-elev-2" />}
                  {item.kind === 'cmd' ? (
                    <>
                      <span className="relative flex items-center gap-1.5 font-mono text-ui text-crimson-hi">
                        {item.cmd.id === 'terminal' ? <TerminalWindow size={13} /> : item.cmd.id === 'fork' ? <GitFork size={13} /> : null}
                        /{item.cmd.name}
                      </span>
                      <span className="relative truncate text-caption text-dim">{item.cmd.description}</span>
                      <span className="relative font-mono text-micro text-dim">action</span>
                    </>
                  ) : (
                    <>
                      <span className="relative font-mono text-ui text-skill">/{item.skill.name}</span>
                      <span className="relative truncate text-caption text-dim">{item.skill.description || 'No description'}</span>
                      <span className="relative font-mono text-micro tabular-nums text-dim" title="Roughly what its instructions add to the request">
                        +{tokensOf(item.skill)}
                      </span>
                    </>
                  )}
                </button>
              </Fragment>
            ))}
          </div>
        </LayoutGroup>
      ) : (
        <div className="px-4 py-4 text-caption text-dim">{totalSkills ? `No command or skill matches “/${query}”.` : 'No matching command or skill.'}</div>
      )}
      <div className="flex items-center gap-1 border-t border-line px-3.5 py-1.5 text-caption text-dim">
        <Key>↑</Key> <Key>↓</Key> to choose · <Key>Tab</Key> or <Key>Enter</Key> to insert · <Key>Esc</Key> to close
      </div>
    </motion.div>
  )
}

function AgentMenu({
  items,
  totalAgents,
  hasWorkspace,
  index,
  query,
  onPick,
  onHover
}: {
  items: MentionItem[]
  totalAgents: number
  hasWorkspace: boolean
  index: number
  query: string
  onPick(item: MentionItem): void
  onHover(i: number): void
}) {
  const firstWorkspace = items.findIndex((it) => it.kind === 'file' || it.kind === 'folder' || it.kind === 'git')
  const firstContext = items.findIndex((it) => it.kind === 'url' || it.kind === 'knowledge')
  const firstAgent = items.findIndex((it) => it.kind === 'agent')
  const activeIndex = items.length ? Math.min(index, items.length - 1) : 0
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])
  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, scale: 0.98, transition: { duration: 0.12 } }}
      transition={{ type: 'spring', stiffness: 520, damping: 34 }}
      style={{ transformOrigin: 'bottom left' }}
      className="absolute bottom-full left-0 z-30 mb-2 w-[min(480px,100%)] overflow-hidden rounded-xl border border-line-strong bg-elev shadow-[0_16px_40px_-12px_rgb(0_0_0/0.75)]"
      onMouseDown={(e) => e.preventDefault()}
    >
      {items.length ? (
        <LayoutGroup id="mention">
          <div ref={listRef} role="listbox" aria-label="Context and agents" className="max-h-72 overflow-y-auto p-1.5">
            {items.map((item, i) => (
              <Fragment
                key={
                  item.kind === 'agent'
                    ? `agent:${item.agent.id}`
                    : item.kind === 'file' || item.kind === 'folder'
                      ? `${item.kind}:${item.path}`
                      : item.kind === 'knowledge'
                        ? `col:${item.id}`
                        : `${item.kind}:${item.label}`
                }
              >
                {i === firstWorkspace && <div className={clsx('px-2.5 pb-1 text-micro font-medium uppercase tracking-wider text-dim', i > 0 ? 'pt-2' : 'pt-1')}>Workspace</div>}
                {i === firstContext && <div className={clsx('px-2.5 pb-1 text-micro font-medium uppercase tracking-wider text-dim', i > 0 ? 'pt-2' : 'pt-1')}>Context</div>}
                {i === firstAgent && <div className={clsx('px-2.5 pb-1 text-micro font-medium uppercase tracking-wider text-dim', i > 0 ? 'pt-2' : 'pt-1')}>Agents</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={i === activeIndex}
                  onMouseEnter={() => onHover(i)}
                  onClick={() => onPick(item)}
                  className="relative flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left"
                >
                  {i === activeIndex && <motion.span layoutId="mention-hl" transition={{ type: 'spring', stiffness: 520, damping: 38 }} className="absolute inset-0 rounded-[10px] bg-elev-2" />}
                  {item.kind === 'git' ? (
                    <>
                      <GitBranch size={15} className="relative shrink-0 text-crimson-hi" />
                      <span className="relative font-mono text-ui text-fg">@{item.label}</span>
                      <span className="relative min-w-0 flex-1 truncate text-caption text-dim">{item.description}</span>
                    </>
                  ) : item.kind === 'folder' ? (
                    <>
                      <FolderSimple size={15} className="relative shrink-0 text-muted" />
                      <span className="relative min-w-0 flex-1 truncate font-mono text-ui text-fg">{item.path}</span>
                      <span className="relative font-mono text-micro text-dim">folder</span>
                    </>
                  ) : item.kind === 'file' ? (
                    <>
                      <FileText size={15} className="relative shrink-0 text-muted" />
                      <span className="relative min-w-0 flex-1 truncate font-mono text-ui text-fg">{item.path}</span>
                    </>
                  ) : item.kind === 'url' ? (
                    <>
                      <GlobeHemisphereWest size={15} className="relative shrink-0 text-info" />
                      <span className="relative font-mono text-ui text-fg">@url</span>
                      <span className="relative min-w-0 flex-1 truncate text-caption text-dim">{item.description}</span>
                    </>
                  ) : item.kind === 'knowledge' ? (
                    <>
                      <Books size={15} className="relative shrink-0 text-muted" />
                      <span className="relative truncate text-ui text-fg">{item.name}</span>
                      <span className="relative ml-auto font-mono text-micro text-dim">{item.docs} docs</span>
                    </>
                  ) : (
                    <>
                      <AgentFace agent={item.agent} size={20} className="relative shrink-0" />
                      <span className="relative shrink-0 text-ui font-medium text-agent">{item.agent.name}</span>
                      <span className="relative shrink-0 font-mono text-micro text-dim">@{item.slug}</span>
                      <span className="relative min-w-0 flex-1 truncate text-caption text-dim">{item.agent.purpose || 'No purpose given'}</span>
                    </>
                  )}
                </button>
              </Fragment>
            ))}
          </div>
        </LayoutGroup>
      ) : (
        <div className="px-4 py-4 text-caption text-dim">
          {totalAgents || hasWorkspace ? `No context or agent matches “@${query}”.` : 'Link a workspace folder, add knowledge, or create an agent to use @ mentions.'}
        </div>
      )}
      <div className="flex items-center gap-1 border-t border-line px-3.5 py-1.5 text-caption text-dim">
        <Key>↑</Key> <Key>↓</Key> to choose · <Key>Tab</Key> or <Key>Enter</Key> to insert · <Key>Esc</Key> to close
      </div>
    </motion.div>
  )
}

const tokensOf = (sk: Skill) => {
  const n = Math.ceil((sk.description.length + sk.body.length) / 4)
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

function Key({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-b-2 border-line-strong px-1 font-mono text-micro text-muted">{children}</kbd>
}

/** Send; Stop while the chat works; Queue while it works and there's something written (it goes when the reply ends). */
/**
 * Send, or while the chat works: nudge (with something written) or stop (with nothing). A nudge goes to the agent after
 * its current step; the clock beside it queues the message for after the reply instead.
 */
function SendButton({ running, queue, disabled, onSend, onLater, onStop }: { running: boolean; queue: boolean; disabled: boolean; onSend(): void; onLater(): void; onStop(): void }) {
  const stop = running && !queue
  const nudging = running && queue
  return (
    <div className="flex items-center gap-1">
      <AnimatePresence initial={false}>
        {nudging && (
          <motion.button
            key="stop-while-typing"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            whileTap={{ scale: 0.92 }}
            onClick={onStop}
            title={isMobile ? 'Stop reply' : 'Stop reply (or press Esc twice)'}
            aria-label="Stop the reply"
            className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-danger-line bg-danger-soft text-danger-hi transition-colors hover:bg-danger/20"
          >
            <Stop size={15} weight="fill" />
          </motion.button>
        )}
        {nudging && (
          <motion.button
            key="later"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            whileTap={{ scale: 0.92 }}
            onClick={onLater}
            title={isMobile ? 'Queue: send when the reply finishes' : 'Queue (Alt+Enter): send when the reply finishes'}
            aria-label="Queue for after the reply"
            className="flex h-9 w-9 items-center justify-center rounded-[10px] text-dim transition-colors hover:bg-elev-2 hover:text-fg"
          >
            <ClockCountdown size={17} />
          </motion.button>
        )}
      </AnimatePresence>
      <motion.button
        whileTap={{ scale: 0.92 }}
        onClick={stop ? onStop : onSend}
        disabled={disabled}
        title={stop ? 'Stop' : nudging ? (isMobile ? 'Nudge: Cloth reads it after its current step, without stopping' : 'Nudge (Enter): Cloth reads it after its current step, without stopping') : isMobile ? 'Send' : 'Send (Enter) — Shift+Enter for a new line'}
        aria-label={stop ? 'Stop the reply' : nudging ? 'Nudge: send without stopping the reply' : 'Send message'}
        className={clsx(
          'relative h-7 w-7 overflow-hidden rounded-[7px] border transition-colors',
          stop
            ? 'border-crimson/45 bg-crimson/15 text-crimson-hi hover:border-crimson-hi hover:bg-crimson/25'
            : 'border-white/15 bg-gradient-to-b from-crimson-hi to-crimson text-white shadow-[0_2px_10px_rgb(207_40_69/0.35),inset_0_1px_0_rgb(255_255_255/0.22)] hover:brightness-110 disabled:border-line-strong disabled:bg-elev-2 disabled:bg-none disabled:text-dim disabled:shadow-none'
        )}
      >
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={stop ? 'stop' : nudging ? 'nudge' : 'send'}
            initial={{ opacity: 0, scale: 0.6, y: stop ? 6 : -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.6, y: stop ? -6 : 6 }}
            transition={{ type: 'spring', stiffness: 500, damping: 26 }}
            className="absolute inset-0 flex items-center justify-center"
          >
            {stop ? <Stop size={12} weight="fill" /> : nudging ? <ArrowBendDownRight size={14} weight="bold" /> : <ArrowElbowDownLeft size={14} weight="bold" />}
          </motion.span>
        </AnimatePresence>
      </motion.button>
    </div>
  )
}

const NO_QUEUE: QueuedMessage[] = []
const NO_NUDGES: PendingNudge[] = []

/** Nudges the running agent hasn't read yet, above the queue: each can be taken back until it does. */
function NudgeList({ items, approving, onRemove }: { items: PendingNudge[]; approving: boolean; onRemove(n: PendingNudge): void }) {
  if (!items.length) return null
  return (
    <ul aria-label="Nudges waiting" className="flex flex-col gap-1 border-b border-line px-2.5 pb-2 pt-2.5">
      {items.map((n) => (
        <li key={n.id} className="flex min-w-0 items-center gap-2 rounded-[10px] bg-elev py-1 pl-2.5 pr-1 text-ui">
          <ArrowBendDownRight size={14} className="shrink-0 text-crimson-hi" aria-hidden="true" />
          <span className="shrink-0 text-dim" title={approving ? 'Cloth reads it once you answer what it asked and its step ends' : 'Cloth reads it when its current step ends'}>
            {approving ? 'Nudge · after your answer' : 'Nudge · next step'}
          </span>
          <span className="min-w-0 flex-1 truncate text-fg" title={n.text}>
            {n.text || `${n.attachments} file${n.attachments === 1 ? '' : 's'}`}
          </span>
          {n.attachments > 0 && n.text && (
            <span className="flex shrink-0 items-center gap-0.5 text-caption text-dim">
              <Paperclip size={12} aria-hidden="true" />
              {n.attachments}
            </span>
          )}
          <button type="button" onClick={() => onRemove(n)} aria-label="Take back nudge" title="Take back" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-dim hover:bg-elev-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi">
            <X size={14} />
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Messages waiting for the chat to finish, above the message box: each can go now, go back for editing, or be dropped. */
function QueuedList({ items, running, onSendNow, onEdit, onRemove }: { items: QueuedMessage[]; running: boolean; onSendNow(m: QueuedMessage): void; onEdit(m: QueuedMessage): void; onRemove(m: QueuedMessage): void }) {
  if (!items.length) return null
  return (
    <ul aria-label="Queued messages" className="flex flex-col gap-1 border-b border-line px-2.5 pb-2 pt-2.5">
      {items.map((m, i) => (
        <li key={m.id} className="flex min-w-0 items-center gap-2 rounded-[10px] bg-elev py-1 pl-2.5 pr-1 text-ui">
          <ClockCountdown size={14} className="shrink-0 text-dim" aria-hidden="true" />
          <span className="shrink-0 text-dim">{i === 0 ? (running ? 'Next' : 'Sending') : `Queued ${i + 1}`}</span>
          <span className="min-w-0 flex-1 truncate text-fg" title={m.text}>
            {m.text || `${m.attachments.length} file${m.attachments.length === 1 ? '' : 's'}`}
          </span>
          {m.attachments.length > 0 && m.text && (
            <span className="flex shrink-0 items-center gap-0.5 text-caption text-dim" title={m.attachments.map((a) => a.name).join(', ')}>
              <Paperclip size={12} aria-hidden="true" />
              {m.attachments.length}
            </span>
          )}
          <button
            type="button"
            onClick={() => onSendNow(m)}
            title={running ? 'Nudge: Cloth reads it after its current step, without stopping' : 'Send this now'}
            className="flex h-7 shrink-0 items-center gap-1 rounded-[8px] px-2 font-medium text-fg hover:bg-elev-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi"
          >
            <ArrowUp size={13} weight="bold" aria-hidden="true" />
            Send now
          </button>
          {!m.attachments.length && (
            <button type="button" onClick={() => onEdit(m)} aria-label="Edit queued message" title="Edit: back into the message box" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-dim hover:bg-elev-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi">
              <PencilSimple size={14} />
            </button>
          )}
          <button type="button" onClick={() => onRemove(m)} aria-label="Remove queued message" title="Remove" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-dim hover:bg-elev-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi">
            <X size={14} />
          </button>
        </li>
      ))}
    </ul>
  )
}

function Welcome({ onPick, session, project, agent, hasKnowledge }: { onPick(t: string): void; session: ChatSession; project: Project | null; agent: Agent | null; hasKnowledge: boolean }) {
  const folder = session.workspace?.split(/[\\/]/).pop()
  const writes = session.fileAccess === 'write' || !!session.container
  const prompts = folder
    ? [
        `Give me a tour of ${folder}: what it does and how it is organised`,
        writes ? `Find a bug or rough edge in ${folder} and fix it` : `Review ${folder} for bugs and risky code`,
        project ? `What should we work on next in ${project.name}?` : hasKnowledge ? 'Search my knowledge base for what relates to this project' : `Suggest three improvements for ${folder}, smallest first`
      ]
    : [
        hasKnowledge ? 'Search my knowledge base and summarise the key ideas' : 'Explain the difference between BM25 and dense retrieval',
        project ? `Help me plan the next step for ${project.name} — ask me questions first` : 'Which skills do I have, and when should I use each?',
        'Draft a TypeScript function that debounces async calls, with tests'
      ]
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={ENTER} className="mx-auto flex max-w-[600px] flex-col items-center pt-14 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-elev">
        <Logo size={20} />
      </div>
      <h1 className="mt-3 text-[22px] font-semibold tracking-tight text-fg [text-wrap:balance]">
        {agent ? agent.name : project ? project.name : folder ? `Working in ${folder}` : 'What should we build?'}
      </h1>
      {agent?.purpose && <p className="mt-1 max-w-md text-ui text-muted [text-wrap:balance]">{agent.purpose}</p>}
      <div className="mt-6 grid w-full gap-1.5 text-left">
        {prompts.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onPick(p)}
            className="flex w-full items-center gap-3 rounded-lg border border-line px-3.5 py-2.5 text-left text-ui text-dim transition-colors hover:bg-white/[0.04] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
          >
            <Sparkle size={14} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{p}</span>
          </button>
        ))}
      </div>
    </motion.div>
  )
}

const enterProps = (fresh: boolean) =>
  fresh ? { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: ENTER } : { initial: false as const }

const UserBubble = memo(
  function UserBubble({
    message,
    fresh,
    onEdit,
    onFork
  }: {
    message: UiMessage
    fresh: boolean
    onEdit?(): void
    onFork?(): void
  }) {
  const text = useMemo(() => message.blocks.map((b) => (b.type === 'text' ? b.text : '')).join(''), [message.blocks])
  const used = useMemo(() => new Set(message.skills ?? []), [message.skills])
  const agents = useMemo(() => new Map((message.agents ?? []).map((n) => [agentSlug(n), n] as const)), [message.agents])
  // Messages from before skills were written inline carry them only as a list: show those first.
  const leading = useMemo(() => (message.skills ?? []).filter((n) => !invokedSkills(text, used).includes(n)), [message.skills, text, used])
  const tags = useMemo(() => ({ skills: new Set([...used].map((n) => n.toLowerCase())), agents }), [used, agents])
  const [copied, setCopied] = useState(false)
  return (
    <motion.div {...enterProps(fresh)} className="group relative mb-4 flex flex-col items-end gap-1">
      {message.jobFrom && (
        <div className="w-full">
          <JobBriefNote from={message.jobFrom} />
        </div>
      )}
      {message.attachments?.length ? <SentAttachments items={message.attachments} /> : null}
      {(text.trim() || leading.length > 0) && (
        <div className="selectable w-fit max-w-[78%] min-w-0 rounded-[20px] border border-line bg-elev px-4 py-2.5 text-body leading-relaxed mobile:max-w-[90%]">
          {leading.length > 0 && (
            <div className="mb-1.5 flex flex-wrap gap-1.5">
              {leading.map((n) => (
                <span key={n} className="rounded border border-line px-1.5 py-0.5 font-mono text-micro text-dim">
                  /{n}
                </span>
              ))}
            </div>
          )}
          <Markdown text={text} user={tags} />
        </div>
      )}
      {text.trim() && (
        <div className="flex items-center gap-0.5 self-end opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100 mobile:opacity-100">
          {onEdit && (
            <Tooltip content="Edit & resend">
              <button
                aria-label="Edit and resend message"
                className="flex h-6 w-6 items-center justify-center rounded text-dim transition-colors hover:bg-elev-2 hover:text-fg"
                onClick={onEdit}
              >
                <PencilSimple size={14} />
              </button>
            </Tooltip>
          )}
          {onFork && (
            <Tooltip content="Fork from here">
              <button
                aria-label="Fork chat from this message"
                className="flex h-6 w-6 items-center justify-center rounded text-dim transition-colors hover:bg-elev-2 hover:text-fg"
                onClick={onFork}
              >
                <GitFork size={14} />
              </button>
            </Tooltip>
          )}
          <Tooltip content={copied ? 'Copied' : 'Copy'}>
            <button
              aria-label="Copy message"
              className="flex h-6 w-6 items-center justify-center rounded text-dim transition-colors hover:bg-elev-2 hover:text-fg"
              onClick={() => {
                void copyMarkdown(text)
                setCopied(true)
                setTimeout(() => setCopied(false), 1200)
              }}
            >
              {copied ? <Check size={14} className="text-ok" /> : <Copy size={14} />}
            </button>
          </Tooltip>
        </div>
      )}
    </motion.div>
  )
},
  (a, b) => a.message === b.message && a.fresh === b.fresh && !!a.onEdit === !!b.onEdit && !!a.onFork === !!b.onFork
)

/**
 * A turn re-renders only when what it shows changes: its handlers come from the chat's stable turn actions (onRegenerate
 * is a fresh arrow each time, but always for the same message), so they are left out of the comparison.
 */
const AssistantTurn = memo(
  AssistantTurnView,
  (a, b) =>
    a.message === b.message &&
    a.fresh === b.fresh &&
    a.streaming === b.streaming &&
    a.invoked === b.invoked &&
    a.tagged === b.tagged &&
    a.awaiting === b.awaiting &&
    !!a.onUndo === !!b.onUndo &&
    a.plan?.actionable === b.plan?.actionable &&
    a.workflow?.actionable === b.workflow?.actionable &&
    a.workflow?.flow === b.workflow?.flow &&
    a.workflow?.docs === b.workflow?.docs &&
    a.version?.index === b.version?.index &&
    a.version?.total === b.version?.total
)

function AssistantTurnView({
  message,
  invoked,
  tagged,
  streaming,
  fresh,
  onRegenerate,
  awaiting,
  onUndo,
  version,
  plan,
  workflow
}: {
  message: UiMessage
  /** Skills the user's message invoked with /name. */
  invoked?: string[]
  /** Saved agents the user's message tagged with @name. */
  tagged?: string[]
  streaming: boolean
  fresh: boolean
  onRegenerate(): void
  awaiting: Set<string>
  onUndo?(toolCallId: string): Promise<void>
  /** Alternative regenerated replies for this turn. */
  version?: { index: number; total: number; onSelect(i: number): void }
  /** A plan this turn presented: whether it can still be approved, and what its buttons do. */
  plan?: { actionable: boolean; onApprove(mode: 'auto' | 'manual'): Promise<void>; onRevise(): void }
  /** Spec → Ship: whether this turn's latest round or gate can still be answered, and what its buttons do. */
  workflow?: { actionable: boolean; onAnswer(text: string): Promise<void>; onApprove(): Promise<void>; onRevise(): void; onFix?(text: string): Promise<void>; flow?: SpecWorkflow | null; onAutoContinue?(on: boolean): void; docs?: { sessionId: string; slug: string | null; version: number; active: ReadonlySet<string>; finished: ReadonlySet<string> } }
}) {
  const [showSources, setShowSources] = useState(false)
  const [copied, setCopied] = useState(false)
  const all = useMemo<UiBlock[]>(
    () => [
      ...(invoked ?? []).map((name): UiBlock => ({ type: 'tool', trace: { id: `${message.id}:skill:${name}`, name: 'skill_use', args: { name }, status: 'ok', result: `Loaded with /${name} for this message.`, durationMs: null, references: [] } })),
      ...(tagged ?? []).map((name): UiBlock => ({ type: 'tool', trace: { id: `${message.id}:agent:${name}`, name: 'agent_mention', args: { name }, status: 'ok', result: `Tagged with @${agentSlug(name)}: this message is handed to the ${name} agent.`, durationMs: null, references: [] } })),
      ...message.blocks
    ],
    [invoked, tagged, message.blocks, message.id]
  )
  // Citations [n] refer to the most recent search before each text block.
  const blocks = useMemo(() => {
    let refs: RagHit[] = []
    return all.map((b) => {
      if (b.type === 'tool' && b.trace.references.length) refs = b.trace.references
      return { block: b, refs }
    })
  }, [all])
  // Sources: only the results the reply cites as [n] (each [n] means the nth hit of the search before that text), in citation order.
  const cited = useMemo(() => {
    const seen = new Map<string, { hit: RagHit; n: number }>()
    for (const { block, refs } of blocks) {
      if (block.type !== 'text' || !refs.length) continue
      for (const m of block.text.matchAll(CITATION)) {
        const n = Number(m[1])
        const hit = refs[n - 1]
        if (hit && !seen.has(hit.chunkId)) seen.set(hit.chunkId, { hit, n })
      }
    }
    return [...seen.values()]
  }, [blocks])
  const text = joinText(message.blocks)
  const lastTextIdx = all.map((b) => b.type).lastIndexOf('text')
  const lastTodoIdx = all.map((b) => (b.type === 'tool' && b.trace.name === 'todo_write' ? 't' : '')).lastIndexOf('t')
  // Only the latest plan in a turn can be approved.
  const lastPlanIdx = all.map((b) => (b.type === 'tool' && b.trace.plan ? 'p' : '')).lastIndexOf('p')
  // Likewise only the latest grilling round or stage gate.
  const lastFlowIdx = all.map((b) => (b.type === 'tool' && (b.trace.questions || b.trace.stageGate) ? 'f' : '')).lastIndexOf('f')
  // Thinking and tool calls between pieces of the reply fold into one activity line. Plan updates other
  // than the latest are dropped (the plan panel shows the plan); images and questions keep their own cards; subagent runs show as agent lines.
  // A turn that keeps a todo list shows as its plan, with the work done for each step under it (RunCard).
  const run = useMemo(() => planRun(all, lastTodoIdx), [all, lastTodoIdx])
  const items = useMemo(() => groupTurn(all, lastTodoIdx, run), [all, lastTodoIdx, run])
  const traces = useMemo(() => all.flatMap((b) => (b.type === 'tool' ? [b.trace] : [])), [all])

  const own = message.usage?.cost ?? 0
  const agents = useMemo(() => agentCost(message), [message])

  return (
    <motion.div {...enterProps(fresh)} className="group mb-7 min-w-0">
      <div className="min-w-0">
        {items.map((item, n) => {
          if (item.kind === 'group')
            return <ActivityGroup key={item.key} blocks={item.indices.map((j) => all[j])} live={streaming && n === items.length - 1} fresh={fresh} awaiting={awaiting} onUndo={onUndo} />
          if (item.kind === 'run') return <RunCard key={item.key} plan={item.plan} blocks={all} live={streaming} fresh={fresh} awaiting={awaiting} onUndo={onUndo} />
          const i = item.i
          const { block, refs } = blocks[i]
          if (block.type === 'thinking') return null
          if (block.type === 'tool' && block.trace.plan) {
            const p: PlanProposal = block.trace.plan
            return <PlanCard key={block.trace.id} plan={p} actionable={!!plan?.actionable && i === lastPlanIdx} onApprove={(mode) => plan?.onApprove(mode) ?? Promise.resolve()} onRevise={() => plan?.onRevise()} />
          }
          if (block.type === 'tool' && block.trace.questions)
            return <RoundCard key={block.trace.id} round={block.trace.questions} actionable={!!workflow?.actionable && i === lastFlowIdx} onAnswer={(t) => workflow?.onAnswer(t) ?? Promise.resolve()} />
          if (block.type === 'tool' && block.trace.stageGate)
            return <StageGateCard key={block.trace.id} gate={block.trace.stageGate} actionable={!!workflow?.actionable && i === lastFlowIdx} onApprove={() => workflow?.onApprove() ?? Promise.resolve()} onRevise={() => workflow?.onRevise()} onFix={workflow?.onFix} flow={workflow?.flow} onAutoContinue={workflow?.onAutoContinue} docs={workflow?.docs} />
          if (block.type === 'tool' && block.trace.openspecStep) return <OpenSpecStepCard key={block.trace.id} trace={block.trace} fresh={fresh} />
          // A published swatch shows as itself (the tool row stays while it runs, or if it failed).
          if (block.type === 'tool' && block.trace.swatch && block.trace.status !== 'error') return <SwatchBlock key={block.trace.id} swatch={block.trace.swatch} />
          if (block.type === 'tool' && block.trace.subagent) return block.trace.subagent.chatId ? <BackgroundJobLine key={block.trace.id} trace={block.trace} fresh={fresh} /> : <AgentRunLine key={block.trace.id} trace={block.trace} fresh={fresh} awaiting={awaiting} onUndo={onUndo} />
          if (block.type === 'tool') return <ToolTraceCard key={block.trace.id} trace={block.trace} fresh={fresh} awaiting={awaiting.has(block.trace.id)} onUndo={onUndo} superseded={block.trace.name === 'todo_write' && i !== lastTodoIdx} />
          return <Markdown key={i} text={block.text} references={refs} streaming={streaming && i === lastTextIdx && i === all.length - 1} className="mb-1" />
        })}
        {!streaming && <ChangedFiles traces={traces} onUndo={onUndo} />}
        {message.error && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
            <span className="min-w-0 flex-1 break-words">{message.error}</span>
            {!streaming && (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={onRegenerate}
                  className="flex items-center gap-1 rounded-md border border-danger-line bg-bg/40 px-2 py-0.5 text-caption font-medium text-danger-hi transition-colors hover:bg-bg/70"
                >
                  <ArrowClockwise size={12} /> Retry
                </button>
                <button
                  type="button"
                  onClick={() => useApp.getState().setPaletteOpen(true, 'Switch model: ')}
                  className="rounded-md border border-line bg-bg/40 px-2 py-0.5 text-caption font-medium text-fg transition-colors hover:bg-bg/70"
                >
                  Switch model
                </button>
                <button
                  type="button"
                  onClick={() => useApp.getState().setPage('providers')}
                  className="rounded-md px-2 py-0.5 text-caption text-muted transition-colors hover:bg-bg/40 hover:text-fg"
                >
                  Models
                </button>
              </div>
            )}
          </div>
        )}
        {!streaming && (
          <motion.div initial={fresh ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ duration: 0.4 }} className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-dim [&>*]:whitespace-nowrap">
            {version && version.total > 1 && (
              <span className="inline-flex items-center gap-0.5 rounded-md border border-line bg-elev px-1 py-0.5 font-mono text-micro tabular-nums text-muted">
                <button
                  type="button"
                  disabled={version.index <= 0}
                  onClick={() => version.onSelect(version.index - 1)}
                  aria-label="Previous reply version"
                  className="flex h-4 w-4 items-center justify-center rounded hover:bg-elev-2 hover:text-fg disabled:opacity-35"
                >
                  <CaretLeft size={10} />
                </button>
                <span className="px-0.5">
                  {version.index + 1}/{version.total}
                </span>
                <button
                  type="button"
                  disabled={version.index >= version.total - 1}
                  onClick={() => version.onSelect(version.index + 1)}
                  aria-label="Next reply version"
                  className="flex h-4 w-4 items-center justify-center rounded hover:bg-elev-2 hover:text-fg disabled:opacity-35"
                >
                  <CaretRight size={10} />
                </button>
              </span>
            )}
            {message.model && <span className="min-w-0 max-w-full truncate">{message.model}</span>}
            {message.usage && message.usage.input + message.usage.output > 0 && <TokenCounts usage={message.usage} />}
            {own + agents > 0 && (
              <span title={agents > 0 ? `This reply ${formatCost(own)}, plus ${formatCost(agents)} for agents it handed work to` : 'Cost of this reply'}>{formatCost(own + agents)}</span>
            )}
            {cited.length > 0 && (
              <button onClick={() => setShowSources(!showSources)} className="flex items-center gap-1 text-muted transition-colors hover:text-fg">
                <Books size={13} /> {cited.length} source{cited.length === 1 ? '' : 's'}
                <motion.span animate={{ rotate: showSources ? 90 : 0 }} className="flex">
                  <CaretRight size={11} />
                </motion.span>
              </button>
            )}
            <div className="ml-auto flex gap-0.5 opacity-0 transition-opacity duration-200 focus-within:opacity-100 group-hover:opacity-100 mobile:opacity-100">
              <Tooltip content={copied ? 'Copied' : 'Copy'}>
                <button
                  aria-label={copied ? 'Copied' : 'Copy reply'}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-dim transition-colors hover:bg-elev-2 hover:text-fg"
                  onClick={() => {
                    void copyMarkdown(text)
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1200)
                  }}
                >
                  {copied ? <Check size={15} className="text-ok" /> : <Copy size={15} />}
                </button>
              </Tooltip>
              <Tooltip content="Regenerate">
                <button aria-label="Regenerate reply" className="flex h-7 w-7 items-center justify-center rounded-lg text-dim transition-colors hover:bg-elev-2 hover:text-fg" onClick={onRegenerate}>
                  <ArrowClockwise size={15} />
                </button>
              </Tooltip>
            </div>
          </motion.div>
        )}
        <AnimatePresence initial={false}>
          {showSources && (
            <motion.div key="sources" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 30 }} className="overflow-hidden">
              <div className="grid gap-1.5 pt-2">
                {cited.map(({ hit, n }) => (
                  <ReferenceCard key={hit.chunkId} hit={hit} n={n} />
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  )
}

/** Tokens read and written by one reply; read counts cached input too. */
function TokenCounts({ usage }: { usage: UiUsage }) {
  const cached = usage.cached ?? 0
  const read = usage.input + cached
  const title = `${read.toLocaleString()} tokens read${cached ? ` (${usage.input.toLocaleString()} new, ${cached.toLocaleString()} cached)` : ''} · ${usage.output.toLocaleString()} written`
  const speed = usage.genMs && usage.genOutput ? usage.genOutput / (usage.genMs / 1000) : null
  return (
    <>
      <span className="tabular-nums" title={title}>
        {formatTokens(read)} in, {formatTokens(usage.output)} out
      </span>
      {speed !== null && (
        <span className="tabular-nums" title={`${usage.genOutput!.toLocaleString()} tokens written in ${(usage.genMs! / 1000).toFixed(1)}s of generation (from the first token, across every step of this reply)`}>
          {speed >= 100 ? Math.round(speed) : speed.toFixed(1)} tok/s
        </span>
      )}
    </>
  )
}

function SummaryDivider({ summary }: { summary: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mb-8">
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent to-line-strong" />
        <button onClick={() => setOpen(!open)} className="flex items-center gap-1.5 rounded-full border border-line bg-panel px-3 py-1 text-caption text-muted transition-colors hover:border-line-strong hover:text-fg">
          <NotePencil size={12} className="text-muted" />
          Earlier conversation summarised
          <CaretRight size={11} className={clsx('text-dim transition-transform', open && 'rotate-90')} />
        </button>
        <div className="h-px flex-1 bg-gradient-to-l from-transparent to-line-strong" />
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="mt-3 rounded-[14px] border border-line bg-panel px-4 py-3 text-ui">
              <Markdown text={summary} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** The reply's tokens and cost so far (its own, plus agents it handed work to), for its status line. */
function liveUsage(tail: UiMessage | undefined, usageCost: number): { tokens: number; cost: number } {
  const tokens = tail?.role === 'assistant' && tail.usage ? tail.usage.input + tail.usage.output : 0
  const cost = (tail?.role === 'assistant' ? (tail.usage?.cost ?? 0) + agentCost(tail) : 0) || usageCost
  return { tokens, cost }
}

/**
 * The status line while the reply writes its answer: the steps before it have folded into their summary, so the
 * phase, tokens, cost and time since the reply started show here, in the same shape as the steps' live line.
 */
function WritingLine({ tail }: { tail: UiMessage | undefined }) {
  const timer = useSince(tail?.createdAt, tail?.id ?? 'reply')
  if (tail?.role !== 'assistant' || tail.blocks.at(-1)?.type !== 'text') return null
  return (
    <div className="mb-6 ml-11 flex items-center gap-[9px] text-ui text-muted mobile:ml-0" aria-live="off">
      <PhaseDot phase="writing" />
      <span className="text-fg">Writing</span>
      <UsageNote />
      <span className="ml-auto shrink-0 font-mono text-caption text-dim">{timer}</span>
    </div>
  )
}
