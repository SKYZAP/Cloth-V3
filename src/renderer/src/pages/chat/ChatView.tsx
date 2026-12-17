import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { Archive, ArrowDown, Brain, CaretRight, SidebarSimple, NotePencil, Paperclip, Sparkle } from '@phosphor-icons/react'
import type { Agent, ApprovalDecision, ChatSession, WorkspaceFile, Project, ContextUsage, PendingApproval, PendingQuestion, Skill, UiMessage } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { lruSet } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { openSwatchInPanel } from '@/lib/swatchNav'
import { loadUnsent, loadUnsentFiles, saveUnsent, saveUnsentFiles, takeDraft } from '@/lib/drafts'
import { copyMarkdown, copySelection, joinText, markdownFromPaste } from '@/lib/copy'
import { confirmAction } from '@/components/ui'
import { LiveUsage } from '@/components/Activity'
import { JobBranchPanel, JobReportsLine } from '@/components/JobLine'
import { Tooltip } from '@/components/Tooltip'
import { ApprovalCard } from '@/components/ApprovalCard'
import { QuestionCard } from '@/components/QuestionCard'
import { WorkBar } from '@/components/WorkBar'
import { buildWorkBar } from '@/lib/workbar'
import { stageRecords } from '@/lib/stages'
import { SplitBack } from '@/components/SplitView'
import { isMobile, useSideBySide } from '@/lib/platform'
import { Breadcrumb } from './Switcher'
import { ContainerPill } from './ContainerChanges'
import { MAX_ATTACHMENTS, PendingAttachments, readAttachments, restorePending, type Pending } from './Attachments'
import { PanelDock, SidePanel, usePanelState } from './SidePanel'
import { FileLinks } from '@/components/FileLink'
import { ChatBackdrop } from '@/components/ChatBackdrop'
import { showTab, shownTabs } from '@shared/panel-stack'
import { ComposerBar } from './ComposerBar'
import { OpenSpecBar } from './OpenSpec'
import { PlanApprovalLine } from './PlanCard'
import { StageDivider } from './Workflow'
import { SquadRoom, squadHint, useSquadRoom } from './SquadRoom'
import { openSpecDocs } from './setupNav'
import { docsVersion, ticketProgress } from '@/lib/tickets'
import { cyclesPermission, nextModePatch, planStatus } from '@/lib/permissions'
import { drain, enqueue, promote, requeue, setNudges, unqueue, useQueue, type QueuedMessage } from '@/lib/queue'
import { agentSlug, invokedSkills, mentionAt, mentionedAgents, SkillText, slashAt, unknownSkills } from './slash'
import { AgentFace } from '@/components/AgentFace'
import { CLOTH_LOOK } from '@shared/agent-look'
import { SPRING_PRESS, ENTER, chatMessagesCache, chatUsageCache, specWaiting } from './state'
import { ChatMenu, type BuiltinSlash, type SlashItem, type MentionItem, SlashMenu, AgentMenu } from './Menus'
import { SendButton, NO_QUEUE, NO_NUDGES, NudgeList, QueuedList } from './SendControls'
import { Welcome, UserBubble, AssistantTurn, SummaryDivider, liveUsage, WritingLine } from './Transcript'

