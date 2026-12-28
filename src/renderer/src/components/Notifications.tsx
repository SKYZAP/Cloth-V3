import { useCallback, useMemo, useState } from 'react'
import clsx from 'clsx'
import { ArrowsClockwise, CaretRight, ChatCircleDots, Check, CheckCircle, FlowArrow, GitDiff, Kanban, Trash, WarningCircle, X } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { boardColumn, type BoardOverview, type BoardTicket } from '@shared/boards'
import { ticketSub } from '@/pages/boards/ticketText'
import type { Workflow, WorkflowOverview, WorkflowRunSummary } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { useChatRuntime } from '@/lib/chatRuntime'
import { useHarness } from '@/lib/harness'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { useThreads } from '@/lib/threads'
import { attempt, useApp } from '@/lib/store'
import { timeAgo } from '@/lib/format'
import { Badge, Button, IconButton, Input, Modal, Spinner, confirmAction } from './ui'

type Filter = 'all' | 'approval' | 'review' | 'automation'

type QueueItem =
  | {
      id: string
      kind: 'approval'
      group: 'approval'
      title: string
      subtitle: string
      createdAt: number
      sessionId: string
      sessionTitle: string
      approvalId: string
      toolKind: string
      command?: string
      path?: string
      risk?: string
      diff?: string
      added?: number
      removed?: number
    }
  | {
      id: string
      kind: 'question'
      group: 'approval'
      title: string
      subtitle: string
      createdAt: number
      sessionId: string
      sessionTitle: string
      questionId: string
      question: string
      options: string[]
      allowOther: boolean
    }
  | {
      id: string
      kind: 'changes'
      group: 'review'
      title: string
      subtitle: string
      createdAt: number
      sessionId: string
      projectName: string | null
      fileCount: number
      branch?: string
      workspace?: string | null
    }
  | {
      id: string
      kind: 'ticket'
      group: 'review'
      title: string
      subtitle: string
      createdAt: number
      ticket: BoardTicket
    }
  | {
      id: string
      kind: 'automation'
      group: 'automation'
      title: string
      subtitle: string
      createdAt: number
      run: WorkflowRunSummary
      workflowName: string
      error: string | null
    }

export function NotificationsModal() {
  const open = useApp((s) => s.notificationsOpen)
  const setOpen = useApp((s) => s.setNotificationsOpen)
  const notifications = useApp((s) => s.notifications)
  const waiting = useChatRuntime((s) => s.approvals.length + s.questions.length)
  const [tab, setTab] = useState<'queue' | 'log'>('queue')
  useSyncEffect(() => {
    if (open) setTab(waiting > 0 || !notifications.length ? 'queue' : 'log')
  }, [open])
  const close = () => setOpen(false)
  return (
    <Modal open={open} onClose={close} title="Notifications" width={640}>
      <div role="tablist" aria-label="Notifications" className="mb-3 inline-flex items-center gap-0.5 rounded-lg border border-line bg-panel p-0.5 text-caption">
        {(
          [
            ['queue', 'Needs you'],
            ['log', 'Log']
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={clsx('flex h-7 items-center gap-1.5 rounded-md px-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line', tab === key ? 'bg-elev-2 font-medium text-fg' : 'text-muted hover:text-fg')}
          >
            {label}
            {key === 'log' && notifications.length > 0 && <span className="tabular-nums text-dim">{notifications.length}</span>}
          </button>
        ))}
      </div>
      {tab === 'queue' ? <Queue onDone={close} /> : <Log onDone={close} />}
    </Modal>
  )
}

