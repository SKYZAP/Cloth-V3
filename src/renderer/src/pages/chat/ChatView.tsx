import { lazy, Suspense, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowDown, Paperclip } from '@phosphor-icons/react'
import type { ApprovalDecision, ChatSession, PendingApproval, Project, UiMessage, WorkspaceFile } from '@shared/types'
import { warned } from '@shared/failures'
import { leadingWay, SLASH_COMMANDS, type SlashName } from '@shared/slash'
import { api, useEvent } from '@/lib/api'
import { useChatFeed } from '@/lib/chatFeed'
import { useContainerChanges } from '@/lib/containerInfo'
import { copyMarkdown, copySelection, joinText } from '@/lib/copy'
import { useSessionGitInfo } from '@/lib/gitInfo'
import { useDiffComment } from '@/lib/harness'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { accessLevel, accessOf, cyclesPermission } from '@/lib/permissions'
import { openPlanOf } from '@/lib/plan'
import { isMobile } from '@/lib/platform'
import { drain, enqueue, promote, requeue, setNudges, unqueue, useQueue, type QueuedMessage } from '@/lib/queue'
import { stageRecords } from '@/lib/stages'
import { useStickyScroll } from '@/lib/stickyScroll'
import { attempt, useApp } from '@/lib/store'
import { buildStrip, placeholderFor, traces, waitingGate, type StripAction } from '@/lib/strip'
import { openSwatchInPanel } from '@/lib/swatchNav'
import { useThreads } from '@/lib/threads'
import { docsVersion, ticketProgress } from '@shared/tickets'
import { useElementHeight } from '@/lib/visibility'
import { buildWorkBar } from '@/lib/workbar'
import { ChatBackdrop } from '@/components/ChatBackdrop'
import { FileLinks } from '@/components/FileLink'
import { liveStep } from '@/components/ToolTrace'
import { confirmAction } from '@/components/ui'
import { WorkBarBody } from '@/components/WorkBar'
import { Composer } from './Composer'
import { ComposerBar } from './ComposerBar'
import { ContainerSheet } from './ContainerChanges'
import { OpenSpecDetails } from './OpenSpec'
import { PlanPopup } from './PlanPopup'
import { QuietLine } from './QuietLine'
import { NO_NUDGES, NO_QUEUE } from './SendControls'
import { openSpecDocs } from './setupNav'
import { SideChat } from './SideChat'
import { SidePanel } from './SidePanel'
import { squadHint, useSquadRoom } from './SquadRoom'
import { Strip } from './Strip'
import { ThreadHeader } from './ThreadHeader'
import { TranscriptLog } from './TranscriptLog'
import { useChatPanel } from './useChatPanel'
import { useDraft } from './useDraft'
import { useModes } from './useModes'
import { useSuggest, type RunnableCommand } from './useSuggest'

const ThreadOverview = lazy(() => import('./ThreadOverview').then((m) => ({ default: m.ThreadOverview })))
const SquadsModal = lazy(() => import('../agents/Squads').then((m) => ({ default: m.SquadsModal })))

const LOG_SPACE = isMobile ? 190 : 250
const FADE = isMobile ? 32 : 40
const fadeUnder = (height: number) => (height > FADE ? `linear-gradient(to bottom, #000 calc(100% - ${height}px), transparent calc(100% - ${height - FADE}px))` : undefined)