export function ChatView({
  session,
  project,
  running,
  listHidden,
  onToggleList,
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
  listHidden: boolean
  onToggleList(): void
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
  const titleInput = useRef<HTMLInputElement>(null)
  // The title is the chat switcher; Rename (in the ··· menu) turns it into a box to type in.
  const [renamingTitle, setRenamingTitle] = useState(false)
  useEffect(() => setRenamingTitle(false), [session.id])
  const side = useSideBySide()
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
  // ─── Side panel (terminal, files, git) ──────────────────────────────────────
  const [panel, setPanel] = usePanelState()
  const prevPanelOpen = useRef(panel.open)
  useEffect(() => {
    if (panel.open && !prevPanelOpen.current && !isMobile && window.innerWidth <= 1440) {
      useApp.getState().setSidebarFolded(true)
    }
    prevPanelOpen.current = panel.open
  }, [panel.open])
  const panelKeyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  panelKeyRef.current = (e: KeyboardEvent) => {
    // Ctrl+` opens the terminal (or closes the panel when it's already showing it); Ctrl+. shows or hides the panel.
    if (e.key === '.' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !isMobile) {
      e.preventDefault()
      setPanel({ open: !panel.open })
      return
    }
    if (e.key !== '`' || !(e.ctrlKey || e.metaKey)) return
    e.preventDefault()
    setPanel(panel.open && shownTabs(panel, isMobile).includes('terminal') ? { open: false } : { open: true, ...showTab(panel, 'terminal', isMobile) })
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => panelKeyRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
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
        description: 'Toggle the workspace terminal (Ctrl+`)',
        run: () => setPanel(panel.open && shownTabs(panel, isMobile).includes('terminal') ? { open: false } : { open: true, ...showTab(panel, 'terminal', isMobile) })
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
    if (session.workspace) {
      const gitOpts: { label: string; description: string; insert: string }[] = [
        { label: 'git:diff', description: 'Review current uncommitted workspace changes', insert: 'Please inspect the current uncommitted `git diff` in this workspace. ' },
        { label: 'git:staged', description: 'Review currently staged git changes', insert: 'Please inspect the currently staged changes (`git diff --cached`). ' },
        { label: 'git:branch', description: 'Compare current branch against its base', insert: 'Please inspect the commits and diff on the current git branch. ' }
      ]
      for (const g of gitOpts) {
        if (!q || g.label.includes(q) || g.description.toLowerCase().includes(q)) items.push({ kind: 'git', ...g })
      }
      for (const path of mentionFiles) {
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
    const matchedAgents = taggable
      .map((a) => ({ agent: a, slug: agentSlug(a.name) }))
      .filter(({ agent: a, slug }) => (slug === q || !tagged.includes(slug)) && (!q || slug.includes(q) || a.name.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.slug.startsWith(q)) - Number(a.slug.startsWith(q)) || a.agent.name.localeCompare(b.agent.name))
      .slice(0, 6)
    for (const entry of matchedAgents) items.push({ kind: 'agent', agent: entry.agent, slug: entry.slug })
    return items
  }, [mention, session.workspace, mentionFiles, collections, taggable, tagged])

  const detectMention = (value: string, caret: number) => {
    const at = mentionAt(value, caret)
    if (!at) return setMention(null)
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

  return (
    <FileLinks.Provider value={fileLinks}>
    {/* Desktop: the conversation is a rounded canvas on the window frame; the side panel is a card beside it and its dock sits on the frame. */}
    <div className={clsx('relative flex h-full min-w-0', !isMobile && 'gap-2 pb-2')}>
    <div
      className={clsx('relative isolate flex h-full min-w-0 flex-1 flex-col overflow-hidden', !isMobile && 'rounded-xl border border-line bg-bg')}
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
      {/* Header floats over the conversation and fades into it */}
      <header className="absolute inset-x-0 top-0 z-10 flex h-14 items-center gap-3 bg-gradient-to-b from-bg from-55% to-transparent px-5 mobile:gap-1.5 mobile:px-3">
        <SplitBack />
        {side && (
          <Tooltip content={listHidden ? 'Show the chat list (Ctrl+Shift+B)' : 'Hide the chat list (Ctrl+Shift+B)'}>
            <motion.button
              whileTap={{ scale: 0.88 }}
              transition={SPRING_PRESS}
              onClick={onToggleList}
              aria-pressed={!listHidden}
              aria-label="Show the chat list"
              className="-ml-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-dim transition-colors hover:bg-elev-2 hover:text-fg"
            >
              <SidebarSimple size={17} weight={listHidden ? 'regular' : 'fill'} />
            </motion.button>
          </Tooltip>
        )}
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
          <Breadcrumb session={session} project={project} projects={projects} chats={chats} showProject={listHidden || !isMobile} onOpen={onOpen} onNewChat={onNewChat} />
        )}
        {session.titleSource && (
          <Tooltip content={titling ? 'Writing a title…' : 'Write a new title with AI'}>
            <button
              onClick={async () => {
                setTitling(true)
                await attempt(() => api.chat.retitle(session.id))
                setTitling(false)
              }}
              disabled={titling}
              aria-label="Write a new title with AI"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-dim transition-colors hover:bg-elev-2 hover:text-fg disabled:opacity-60 mobile:hidden"
            >
              <Sparkle size={14} className={titling ? 'animate-pulse text-fg' : undefined} />
            </button>
          </Tooltip>
        )}
        {session.archivedAt && (
          <button
            onClick={() => onArchive(false)}
            className="flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-line px-2.5 text-caption text-muted transition-colors hover:border-line-strong hover:text-fg"
            title="Bring this chat back to its project"
          >
            <Archive size={13} /> Archived · Unarchive
          </button>
        )}
        {session.container && <ContainerPill session={session} running={running} />}
        <ChatMenu
          archived={!!session.archivedAt}
          projects={projects}
          projectId={session.projectId}
          onRename={() => setRenamingTitle(true)}
          onMove={(p) => void update({ projectId: p?.id ?? null, sortOrder: null, ...(p?.folder && !session.workspace ? { workspace: p.folder } : {}) })}
          onArchive={onArchive}
          onDelete={onDelete}
        />
        {/* The desktop opens the panel from its dock; phones keep the header button. */}
        {isMobile && (
        <Tooltip content={panel.open ? 'Hide the side panel' : 'Setup, files, terminal, git and agents'}>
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
      </header>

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
        <div role="log" aria-label="Conversation" aria-live="polite" aria-busy={running} className={clsx('mx-auto w-[min(var(--chat-col),calc(100%-64px))] pt-[84px] mobile:w-[calc(100%-28px)] mobile:pt-[64px]', showBar ? 'pb-[300px] mobile:pb-[240px]' : 'pb-[250px] mobile:pb-[190px]')}>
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
              <motion.div key="thinking" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={ENTER} className="mb-9 grid grid-cols-[28px_1fr] gap-4">
                <AgentFace look={CLOTH_LOOK} size={28} mood="working" />
                <div className="flex items-center gap-2 pt-1 text-ui text-dim">
                  <Brain size={14} />
                  <span className="shimmer-text">Thinking</span>
                </div>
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
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 has-[[role=menu]]:z-40 has-[[role=dialog]]:z-40 bg-gradient-to-b from-transparent via-bg/90 via-40% to-bg pb-[22px] pt-12 mobile:pb-2.5 mobile:pt-8">
        {/* The current turn's plan and agents, just above the message box. Opening it grows upward. */}
        <AnimatePresence>
          {openspecRun && (
            <div key="openspec" className="pointer-events-auto mx-auto mb-2 w-[min(calc(var(--chat-col)-16px),calc(100%-80px))] mobile:w-[calc(100%-36px)]">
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
          {(!!workBar || flowBar) && (
            <div key="workbar" className="pointer-events-auto mx-auto mb-2 w-[min(calc(var(--chat-col)-16px),calc(100%-80px))] mobile:w-[calc(100%-36px)]">
              <WorkBar bar={workBar} flow={session.workflow} stages={stages} onAutoContinue={(on) => void setAutoContinue(on)} />
            </div>
          )}
        </AnimatePresence>
        <div
          className={clsx(
            'group/composer pointer-events-auto relative mx-auto w-[min(var(--chat-col),calc(100%-64px))] rounded-[20px] mobile:w-[calc(100%-20px)] border border-line-strong bg-panel shadow-[0_12px_40px_-12px_rgb(0_0_0/0.7)] transition-[border-color,box-shadow,transform] duration-300 ease-[cubic-bezier(.32,.72,0,1)]',
            'focus-within:-translate-y-px focus-within:border-crimson-line focus-within:shadow-[0_16px_44px_-14px_rgb(0_0_0/0.8),0_0_0_4px_rgb(220_38_69/0.10)]'
          )}
        >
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
    {panel.open && <SidePanel session={session} messages={messages} update={update} state={panel} set={setPanel} onAttach={(f) => void attachWorkspaceFile(f)} onInsert={insertPath} onPickFolder={() => void pickFolder()} />}
    {!isMobile && <PanelDock session={session} messages={messages} state={panel} set={setPanel} />}
    </div>
    </FileLinks.Provider>
  )
}