function Queue({ onDone }: { onDone(): void }) {
  const openChatById = useApp((s) => s.openChatById)
  const setPage = useApp((s) => s.setPage)
  const toast = useApp((s) => s.toast)

  const approvals = useChatRuntime((s) => s.approvals)
  const questions = useChatRuntime((s) => s.questions)
  const runningIds = useChatRuntime((s) => s.runningIds)
  const sessions = useThreads((s) => s.sessions)
  const projects = useThreads((s) => s.projects)
  const gitChanges = useHarness((s) => s.gitChanges)

  const [boards, setBoards] = useState<BoardOverview | null>(null)
  const [flows, setFlows] = useState<Workflow[]>([])
  const [wfOverview, setWfOverview] = useState<WorkflowOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<Filter>('all')
  const [openId, setOpenId] = useState<string | null>(null)
  const [answerText, setAnswerText] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  useWindowKey(
    (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="alertdialog"]')) return
      if (answerText.trim()) {
        e.preventDefault()
        e.stopPropagation()
        setAnswerText('')
      } else if (openId) {
        e.preventDefault()
        e.stopPropagation()
        setOpenId(null)
      } else if (filter !== 'all') {
        e.preventDefault()
        e.stopPropagation()
        setFilter('all')
      }
    },
    [answerText, openId, filter],
    true
  )

  const loadExtra = useCallback(async () => {
    setLoading(true)
    const [b, fl, wo] = await Promise.all([
      api.boards.overview().catch(warned('loading boards overview', null)),
      api.workflows.list().catch(warned('listing automations', [] as Workflow[])),
      api.workflows.overview().catch(warned('loading automation overview', null))
    ])
    setBoards(b)
    setFlows(fl)
    setWfOverview(wo)
    setLoading(false)
  }, [])

  useSyncEffect(() => {
    void loadExtra()
  }, [loadExtra])

  useEvent('boards', () => void loadExtra())
  useEvent('workflow', (e) => {
    if (e.type === 'run' && e.run.status !== 'running') void loadExtra()
  })

  const items = useMemo<QueueItem[]>(() => {
    const sessionById = new Map(sessions.map((s) => [s.id, s]))
    const projectById = new Map(projects.map((p) => [p.id, p]))
    const flowNameById = new Map(flows.map((f) => [f.id, f.name]))
    const runSet = new Set(runningIds)
    const out: QueueItem[] = []

    for (const a of approvals) {
      const s = sessionById.get(a.sessionId)
      out.push({
        id: `appr:${a.id}`,
        kind: 'approval',
        group: 'approval',
        title: s?.title ?? 'Chat waiting for approval',
        subtitle: a.command || a.path || (a.tool ? `${a.tool.server}:${a.tool.name}` : `Approve ${a.kind}`),
        createdAt: a.createdAt,
        sessionId: a.sessionId,
        sessionTitle: s?.title ?? 'Untitled chat',
        approvalId: a.id,
        toolKind: a.kind,
        command: a.command,
        path: a.path,
        risk: a.risk,
        diff: a.diff,
        added: a.added,
        removed: a.removed
      })
    }

    for (const q of questions) {
      const s = sessionById.get(q.sessionId)
      out.push({
        id: `q:${q.id}`,
        kind: 'question',
        group: 'approval',
        title: s?.title ?? 'Chat waiting for an answer',
        subtitle: q.question,
        createdAt: q.createdAt,
        sessionId: q.sessionId,
        sessionTitle: s?.title ?? 'Untitled chat',
        questionId: q.id,
        question: q.question,
        options: q.options,
        allowOther: q.allowOther
      })
    }

    for (const s of sessions) {
      if (s.archivedAt) continue
      const changes = gitChanges[s.id] ?? 0
      if (changes <= 0) continue
      const proj = s.projectId ? projectById.get(s.projectId)?.name ?? null : null
      out.push({
        id: `changes:${s.id}`,
        kind: 'changes',
        group: 'review',
        title: s.title,
        subtitle: `${changes} uncommitted ${changes === 1 ? 'file' : 'files'}${runSet.has(s.id) ? ' · Running' : ' · Ready for review'}`,
        createdAt: s.updatedAt,
        sessionId: s.id,
        projectName: proj,
        fileCount: changes,
        workspace: s.workspace
      })
    }

    for (const t of boards?.tickets ?? []) {
      const needsAttention = boardColumn(t) === 'you' || (!!t.linkedPr && t.stage === 'pr')
      if (!needsAttention) continue
      const pr = t.pipeline?.pr ?? t.linkedPr
      out.push({
        id: `ticket:${t.id}`,
        kind: 'ticket',
        group: 'review',
        title: `${t.key} · ${t.title}`,
        subtitle: t.pipeline?.status === 'error' ? t.pipeline?.note || 'Stopped' : pr ? `PR #${pr.number}` : ticketSub(t),
        createdAt: Date.now(),
        ticket: t
      })
    }

    for (const r of wfOverview?.recent.slice(0, 12) ?? []) {
      if (r.status === 'running') continue
      const name = flowNameById.get(r.workflowId) ?? 'Automation'
      out.push({
        id: `run:${r.id}`,
        kind: 'automation',
        group: 'automation',
        title: name,
        subtitle: r.status === 'error' ? r.error || r.failedStep || 'Run failed' : `Completed · ${r.steps} ${r.steps === 1 ? 'step' : 'steps'}`,
        createdAt: r.startedAt,
        run: r,
        workflowName: name,
        error: r.error || r.failedStep || null
      })
    }

    return out.sort((a, b) => {
      const rank = (x: QueueItem) => (x.group === 'approval' ? 0 : x.kind === 'changes' || (x.kind === 'ticket' && x.ticket.pipeline?.status === 'needsYou') ? 1 : 2)
      const dr = rank(a) - rank(b)
      return dr !== 0 ? dr : b.createdAt - a.createdAt
    })
  }, [approvals, questions, sessions, projects, gitChanges, runningIds, boards, flows, wfOverview])

  const counts = useMemo(
    () => ({
      all: items.length,
      approval: items.filter((i) => i.group === 'approval').length,
      review: items.filter((i) => i.group === 'review').length,
      automation: items.filter((i) => i.group === 'automation').length
    }),
    [items]
  )

  const shown = useMemo(() => (filter === 'all' ? items : items.filter((i) => i.group === filter)), [items, filter])
  const selected = useMemo(() => shown.find((i) => i.id === openId) ?? null, [shown, openId])

  useSyncEffect(() => {
    setAnswerText('')
  }, [selected?.id])

  const resolve = async (approvalId: string, decision: 'allow' | 'always' | 'deny') => {
    setBusyId(approvalId)
    await attempt(() => api.chat.resolveApproval(approvalId, decision))
    setBusyId(null)
    toast(decision === 'deny' ? 'Denied action' : decision === 'always' ? 'Allowed for session' : 'Approved action', 'ok')
  }

  const answer = async (questionId: string, value: string | null) => {
    setBusyId(questionId)
    await attempt(() => api.chat.answerQuestion(questionId, value))
    setBusyId(null)
    setAnswerText('')
  }

  const openThreadChanges = (sessionId: string) => {
    onDone()
    openChatById(sessionId)
    requestAnimationFrame(() => {
      useHarness.getState().requestToggleInspector('git')
    })
  }

  const dot = (item: QueueItem) =>
    item.kind === 'approval' || item.kind === 'question'
      ? 'bg-warn'
      : (item.kind === 'automation' && item.run.status === 'error') || (item.kind === 'ticket' && item.ticket.pipeline?.status === 'error')
        ? 'bg-danger'
        : 'bg-ok'
  const tag = (item: QueueItem) =>
    item.kind === 'approval'
      ? 'Approval'
      : item.kind === 'question'
        ? 'Question'
        : item.kind === 'changes'
          ? `${item.fileCount} ${item.fileCount === 1 ? 'file' : 'files'}`
          : item.kind === 'ticket'
            ? 'Ticket'
            : item.run.status === 'error'
              ? 'Failed'
              : 'Automation'

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Filter" className="inline-flex items-center gap-0.5 text-caption">
          {(
            [
              ['all', 'All', counts.all],
              ['approval', 'Needs approval', counts.approval],
              ['review', 'Ready for review', counts.review],
              ['automation', 'Automations', counts.automation]
            ] as const
          ).map(([key, label, n]) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
              className={clsx('flex h-7 items-center gap-1.5 rounded-md px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line', filter === key ? 'bg-elev-2 font-medium text-fg' : 'text-muted hover:text-fg')}
            >
              <span>{label}</span>
              <span className="tabular-nums text-dim">{n}</span>
            </button>
          ))}
        </div>
        <IconButton aria-label="Refresh" title="Refresh" onClick={() => void loadExtra()}>
          {loading ? <Spinner size={14} /> : <ArrowsClockwise size={15} />}
        </IconButton>
      </div>
      {!shown.length ? (
        <div className="py-10 text-center">
          <CheckCircle size={20} className="mx-auto mb-2 text-muted" />
          <div className="text-ui font-medium text-fg">All clear</div>
          <p className="mt-1 text-caption text-dim">{filter === 'all' ? 'No approvals, questions, changes to review or flagged runs.' : 'Nothing here right now.'}</p>
        </div>
      ) : (
        <ul aria-label="Needs you" className="max-h-[56vh] divide-y divide-line overflow-y-auto rounded-[10px] border border-line bg-bg">
          {shown.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-expanded={selected?.id === item.id}
                onClick={() => setOpenId(selected?.id === item.id ? null : item.id)}
                className={clsx('flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line', selected?.id === item.id ? 'bg-elev-2' : 'hover:bg-elev/60')}
              >
                <span className={clsx('mt-1.5 h-2 w-2 shrink-0 rounded-full', dot(item))} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-ui font-medium text-fg">{item.title}</span>
                    <span className="shrink-0 tabular-nums text-micro text-dim">{timeAgo(item.createdAt)}</span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-2">
                    <span className="truncate text-caption text-dim">{item.subtitle}</span>
                    <span className="shrink-0 rounded border border-line bg-panel px-1.5 py-px font-mono text-micro tabular-nums text-muted">{tag(item)}</span>
                  </div>
                </div>
                <CaretRight size={12} className={clsx('mt-1.5 shrink-0 text-dim transition-transform', selected?.id === item.id && 'rotate-90')} />
              </button>
              {selected?.id === item.id && (
                <div className="space-y-3 border-t border-line bg-panel/40 px-3 py-3">
                {selected.kind === 'approval' && (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-line bg-panel p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-caption text-dim">
                        <span>Action ({selected.toolKind})</span>
                        {selected.risk && <Badge tone="warn">{selected.risk}</Badge>}
                      </div>
                      <pre className="overflow-x-auto rounded-lg border border-line bg-bg p-3 font-mono text-caption text-fg">
                        {selected.command || selected.path || selected.subtitle}
                      </pre>
                      {selected.diff && (
                        <pre className="max-h-72 overflow-auto rounded-lg border border-line bg-bg p-3 font-mono text-micro text-muted">
                          {selected.diff}
                        </pre>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="primary" icon={<Check size={14} weight="bold" />} loading={busyId === selected.approvalId} onClick={() => void resolve(selected.approvalId, 'allow')}>
                        Approve once
                      </Button>
                      <Button variant="secondary" disabled={busyId === selected.approvalId} onClick={() => void resolve(selected.approvalId, 'always')}>
                        Allow for session
                      </Button>
                      <Button variant="danger" icon={<X size={14} />} disabled={busyId === selected.approvalId} onClick={() => void resolve(selected.approvalId, 'deny')}>
                        Deny
                      </Button>
                    </div>
                  </div>
                )}

                {selected.kind === 'question' && (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-line bg-panel p-4 space-y-3">
                      <p className="text-body text-fg">{selected.question}</p>
                      {selected.options.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {selected.options.map((opt) => (
                            <Button key={opt} variant="outline" size="sm" disabled={busyId === selected.questionId} onClick={() => void answer(selected.questionId, opt)}>
                              {opt}
                            </Button>
                          ))}
                        </div>
                      )}
                      {selected.allowOther && (
                        <form
                          className="flex items-center gap-2 pt-1"
                          onSubmit={(e) => {
                            e.preventDefault()
                            if (answerText.trim()) void answer(selected.questionId, answerText.trim())
                          }}
                        >
                          <Input value={answerText} onChange={(e) => setAnswerText(e.target.value)} placeholder="Type a custom answer…" aria-label="Custom answer" />
                          <Button type="submit" variant="primary" size="sm" loading={busyId === selected.questionId} disabled={!answerText.trim()}>
                            Reply
                          </Button>
                        </form>
                      )}
                    </div>
                    <Button variant="ghost" size="sm" disabled={busyId === selected.questionId} onClick={() => void answer(selected.questionId, null)}>
                      Skip question
                    </Button>
                  </div>
                )}

                {selected.kind === 'changes' && (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-line bg-panel p-4 space-y-2">
                      <div className="flex items-center justify-between text-ui">
                        <span className="text-muted">Uncommitted workspace changes</span>
                        <span className="font-mono tabular-nums text-fg">{selected.fileCount} {selected.fileCount === 1 ? 'file' : 'files'}</span>
                      </div>
                      {selected.projectName && <div className="text-caption text-dim">Project: {selected.projectName}</div>}
                      {selected.workspace && <div className="truncate font-mono text-caption text-dim">{selected.workspace}</div>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="primary" icon={<GitDiff size={14} />} onClick={() => openThreadChanges(selected.sessionId)}>
                        Review changes
                      </Button>
                      <Button variant="outline" icon={<ChatCircleDots size={14} />} onClick={() => (onDone(), openChatById(selected.sessionId))}>
                        Continue chat
                      </Button>
                    </div>
                  </div>
                )}

                {selected.kind === 'ticket' && (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-line bg-panel p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-caption text-dim">
                        <span className="font-mono text-fg">{selected.ticket.key}</span>
                        <span>·</span>
                        <span>Stage: {selected.ticket.stage}</span>
                        {(selected.ticket.pipeline?.pr ?? selected.ticket.linkedPr) && (
                          <>
                            <span>·</span>
                            <span className="font-mono text-ok">PR #{(selected.ticket.pipeline?.pr ?? selected.ticket.linkedPr)!.number}</span>
                          </>
                        )}
                      </div>
                      {selected.ticket.description && (
                        <p className="whitespace-pre-wrap text-ui leading-relaxed text-muted">{selected.ticket.description}</p>
                      )}
                      {selected.ticket.pipeline?.status === 'error' && selected.ticket.pipeline.note && (
                        <div className="flex items-start gap-2 rounded-lg border border-danger-line bg-danger-soft p-3 text-caption text-danger-hi">
                          <WarningCircle size={15} className="mt-0.5 shrink-0" />
                          <span>{selected.ticket.pipeline.note}</span>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="primary" icon={<Kanban size={14} />} onClick={() => (onDone(), setPage('boards'))}>
                        Open in Boards
                      </Button>
                    </div>
                  </div>
                )}

                {selected.kind === 'automation' && (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-line bg-panel p-4 space-y-2">
                      <div className="flex items-center justify-between text-caption">
                        <span className="text-dim">Run trigger: {selected.run.trigger}</span>
                        <Badge tone={selected.run.status === 'error' ? 'danger' : 'ok'}>{selected.run.status}</Badge>
                      </div>
                      <div className="text-ui text-muted">
                        Steps completed: <span className="tabular-nums text-fg">{selected.run.steps}</span>
                        {selected.run.durationMs != null && (
                          <>
                            {' '}· Duration: <span className="tabular-nums text-fg">{Math.round(selected.run.durationMs / 1000)}s</span>
                          </>
                        )}
                      </div>
                      {selected.error && (
                        <div className="rounded-lg border border-danger-line bg-danger-soft p-3 text-caption text-danger-hi">
                          {selected.error}
                        </div>
                      )}
                    </div>
                    <Button variant="primary" icon={<FlowArrow size={14} />} onClick={() => (onDone(), setPage('workflows'))}>
                      Open in Automations
                    </Button>
                  </div>
                )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Log({ onDone }: { onDone(): void }) {
  const notifications = useApp((s) => s.notifications)
  const clear = useApp((s) => s.clearNotifications)
  return notifications.length ? (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-caption text-dim">
        <span>Last {notifications.length} event{notifications.length === 1 ? '' : 's'} this session</span>
        <button
          type="button"
          onClick={async () => {
            if (await confirmAction('Clear all events from this session’s notification log?', { title: 'Clear log?', confirmLabel: 'Clear', danger: true })) clear()
          }}
          className="flex items-center gap-1 rounded-md px-2 py-1 text-caption text-muted transition-colors hover:bg-danger-soft hover:text-danger-hi"
        >
          <Trash size={12} /> Clear log
        </button>
      </div>
      <div className="max-h-[52vh] divide-y divide-line overflow-y-auto rounded-[10px] border border-line bg-bg">
        {notifications.map((n) => (
          <div key={n.id} className="flex items-start gap-2.5 px-3 py-2.5 text-ui">
            <span className={clsx('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', n.kind === 'error' ? 'bg-danger' : n.kind === 'ok' ? 'bg-ok' : 'bg-info')} />
            <div className="min-w-0 flex-1">
              {n.title && <div className="font-medium text-fg">{n.title}</div>}
              <div className={clsx('selectable break-words', n.title ? 'mt-0.5 text-caption text-muted' : 'text-fg')}>{n.text}</div>
              <div className="mt-0.5 font-mono text-micro text-dim">{new Date(n.at).toLocaleTimeString()}</div>
              {n.actions && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {n.actions.map((a) => (
                    <button
                      key={a.label}
                      type="button"
                      onClick={() => (a.run(), onDone())}
                      className={clsx(
                        'h-7 rounded-md px-2.5 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                        a.primary ? 'bg-crimson text-white hover:bg-crimson-hi' : 'border border-line-strong text-muted hover:bg-elev-2 hover:text-fg'
                      )}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {n.action && (
              <button type="button" onClick={() => (n.action!.run(), onDone())} className="shrink-0 rounded-md border border-line-strong px-2 py-1 text-caption font-medium text-fg hover:bg-elev-2">
                {n.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  ) : (
    <div className="py-10 text-center text-ui text-dim">No notifications or errors yet in this session.</div>
  )
}
