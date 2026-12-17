import { useCallback, useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import {
  ArrowsClockwise,
  ChatCircleDots,
  Check,
  CheckCircle,
  FlowArrow,
  GitDiff,
  GitPullRequest,
  Kanban,
  Question,
  ShieldCheck,
  WarningCircle,
  X
} from '@phosphor-icons/react'
import type { BoardOverview, BoardTicket } from '@shared/boards'
import type { Workflow, WorkflowOverview, WorkflowRunSummary } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { useChatRuntime } from '@/lib/chatRuntime'
import { useHarness } from '@/lib/harness'
import { useThreads } from '@/lib/threads'
import { attempt, useApp } from '@/lib/store'
import { timeAgo } from '@/lib/format'
import { Badge, Button, IconButton, Input, PageHeader, PageTitle, Spinner } from '@/components/ui'

type Filter = 'all' | 'approval' | 'review' | 'automation'

type InboxItem =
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

/**
 * Triage queue uniting Cursor Ready-for-Review, Antigravity Inbox, and Codex PR review:
 * pending approvals/questions, threads with uncommitted diffs, tickets awaiting review, and recent automation runs.
 */
export function InboxPage() {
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
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [answerText, setAnswerText] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const loadExtra = useCallback(async () => {
    setLoading(true)
    const [b, fl, wo] = await Promise.all([
      api.boards.overview().catch(() => null),
      api.workflows.list().catch(() => [] as Workflow[]),
      api.workflows.overview().catch(() => null)
    ])
    setBoards(b)
    setFlows(fl)
    setWfOverview(wo)
    setLoading(false)
  }, [])

  useEffect(() => {
    void loadExtra()
  }, [loadExtra])

  useEvent('boards', () => void loadExtra())
  useEvent('workflow', (e) => {
    if (e.type === 'run' && e.run.status !== 'running') void loadExtra()
  })

  const items = useMemo<InboxItem[]>(() => {
    const sessionById = new Map(sessions.map((s) => [s.id, s]))
    const projectById = new Map(projects.map((p) => [p.id, p]))
    const flowNameById = new Map(flows.map((f) => [f.id, f.name]))
    const runSet = new Set(runningIds)
    const out: InboxItem[] = []

    for (const a of approvals) {
      const s = sessionById.get(a.sessionId)
      out.push({
        id: `appr:${a.id}`,
        kind: 'approval',
        group: 'approval',
        title: s?.title ?? 'Thread waiting for approval',
        subtitle: a.command || a.path || (a.tool ? `${a.tool.server}:${a.tool.name}` : `Approve ${a.kind}`),
        createdAt: a.createdAt,
        sessionId: a.sessionId,
        sessionTitle: s?.title ?? 'Untitled thread',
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
        title: s?.title ?? 'Thread waiting for answer',
        subtitle: q.question,
        createdAt: q.createdAt,
        sessionId: q.sessionId,
        sessionTitle: s?.title ?? 'Untitled thread',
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
      const needsAttention = t.pipeline?.status === 'needsYou' || t.pipeline?.status === 'error' || t.stage === 'pr' || t.stage === 'rev'
      if (!needsAttention) continue
      const pr = t.pipeline?.pr ?? t.linkedPr
      out.push({
        id: `ticket:${t.id}`,
        kind: 'ticket',
        group: 'review',
        title: `${t.key} · ${t.title}`,
        subtitle: t.pipeline?.status === 'error' ? t.pipeline?.note || 'Pipeline error — inspect details' : pr ? `PR #${pr.number}` : 'Ticket awaiting review',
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
      const rank = (x: InboxItem) => (x.group === 'approval' ? 0 : x.kind === 'changes' || (x.kind === 'ticket' && x.ticket.pipeline?.status === 'needsYou') ? 1 : 2)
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
  const selected = useMemo(() => shown.find((i) => i.id === selectedId) ?? shown[0] ?? null, [shown, selectedId])

  useEffect(() => {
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
    openChatById(sessionId)
    requestAnimationFrame(() => {
      useHarness.getState().requestToggleInspector('git')
    })
  }

  return (
    <div className="flex h-full flex-col bg-bg">
      <PageHeader
        title={<PageTitle>Inbox</PageTitle>}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div role="tablist" aria-label="Inbox filters" className="inline-flex items-center gap-0.5 rounded-lg border border-line bg-panel p-0.5 text-caption">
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
                  role="tab"
                  aria-selected={filter === key}
                  onClick={() => setFilter(key)}
                  className={clsx(
                    'flex h-7 items-center gap-1.5 rounded-md px-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                    filter === key ? 'bg-elev-2 font-medium text-fg' : 'text-muted hover:text-fg'
                  )}
                >
                  <span>{label}</span>
                  <span className="tabular-nums text-dim">{n}</span>
                </button>
              ))}
            </div>
            <IconButton aria-label="Refresh inbox" title="Refresh inbox" onClick={() => void loadExtra()}>
              {loading ? <Spinner size={14} /> : <ArrowsClockwise size={15} />}
            </IconButton>
          </div>
        }
      />

      {!shown.length ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <div className="max-w-sm text-center">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-panel text-muted">
              <CheckCircle size={20} />
            </div>
            <h2 className="text-body font-semibold text-fg">Inbox zero</h2>
            <p className="mt-1 text-ui text-dim">
              {filter === 'all'
                ? 'No pending approvals, questions, ready-for-review diffs, or flagged tickets right now.'
                : 'Nothing in this filter right now.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden mobile:flex-col">
          {/* Left Triage Queue */}
          <div className="w-[360px] shrink-0 overflow-y-auto border-r border-line bg-panel/35 mobile:max-h-[42vh] mobile:w-full mobile:border-b mobile:border-r-0">
            <ul aria-label="Inbox queue" className="divide-y divide-line">
              {shown.map((item) => {
                const active = selected?.id === item.id
                const dotClass =
                  item.kind === 'approval' || item.kind === 'question'
                    ? 'bg-warn'
                    : (item.kind === 'automation' && item.run.status === 'error') || (item.kind === 'ticket' && item.ticket.pipeline?.status === 'error')
                      ? 'bg-danger'
                      : 'bg-ok'
                const tag =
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
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={clsx(
                        'flex w-full items-start gap-2.5 px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line',
                        active ? 'bg-elev-2' : 'hover:bg-elev/60'
                      )}
                    >
                      <span className={clsx('mt-1.5 h-2 w-2 shrink-0 rounded-full', dotClass)} aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-ui font-medium text-fg">{item.title}</span>
                          <span className="shrink-0 tabular-nums text-micro text-dim">{timeAgo(item.createdAt)}</span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <span className="truncate text-caption text-dim">{item.subtitle}</span>
                          <span className="shrink-0 rounded border border-line bg-panel px-1.5 py-px font-mono text-micro tabular-nums text-muted">
                            {tag}
                          </span>
                        </div>
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>

          {/* Right Detail Inspector */}
          <div className="min-w-0 flex-1 overflow-y-auto p-6 mobile:p-4">
            {selected && (
              <div className="mx-auto max-w-2xl space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-caption text-dim">
                      {selected.kind === 'approval' && <ShieldCheck size={14} className="text-warn" aria-hidden="true" />}
                      {selected.kind === 'question' && <Question size={14} className="text-warn" aria-hidden="true" />}
                      {selected.kind === 'changes' && <GitDiff size={14} className="text-ok" aria-hidden="true" />}
                      {selected.kind === 'ticket' && <GitPullRequest size={14} className="text-ok" aria-hidden="true" />}
                      {selected.kind === 'automation' && <FlowArrow size={14} className="text-muted" aria-hidden="true" />}
                      <span className="capitalize">{selected.kind === 'changes' ? 'Uncommitted changes' : selected.kind}</span>
                      <span>·</span>
                      <span className="tabular-nums">{timeAgo(selected.createdAt)}</span>
                    </div>
                    <h2 className="mt-1 text-title font-semibold tracking-tight text-fg">{selected.title}</h2>
                  </div>

                  {(selected.kind === 'approval' || selected.kind === 'question' || selected.kind === 'changes') && (
                    <Button variant="outline" size="sm" icon={<ChatCircleDots size={14} />} onClick={() => openChatById(selected.sessionId)}>
                      Open thread
                    </Button>
                  )}
                </div>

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
                      <Button variant="outline" icon={<ChatCircleDots size={14} />} onClick={() => openChatById(selected.sessionId)}>
                        Continue thread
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
                      <Button variant="primary" icon={<Kanban size={14} />} onClick={() => setPage('boards')}>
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
                    <Button variant="primary" icon={<FlowArrow size={14} />} onClick={() => setPage('workflows')}>
                      Open in Automations
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