export function ChatView({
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
  chats: ChatSession[]
  onOpen(id: string): void
  onNewChat(projectId: string | null): void
  onFork(session: ChatSession): void
}) {
  const id = session.id
  const git = useSessionGitInfo(session)
  const feed = useChatFeed(session, running)
  const { messages, setMessages, approvals, questions } = feed
  const scroll = useStickyScroll(id, messages, running, feed.initialIds)
  const box = useDraft(session)
  const side = useChatPanel()
  const markKept = useThreads((s) => s.markKept)
  const collections = useApp((s) => s.collections)
  const providers = useApp((s) => s.providers)
  const buildAutonomous = useApp((s) => !!s.settings?.buildAutonomous)
  const queued = useQueue((s) => s.bySession[id]) ?? NO_QUEUE
  const nudges = useQueue((s) => s.nudges[id]) ?? NO_NUDGES
  const composer = useRef<HTMLDivElement>(null)
  const composerHeight = useElementHeight(composer)
  const titleInput = useRef<HTMLInputElement>(null)
  const [renamingTitle, setRenamingTitle] = useState(false)
  const [titling, setTitling] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [folderOpen, setFolderOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [containerOpen, setContainerOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [planView, setPlanView] = useState<{ id: string; view: 'folded' | 'asking' } | null>(null)

  useSyncEffect(() => {
    if (!running) void drain(id)
  }, [running, id])
  useSyncEffect(() => {
    void api.chat.nudges(id).then((p) => setNudges(id, p), warned('listing added messages'))
  }, [id])

  const update = async (patch: Partial<ChatSession>) => {
    if (patch.title && patch.title !== session.title) markKept(id)
    onChange({ ...session, ...patch })
    onChange((await attempt(() => api.chat.update(id, patch, { local: true }))) ?? session)
  }
  const modes = useModes({ session, running, onUpdate: update, onChange, onNeedFolder: () => setFolderOpen(true), onFocus: box.focus })

  const act = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    scroll.follow()
    setBusy(true)
    try {
      return await attempt(fn)
    } finally {
      setBusy(false)
    }
  }
  const actOnSession = async (fn: () => Promise<ChatSession>) => {
    const s = await act(fn)
    if (s) onChange(s)
  }

  const undo = async (toolCallId: string) => {
    try {
      setMessages(await api.chat.undoChange(id, toolCallId))
      useApp.getState().toast('Changes undone', 'ok')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!/changed since/.test(msg)) return void useApp.getState().toast(msg, 'error')
      if (!(await confirmAction(`${msg}.`, { title: 'Undo anyway?', confirmLabel: 'Overwrite newer changes', danger: true }))) return
      const ms = await attempt(() => api.chat.undoChange(id, toolCallId, true))
      if (ms) setMessages(ms)
    }
  }
  const undoLatest = () => {
    for (const m of [...messages].reverse()) {
      if (m.role !== 'assistant' || m.archived) continue
      for (const b of [...m.blocks].reverse()) if (b.type === 'tool' && b.trace.changes?.some((c) => !c.undone)) return void undo(b.trace.id)
    }
    useApp.getState().toast('No file change to undo in this chat', 'info')
  }
  const compactNow = async () => {
    const ms = await attempt(() => api.chat.compact(id), 'Earlier messages shortened')
    if (ms) setMessages(ms)
  }
  const stripNow = async () => {
    const out = await attempt(() => api.chat.stripToolResults(id))
    if (!out) return
    setMessages(out.messages)
    feed.refreshUsage()
    useApp.getState().toast(out.count ? `Removed ${out.count} tool result${out.count === 1 ? '' : 's'} from the context` : 'No tool results big enough to remove', out.count ? 'ok' : 'info')
  }
  const forkChat = async (upTo?: string) => {
    const forked = await attempt(() => api.chat.fork(id, upTo), 'Chat forked')
    if (forked) onFork(forked)
  }
  const exportMarkdown = () => {
    const md = messages
      .filter((m) => !m.archived)
      .map((m) => ({ who: m.role === 'user' ? 'User' : m.model || 'Assistant', body: joinText(m.blocks).trim() }))
      .filter((m) => m.body)
      .map((m) => `### ${m.who}\n\n${m.body}`)
      .join('\n\n---\n\n')
    if (!md) return void useApp.getState().toast('Nothing to export yet', 'info')
    void copyMarkdown(md)
    useApp.getState().toast('Conversation copied as Markdown', 'ok')
  }
  const openWorktree = async () => {
    if (!session.workspace) return setFolderOpen(true)
    if (session.worktree) return side.show('git')
    if (!(await attempt(() => api.worktrees.start(id), 'Worktree branch created'))) return
    const fresh = (await attempt(() => api.chat.list()))?.find((c) => c.id === id)
    if (fresh) onChange(fresh)
  }

  const run: Record<SlashName, () => void> = {
    plan: () => void modes.pick(modes.mode === 'plan' ? 'chat' : 'plan'),
    openspec: () => void modes.pick('openspec'),
    squads: () => void modes.pick('squads'),
    undo: undoLatest,
    compact: () => void compactNow(),
    strip: () => void stripNow(),
    fork: () => void forkChat(),
    worktree: () => void openWorktree(),
    model: () => useApp.getState().setPaletteOpen(true, 'Switch model: '),
    terminal: side.toggleTerminal,
    export: exportMarkdown,
    new: () => onNewChat(session.projectId ?? null)
  }
  const runRef = useRef(run)
  runRef.current = run
  const commands = useMemo<RunnableCommand[]>(() => SLASH_COMMANDS.map((c) => ({ ...c, run: () => runRef.current[c.name]() })), [])
  const suggest = useSuggest({ session, box, commands, onUpdate: update })
  const agent = suggest.agents.find((a) => a.id === session.agentId) ?? null

  const nudge = (m: Omit<QueuedMessage, 'id'>) =>
    void api.chat.nudge(id, m).catch((e: unknown) => {
      requeue(id, [m])
      const msg = e instanceof Error ? e.message : String(e)
      if (!/isn't running/i.test(msg)) useApp.getState().toast(`Couldn’t add it now, so it is queued: ${msg}`, 'error')
      else void drain(id)
    })

  const startFlow = async (idea: string) => {
    if (!idea) return void useApp.getState().toast('Describe what you want to build first', 'info')
    if (box.attachments.length) return void useApp.getState().toast('This mode starts from text: remove the attachments, then send', 'error')
    markKept(id)
    box.setDraft('')
    const s = await act(() => api.chat.startWorkflow(id, idea, modes.squad?.id))
    if (!s) return box.setDraft(idea)
    modes.disarm()
    onChange(s)
    if (!isMobile) openSpecDocs()
  }

  const send = async (text = box.draft, later = false) => {
    let t = text.trim()
    const files = box.attachments
    if (!t && !files.length) return
    markKept(id)
    const { skills, agents } = suggest.namesIn(t)
    const attachments = files.map(({ name, mimeType, data }) => ({ name, mimeType, data }))
    if (running) {
      const answering = !later && !files.length
      box.clear()
      suggest.close()
      if (answering && questions.length) return void (await attempt(() => api.chat.answerQuestion(questions[0].id, t)))
      if (answering && approvals.length) return void (await attempt(() => Promise.all(approvals.map((a) => api.chat.resolveApproval(a.id, 'deny', t)))))
      if (later) enqueue(id, { text: t, skills, agents, attachments })
      else nudge({ text: t, skills, agents, attachments })
      box.release(files)
      return
    }
    const way = leadingWay(t)
    if (way) {
      box.setDraft(way.rest)
      if (!(await modes.pick(way.name)) || way.name === 'squads' || !way.rest) return
      t = way.rest
    }
    if (!session.model) return void useApp.getState().toast('Pick a model first', 'info')
    if (modes.armed && !way) return startFlow(t)
    box.clear()
    suggest.close()
    setPlanView(null)
    const sent = await act(async () => {
      await api.chat.send(id, t, skills, attachments, agents)
      return true
    })
    if (sent) box.release(files)
    else box.restore(t, files)
  }

  useDiffComment(id, ({ file, line, code, text }) => {
    const loc = line ? `${file}:${line}` : file
    const snippet = code.trim() ? `\n> \`${code.trim().slice(0, 140)}\`\n\n` : '\n\n'
    const formatted = `Review comment on \`${loc}\`:${snippet}${text}`
    if (!session.model) return box.append(formatted, '\n\n')
    void send(formatted)
    useApp.getState().toast(`Sent review comment on ${file.split('/').pop()}`, 'ok')
  })
  useWindowKey((e) => {
    if (e.defaultPrevented) return
    const active = document.activeElement
    if (active === box.textarea.current || !cyclesPermission(e, !active || active === document.body ? 'none' : 'other')) return
    e.preventDefault()
    modes.cycle()
  })

  const openedSwatches = useRef<Set<string>>(new Set())
  useEvent('swatches', (e) => {
    if (isMobile || !running || e.type !== 'changed' || !e.id || openedSwatches.current.has(e.id)) return
    const swatch = e.id
    void api.swatches
      .list()
      .then((list) => {
        if (list.find((sw) => sw.id === swatch)?.sessionId !== id) return
        openedSwatches.current.add(swatch)
        openSwatchInPanel(swatch)
      })
      .catch(warned('listing swatches'))
  })

  const flow = session.workflow && session.workflow.stage !== 'done' ? session.workflow : null
  const flowStart = useMemo(() => (session.workflow ? messages.findIndex((m) => m.workflowStage === 'grill') : -1), [messages, session.workflow])
  const archived = useMemo(() => messages.filter((m, i) => m.archived && (flowStart < 0 || i < flowStart)), [messages, flowStart])
  const live = useMemo(() => messages.filter((m, i) => !m.archived || (flowStart >= 0 && i >= flowStart)), [messages, flowStart])
  const workBar = useMemo(() => buildWorkBar(messages), [messages])
  const stages = useMemo(() => (flow ? stageRecords(messages) : undefined), [flow, messages])
  const tix = useMemo(() => ticketProgress(messages), [messages])
  const docsAt = useMemo(() => docsVersion(messages), [messages])
  const specDocs = useMemo(() => (session.workflow ? { sessionId: id, slug: session.workflow.slug, version: docsAt, active: tix.active, finished: tix.finished } : undefined), [id, session.workflow, docsAt, tix])
  const openspec = session.openspec && session.openspec.step !== 'done' ? session.openspec : null
  const squadRoom = useSquadRoom(session.workflow?.squadId)
  const awaiting = useMemo(() => new Set([...approvals, ...questions].map((a) => a.toolCallId).filter((x): x is string => !!x)), [approvals, questions])

  const container = useContainerChanges(session, running, containerOpen)
  const waitingFiles = container?.folder ? container.changes.length : 0
  const plan = useMemo(() => (session.permissions === 'plan' ? openPlanOf(live, running) : null), [live, running, session.permissions])
  const planId = plan ? (live.at(-1)?.id ?? '') : ''
  const planMode = !plan ? null : planView?.id === planId ? planView.view : 'shown'
  const gate = waitingGate(messages, session.workflow, running)
  const action = running ? traces(messages).findLast((t) => t.status === 'running') : undefined
  const step = action ? liveStep(action) : null
  const building = !!flow || modes.armed
  const autonomous = building && (flow ? !!flow.autonomous : buildAutonomous)
  const strip = buildStrip({
    autonomous,
    mode: modes.mode,
    running,
    messages,
    approvals,
    questions,
    plan: plan ? { title: plan.plan.title, steps: plan.plan.steps.length } : null,
    workflow: session.workflow ?? null,
    openspec,
    bar: workBar,
    finished: running ? null : feed.finished,
    toReview: git.changes,
    container: session.container ? { waiting: waitingFiles } : null,
    now: feed.compacting ? 'Shortening earlier messages' : step ? `${step.verb} ${step.target}`.trim() : ''
  })
  const placeholder = placeholderFor({
    model: !!session.model,
    running,
    approvals: approvals.length,
    questions: questions.length,
    mode: modes.mode,
    armed: modes.armed,
    plan: planMode,
    gate,
    apply: strip.action === 'apply',
    built: session.workflow?.stage === 'done',
    squad: squadHint(squadRoom, session.workflow)
  })

  const stopForApprovals = async (on: boolean) => {
    if (flow) onChange((await attempt(() => api.chat.setWorkflowAutonomous(id, !on))) ?? session)
    await attempt(() => useApp.getState().updateSettings({ buildAutonomous: !on }))
  }
  const approvePlan = () => actOnSession(() => api.chat.approvePlan(id, accessOf(session)))
  const askForChanges = () => {
    setPlanView({ id: planId, view: 'asking' })
    box.focus()
  }
  const onStripAction = (a: Exclude<StripAction, null>) => {
    if (a === 'request') scroll.jump()
    if (a === 'changes') side.review()
    if (a === 'plan') setPlanView(null)
    if (a === 'apply') setContainerOpen(true)
    if (a === 'agree') void act(() => api.chat.send(id, 'The proposal looks good. Build it.'))
  }
  const details = openspec ? (
    <OpenSpecDetails run={openspec} running={running} onWait={(on) => void update({ openspec: { ...openspec, waitAfterPropose: on, ...(on ? {} : { awaitingReview: false }) } })} />
  ) : workBar || flow ? (
    <WorkBarBody bar={workBar} flow={session.workflow} stages={stages} />
  ) : null

  const decide = async (a: PendingApproval, decision: ApprovalDecision, reason?: string) => {
    await attempt(() => api.chat.resolveApproval(a.id, decision, reason))
    if (decision !== 'always') return
    const s = (await attempt(() => api.chat.list()))?.find((x) => x.id === id)
    if (s) onChange(s)
  }
  const regenerate = async (assistantId: string) => {
    const at = messages.findIndex((m) => m.id === assistantId)
    const user = messages.slice(0, at).findLast((m) => m.role === 'user')
    if (!user) return
    if (messages[at]?.role === 'assistant') feed.markRegen(user, messages[at])
    setMessages((ms) => ms.slice(0, ms.findIndex((m) => m.id === user.id)))
    await attempt(() => api.chat.resend(id, user.id))
    void api.chat.messages(id).then(setMessages, warned('loading the messages'))
  }
  const editAndResend = async (message: UiMessage) => {
    if (running) return
    const rewound = await attempt(() => api.chat.rewind(id, message.id))
    if (!rewound) return
    setMessages(rewound)
    box.write(message.blocks.map((b) => (b.type === 'text' ? b.text : '')).join(''))
    feed.refreshUsage()
  }
  const sendText = async (text: string) => void (await act(() => api.chat.send(id, text)))

  const actions = { regenerate, editAndResend, forkChat, undo, sendText, approveStage: () => actOnSession(() => api.chat.advanceWorkflow(id)), focus: box.focus }
  const latest = useRef(actions)
  latest.current = actions
  const turnActions = useMemo(
    () => ({
      regenerate: (m: string) => void latest.current.regenerate(m),
      editAndResend: (m: UiMessage) => void latest.current.editAndResend(m),
      forkFrom: (m: string) => void latest.current.forkChat(m),
      undo: (toolCallId: string) => latest.current.undo(toolCallId),
      answerRound: (text: string) => latest.current.sendText(text),
      approveStage: () => latest.current.approveStage(),
      reviseStage: () => latest.current.focus(),
      fixFindings: (text: string) => latest.current.sendText(text)
    }),
    []
  )

  const pickFolder = async () => {
    const [folder] = (await attempt(() => api.app.pickPaths({ directory: true, title: 'Choose a folder for this chat' }))) ?? []
    if (folder) await update({ workspace: folder })
  }
  const attachWorkspaceFile = async (f: WorkspaceFile) => {
    const bytes = f.kind === 'image' && f.data ? Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)) : new TextEncoder().encode(f.text ?? '')
    await box.attach([new File([bytes], f.path.split('/').pop() || 'file', { type: f.mimeType ?? 'text/plain' })])
    if (isMobile) side.setPanel({ open: false })
  }

  const provider = providers.find((p) => p.id === session.model?.providerId)
  const noVision = !!provider && !provider.models.find((m) => m.id === session.model?.modelId)?.vision
  const fileLinks = useMemo(() => (session.workspace ? { root: session.workspace } : null), [session.workspace])
  const typed = !!box.draft.trim() || box.attachments.length > 0

  return (
    <FileLinks.Provider value={fileLinks}>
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
              void box.attach([...e.dataTransfer.files])
            }}
          >
            <ChatBackdrop />
            <AnimatePresence>
              {dragging && (
                <motion.div key="drop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-2 rounded-[20px] border-2 border-dashed border-crimson-line bg-bg/85 text-body text-fg backdrop-blur-sm">
                  <Paperclip size={26} className="text-muted" />
                  Drop files or images to attach
                </motion.div>
              )}
            </AnimatePresence>
            <ThreadHeader
              session={session}
              project={project}
              projects={projects}
              chats={chats}
              running={running}
              isMac={!isMobile && window.cloth.platform === 'darwin'}
              zenMode={side.zenMode}
              panelOpen={side.panel.open}
              overviewControlActive={side.overviewActive}
              gitChanges={git.changes}
              renamingTitle={renamingTitle}
              setRenamingTitle={setRenamingTitle}
              titleInput={titleInput}
              titling={titling}
              onRetitle={async () => {
                setTitling(true)
                await attempt(() => api.chat.retitle(id))
                setTitling(false)
              }}
              onArchive={onArchive}
              onDelete={onDelete}
              onOpen={onOpen}
              onNewChat={onNewChat}
              onUpdate={(patch) => void update(patch)}
              onToggleOverview={side.toggleOverview}
              onToggleSidebar={side.toggleSidebar}
              onToggleZen={side.toggleZen}
              onToggleMobilePanel={() => side.setPanel({ open: !side.panel.open })}
            />

            {!isMobile && side.overviewOpen && !side.panel.open && (
              <section aria-label="Floating Thread Overview" className="absolute right-3.5 top-14 z-30 flex max-h-[calc(100%-72px)] w-[320px] flex-col overflow-hidden rounded-[14px] border border-line-strong bg-panel/95 shadow-[0_24px_56px_-12px_rgb(0_0_0/0.85)] backdrop-blur-xl">
                <Suspense fallback={null}>
                  <ThreadOverview
                    session={session}
                    messages={messages}
                    gitChanges={git.changes}
                    branch={git.branch}
                    pinned={false}
                    onPinToggle={side.pinOverview}
                    onClose={() => side.setOverviewOpen(false)}
                    onOpenTab={(tab) => {
                      side.setOverviewOpen(false)
                      side.show(tab)
                    }}
                  />
                </Suspense>
              </section>
            )}

            <div ref={scroll.scroller} style={{ maskImage: fadeUnder(composerHeight) }} className="min-h-0 flex-1 overflow-y-auto" onCopy={copySelection} onLoadCapture={scroll.onLoadCapture} onScroll={scroll.onScroll}>
              <div>
                <TranscriptLog
                  session={session}
                  project={project}
                  agent={agent}
                  hasKnowledge={collections.length > 0 && session.knowledgeEnabled}
                  running={running}
                  messages={messages}
                  archived={archived}
                  live={live}
                  waiting={running && messages.at(-1)?.role === 'user'}
                  compacting={feed.compacting}
                  approvals={approvals}
                  questions={questions}
                  awaiting={awaiting}
                  usage={feed.usage}
                  showBar={false}
                  showArchived={showArchived}
                  setShowArchived={setShowArchived}
                  altVersions={feed.altVersions}
                  setAltVersions={feed.setAltVersions}
                  initialIds={feed.initialIds}
                  squadRoom={squadRoom}
                  specDocs={specDocs}
                  turnActions={turnActions}
                  decide={decide}
                  send={send}
                  newChat={{ draft: box.write, attach: box.attach, browse: pickFolder, update }}
                />
                <div aria-hidden="true" style={{ height: Math.max(0, composerHeight + 12 - LOG_SPACE) }} />
              </div>
            </div>

            <AnimatePresence>
              {scroll.away && messages.length > 0 && (
                <motion.button
                  key="jump"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  transition={{ duration: 0.18 }}
                  onClick={scroll.jump}
                  style={{ bottom: composerHeight - 24 }}
                  className="absolute left-1/2 z-30 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-line-strong bg-panel px-3 text-caption text-muted shadow-lg shadow-black/40 hover:text-fg"
                >
                  <ArrowDown size={13} />
                  {scroll.unseen && running ? 'New output' : 'Jump to latest'}
                </motion.button>
              )}
            </AnimatePresence>

            <Composer
              outer={composer}
              box={box}
              suggest={suggest}
              tone={strip.tone}
              top={
                plan && planMode !== 'folded' ? (
                  <PlanPopup
                    key={planId}
                    open={plan}
                    asking={planMode === 'asking'}
                    access={accessLevel(accessOf(session)).name}
                    busy={busy}
                    onAsk={askForChanges}
                    onCancelAsk={() => setPlanView(null)}
                    onApprove={() => void approvePlan()}
                    onFold={() => setPlanView({ id: planId, view: 'folded' })}
                  />
                ) : (
                  <Strip strip={strip} since={feed.since} busy={busy} approvals={building ? { on: !autonomous, onChange: (on) => void stopForApprovals(on) } : null} onAction={onStripAction} details={details} open={detailsOpen} onOpen={setDetailsOpen} />
                )
              }
              chip={modes.chip}
              notice={
                modes.choices &&
                modes.choices.length > 0 && (
                  <div role="group" aria-label="Pick a squad" className="flex flex-wrap items-center gap-1.5 border-b border-line px-3.5 py-2 text-caption text-muted">
                    Which squad?
                    {modes.choices.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          modes.setSquad(s)
                          box.focus()
                        }}
                        className="h-7 rounded-md border border-line-strong px-2.5 font-medium text-fg outline-none hover:bg-tint/[0.06] focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-9"
                      >
                        {s.name}
                      </button>
                    ))}
                  </div>
                )
              }
              placeholder={placeholder}
              running={running}
              addLabel={questions.length ? 'Answer' : approvals.length ? 'Do this instead' : 'Add now'}
              waitingForYou={approvals.length > 0 || questions.length > 0}
              hasFolder={!!session.workspace}
              noVision={noVision}
              nudges={nudges}
              queued={queued}
              onSend={(later) => void send(box.draft, later)}
              onStop={() => void api.chat.abort(id)}
              onCycleMode={modes.cycle}
              onRemoveNudge={(n) => void attempt(() => api.chat.unnudge(id, n.id))}
              onSendNow={(m) => {
                if (!running) {
                  promote(id, m.id)
                  return void drain(id)
                }
                unqueue(id, m.id)
                nudge(m)
              }}
              onEditQueued={(m) => {
                unqueue(id, m.id)
                box.append(m.text)
              }}
              onRemoveQueued={(m) => void unqueue(id, m.id)}
              bar={
                <ComposerBar
                  session={session}
                  mode={modes.mode}
                  running={running}
                  usage={feed.usage}
                  compacting={feed.compacting}
                  attached={box.attachments.length}
                  canSend={typed && !!session.model}
                  onMode={(m) => void modes.pick(m)}
                  onUpdate={update}
                  autonomous={autonomous}
                  onStopForApprovals={() => void stopForApprovals(true)}
                  onDocs={openSpecDocs}
                  onFiles={() => void box.pick()}
                  onFolder={() => setFolderOpen(true)}
                  onSkills={() => suggest.start('/')}
                  onAgents={() => suggest.start('@')}
                  onCompact={() => void compactNow()}
                  onStrip={() => void stripNow()}
                  onSend={() => void send()}
                  onStop={() => void api.chat.abort(id)}
                />
              }
              line={
                <QuietLine
                  session={session}
                  git={git}
                  running={running}
                  folderOpen={folderOpen}
                  onFolderOpen={setFolderOpen}
                  onUpdate={update}
                  onSession={(s) => {
                    onChange(s)
                    git.refresh()
                  }}
                />
              }
            />
          </div>
        </div>
        {side.panel.open && (
          <SidePanel
            session={session}
            messages={messages}
            update={update}
            state={side.panel}
            set={side.setPanel}
            gitChanges={git.changes}
            branch={git.branch}
            onUnpinOverview={side.unpinOverview}
            onAttach={(f) => void attachWorkspaceFile(f)}
            onInsert={(path) => {
              box.append(`\`${path}\` `, /\s$/.test(box.draft) ? '' : ' ')
              if (isMobile) side.setPanel({ open: false })
            }}
            onPickFolder={() => void pickFolder()}
          />
        )}
        {session.container && <ContainerSheet session={session} data={container} open={containerOpen} onClose={() => setContainerOpen(false)} />}
        {modes.choices?.length === 0 && (
          <Suspense fallback={null}>
            <SquadsModal open onClose={modes.closeChoices} agents={suggest.agents} onOpenAgent={modes.closeChoices} />
          </Suspense>
        )}
        {!isMobile && <SideChat sessionId={id} sessionTitle={session.title} />}
      </div>
    </FileLinks.Provider>
  )
}
