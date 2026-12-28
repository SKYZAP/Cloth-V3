import { useRef, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowsClockwise, ChatCircle, Check, CircleNotch, Desktop, ShieldWarning, Warning, WarningCircle } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { cardState, type BoardTicket } from '@shared/boards'
import type { ApprovalDecision, ChatSession, MissedRun, PendingApproval, PendingQuestion, WorkflowRunSummary } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { useChatRuntime } from '@/lib/chatRuntime'
import { useSyncEffect } from '@/lib/hooks'
import { attempt, useApp, type Page } from '@/lib/store'
import { DiffStat, DiffView } from '@/components/DiffView'
import { Input } from '@/components/ui'
import { useConnection } from './bridge'
import { desktopWord } from './compat'
import { allowLabel, alwaysLabel, answeredElsewhere, approvalAsk, approvalRisks, groupRuns, missedLine, runLine } from './inbox-items'
import { PhoneButton, PhoneHeading, PhoneIconButton, PhoneRow } from './parts'

const SETTLE_MS = 450

async function answer(id: string, send: () => Promise<void>): Promise<void> {
  try {
    await send()
  } catch (err) {
    if (!answeredElsewhere(err)) return useApp.getState().toast(err instanceof Error ? err.message : String(err), 'error')
    useChatRuntime.setState((s) => ({ approvals: s.approvals.filter((a) => a.id !== id), questions: s.questions.filter((q) => q.id !== id) }))
    useApp.getState().toast('That was already answered.', 'info')
  }
}

export function PhoneInbox({ onOpenPage }: { onOpenPage(page: Page): void }) {
  const approvals = useChatRuntime((s) => s.approvals)
  const questions = useChatRuntime((s) => s.questions)
  const tick = useApp((s) => s.reconnectTick)
  const online = useConnection((s) => s.state === 'online')
  const word = useConnection((s) => desktopWord(s.info?.platform))
  const [chats, setChats] = useState<Map<string, ChatSession>>(new Map())
  const [desktopChat, setDesktopChat] = useState<{ id: string; title: string } | null>(null)
  const [tickets, setTickets] = useState<BoardTicket[]>([])
  const [recent, setRecent] = useState<WorkflowRunSummary[]>([])
  const [missed, setMissed] = useState<MissedRun[]>([])
  const [names, setNames] = useState<Map<string, string>>(new Map())
  const [loading, setLoading] = useState(false)
  const latest = useRef(0)

  const load = async () => {
    const turn = ++latest.current
    setLoading(true)
    const [list, active, boards, flows, overview] = await Promise.all([
      api.chat.list().catch(warned('listing chats', null)),
      api.chat.active().catch(warned('reading the desktop chat', null)),
      api.boards.overview().catch(warned('loading boards', null)),
      api.workflows.list().catch(warned('listing automations', null)),
      api.workflows.overview().catch(warned('loading automations', null))
    ])
    if (turn !== latest.current) return
    if (list) setChats(new Map(list.map((c) => [c.id, c])))
    setDesktopChat(active)
    if (boards) setTickets((boards.tickets ?? []).filter((t) => cardState(t) === 'failing' || t.pipeline?.status === 'needsYou').slice(0, 6))
    if (flows) setNames(new Map(flows.map((f) => [f.id, f.name])))
    if (overview) {
      setRecent(overview.recent ?? [])
      setMissed(overview.missed ?? [])
    }
    setLoading(false)
  }
  useSyncEffect(() => {
    void load()
  }, [approvals.length, questions.length, tick])
  useEvent('boards', () => void load())
  useEvent('workflow', (e) => {
    if (e.type === 'automation' || e.type === 'missed') void load()
  })

  const order = useRef<{ ids: string[]; movedAt: number }>({ ids: [], movedAt: 0 })
  const ids = [...approvals, ...questions].map((x) => x.id)
  if (order.current.ids.some((id) => !ids.includes(id))) order.current.movedAt = Date.now()
  order.current.ids = ids
  const guarded = (id: string, send: () => Promise<void>) => (Date.now() - order.current.movedAt < SETTLE_MS ? Promise.resolve() : answer(id, send))

  const decide = (a: PendingApproval, decision: ApprovalDecision, reason?: string) => guarded(a.id, () => api.chat.resolveApproval(a.id, decision, reason))
  const reply = (q: PendingQuestion, text: string | null) => guarded(q.id, () => api.chat.answerQuestion(q.id, text))
  const title = (sessionId: string) => chats.get(sessionId)?.title ?? 'Chat'
  const openChat = (id: string) => useApp.getState().openChatById(id)

  const now = Date.now()
  const runs = groupRuns(recent, now)
  const waiting = approvals.length + questions.length
  const nothing = !waiting && !missed.length && !tickets.length && !runs.running.length && !runs.today.length && !runs.failed.length && !desktopChat
  const runRow = (run: WorkflowRunSummary) => (
    <PhoneRow
      key={run.id}
      icon={
        run.status === 'ok' ? (
          <Check size={16} className="text-ok" />
        ) : run.status === 'running' ? (
          <CircleNotch size={16} className="animate-spin text-info motion-reduce:animate-none" />
        ) : (
          <Warning size={16} className="text-warn" />
        )
      }
      title={names.get(run.workflowId) ?? 'Automation'}
      sub={runLine(run, now)}
      onClick={() => onOpenPage('workflows')}
    />
  )

  return (
    <div className="flex h-full flex-col">
      <header className="flex min-h-14 shrink-0 items-center gap-2 px-4">
        <h1 className="min-w-0 flex-1 truncate text-title font-semibold tracking-tight text-fg">Inbox</h1>
        {waiting > 0 && <span className="shrink-0 rounded-md bg-warn/10 px-2 py-1 text-caption font-medium tabular-nums text-warn">{waiting === 1 ? '1 needs you' : `${waiting} need you`}</span>}
        <PhoneIconButton aria-label="Refresh inbox" disabled={!online || loading} onClick={() => void load()} className="-mr-2">
          <ArrowsClockwise size={18} className={clsx(loading && 'animate-spin motion-reduce:animate-none')} />
        </PhoneIconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
        <div className="mx-auto flex min-h-full max-w-[640px] flex-col gap-3">
          <AnimatePresence initial={false}>
            {approvals.map((a) => (
              <Slot key={a.id}>
                <ApprovalItem approval={a} title={title(a.sessionId)} permissions={chats.get(a.sessionId)?.permissions} online={online} onDecide={(d, reason) => decide(a, d, reason)} onOpen={() => openChat(a.sessionId)} />
              </Slot>
            ))}
            {questions.map((q) => (
              <Slot key={q.id}>
                <QuestionItem question={q} title={title(q.sessionId)} online={online} onAnswer={(text) => reply(q, text)} onOpen={() => openChat(q.sessionId)} />
              </Slot>
            ))}
          </AnimatePresence>
          {nothing && (
            <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
              <Check size={24} className="text-ok" aria-hidden="true" />
              <div className="mt-3 text-section font-semibold text-fg">All clear</div>
              <p className="mt-1 max-w-[280px] text-body text-dim">When Cloth needs your OK or an answer, it shows here.</p>
            </div>
          )}
          {tickets.length > 0 && (
            <section className="space-y-2 pt-2">
              <PhoneHeading>Boards</PhoneHeading>
              <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">
                {tickets.map((t) => {
                  const failing = cardState(t) === 'failing'
                  return (
                    <PhoneRow
                      key={t.id}
                      icon={<WarningCircle size={16} className={failing ? 'text-danger-hi' : 'text-warn'} />}
                      title={`${t.key} ${t.title}`}
                      sub={failing ? 'Checks are failing' : 'Waiting for your review'}
                      onClick={() => onOpenPage('boards')}
                    />
                  )
                })}
              </div>
            </section>
          )}
          {missed.length > 0 && (
            <section className="space-y-2 pt-1">
              <PhoneHeading>Missed</PhoneHeading>
              {missed.map((m) => (
                <MissedItem key={m.id} missed={m} line={missedLine(m, now, word)} online={online} onDone={() => void load()} />
              ))}
            </section>
          )}
          {runs.running.length > 0 && (
            <section className="space-y-2 pt-2">
              <PhoneHeading>Now</PhoneHeading>
              <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">{runs.running.map(runRow)}</div>
            </section>
          )}
          {runs.today.length > 0 && (
            <section className="space-y-2 pt-2">
              <PhoneHeading>Earlier today</PhoneHeading>
              <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">{runs.today.map(runRow)}</div>
            </section>
          )}
          {runs.failed.length > 0 && (
            <section className="space-y-2 pt-2">
              <PhoneHeading>Did not finish</PhoneHeading>
              <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">{runs.failed.map(runRow)}</div>
            </section>
          )}
          {desktopChat && (
            <section className="space-y-2 pt-2">
              <PhoneHeading>Open on your {word}</PhoneHeading>
              <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">
                <PhoneRow icon={<Desktop size={16} className="text-muted" />} title={desktopChat.title} sub="Continue here" onClick={() => openChat(desktopChat.id)} />
              </div>
            </section>
          )}
          <p role="status" className="mt-auto flex items-center justify-center gap-2 pt-4 text-ui text-muted">
            <span aria-hidden="true" className={clsx('h-2 w-2 rounded-full', online ? 'bg-ok' : 'bg-warn')} />
            {online ? `Connected to your ${word}` : `Not connected to your ${word}`}
          </p>
        </div>
      </div>
    </div>
  )
}

function MissedItem({ missed, line, online, onDone }: { missed: MissedRun; line: string; online: boolean; onDone(): void }) {
  const [busy, setBusy] = useState<'run' | 'skip' | null>(null)
  const act = async (what: 'run' | 'skip') => {
    setBusy(what)
    await attempt<unknown>(() => (what === 'run' ? api.workflows.runMissed(missed.id) : api.workflows.skipMissed(missed.id)))
    setBusy(null)
    onDone()
  }
  return (
    <article aria-label={`${missed.name} was missed`} className="space-y-3 rounded-2xl border border-line-strong bg-panel p-4">
      <div className="flex items-start gap-2.5">
        <Warning size={18} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="break-words text-body font-semibold text-fg">{missed.name}</p>
          <p className="text-ui text-dim">{line}</p>
        </div>
      </div>
      <div className="flex gap-2">
        <PhoneButton tone="primary" className="flex-1" busy={busy === 'run'} disabled={!online || !!busy} onClick={() => void act('run')}>
          Run now
        </PhoneButton>
        <PhoneButton className="flex-1" busy={busy === 'skip'} disabled={!online || !!busy} onClick={() => void act('skip')}>
          Skip
        </PhoneButton>
      </div>
    </article>
  )
}

function Slot({ children }: { children: React.ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
      {children}
    </motion.div>
  )
}

function ItemHead({ icon, title, onOpen }: { icon: React.ReactNode; title: string; onOpen(): void }) {
  return (
    <button type="button" aria-label={`Open chat: ${title}`} onClick={onOpen} className="-my-2 flex min-h-11 w-full items-center gap-2.5 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
      <span className="shrink-0">{icon}</span>
      <span className="min-w-0 flex-1 truncate text-body font-semibold text-fg">{title}</span>
    </button>
  )
}

function ApprovalItem({
  approval,
  title,
  permissions,
  online,
  onDecide,
  onOpen
}: {
  approval: PendingApproval
  title: string
  permissions?: string
  online: boolean
  onDecide(decision: ApprovalDecision, reason?: string): Promise<void>
  onOpen(): void
}) {
  const [busy, setBusy] = useState<ApprovalDecision | null>(null)
  const [details, setDetails] = useState(false)
  const [reason, setReason] = useState('')
  const risks = approvalRisks(approval)
  const always = alwaysLabel(approval, permissions)
  const file = approval.kind === 'write' || approval.kind === 'edit'
  const decide = async (decision: ApprovalDecision, why?: string) => {
    setBusy(decision)
    try {
      await onDecide(decision, why?.trim() || undefined)
    } finally {
      setBusy(null)
    }
  }
  const locked = !online || !!busy
  return (
    <article aria-label={`${title}: ${approvalAsk(approval)}`} className="space-y-3 rounded-2xl border border-warn/60 bg-panel p-4">
      <ItemHead icon={<ShieldWarning size={18} className="text-warn" />} title={title} onOpen={onOpen} />
      <p className="break-words text-body text-fg">{approvalAsk(approval)}</p>
      {risks.length > 0 && (
        <ul aria-label="Risks" className="space-y-2">
          {risks.map((r) => (
            <li key={r.id} className="flex items-start gap-2">
              <Warning size={16} weight={r.serious ? 'fill' : 'regular'} className={clsx('mt-0.5 shrink-0', r.serious ? 'text-danger-hi' : 'text-warn')} aria-hidden="true" />
              <span className="min-w-0 break-words text-body text-fg">
                {r.title}
                {r.detail && <span className="block text-ui text-muted">{r.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {file ? (
        <div className="flex items-start gap-2 font-mono text-caption text-muted">
          <span className="min-w-0 flex-1 break-all">{approval.path}</span>
          <DiffStat added={approval.added ?? 0} removed={approval.removed ?? 0} />
        </div>
      ) : (
        approval.command && <p className={clsx('selectable whitespace-pre-wrap break-words font-mono text-caption text-muted', details ? 'max-h-[40vh] overflow-y-auto' : 'line-clamp-4')}>{approval.command}</p>
      )}
      {details && (
        <div className="space-y-3 border-t border-line pt-3">
          {approval.kind === 'command' && approval.path && <p className="break-all text-ui text-dim">Runs in {approval.path}</p>}
          {file && <DiffView diff={approval.diff ?? ''} maxHeight={320} filePath={approval.path} />}
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault()
              void decide('deny', reason)
            }}
          >
            <label className="block space-y-1.5 text-ui text-muted">
              <span>Say what to do instead</span>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} disabled={locked} className="h-11 w-full text-body" />
            </label>
            {reason.trim() && (
              <PhoneButton type="submit" tone="danger" className="w-full" busy={busy === 'deny'} disabled={locked}>
                Deny and send
              </PhoneButton>
            )}
          </form>
          {always && (
            <PhoneButton className="w-full" busy={busy === 'always'} disabled={locked} onClick={() => void decide('always')}>
              {always}
            </PhoneButton>
          )}
        </div>
      )}
      {approval.safePart && (
        <div className="space-y-2 border-t border-line pt-3">
          <p className="text-ui text-muted">You can run only this part:</p>
          <p className="selectable whitespace-pre-wrap break-words font-mono text-caption text-muted">{approval.safePart.command}</p>
          <PhoneButton className="w-full" busy={busy === 'safe'} disabled={locked} onClick={() => void decide('safe')}>
            Run only the safe part
          </PhoneButton>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <PhoneButton tone="primary" className="grow basis-[104px] px-3" busy={busy === 'allow'} disabled={locked} onClick={() => void decide('allow')}>
          {allowLabel(approval)}
        </PhoneButton>
        <PhoneButton className="grow basis-[104px] px-3" aria-expanded={details} onClick={() => setDetails(!details)}>
          {details ? 'Hide details' : 'See details'}
        </PhoneButton>
        <PhoneButton tone="danger" className="grow basis-[72px] px-3" busy={busy === 'deny'} disabled={locked} onClick={() => void decide('deny')}>
          Deny
        </PhoneButton>
      </div>
    </article>
  )
}

function QuestionItem({ question, title, online, onAnswer, onOpen }: { question: PendingQuestion; title: string; online: boolean; onAnswer(answer: string | null): Promise<void>; onOpen(): void }) {
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [other, setOther] = useState('')
  const options = question.options ?? []
  const typed = other.trim()
  const full = [...(question.multiple ? picked : []), typed].filter(Boolean).join(', ')
  const locked = busy || !online
  const send = async (text: string | null) => {
    setBusy(true)
    try {
      await onAnswer(text)
    } finally {
      setBusy(false)
    }
  }
  const short = options.length === 2 && options.every((o) => o.length <= 16)
  return (
    <article aria-label={`${title}: question`} className="space-y-3 rounded-2xl border border-line-strong bg-panel p-4">
      <ItemHead icon={<ChatCircle size={18} className="text-info" />} title={title} onOpen={onOpen} />
      <p className="selectable whitespace-pre-wrap break-words text-body text-fg">{question.question}</p>
      {options.length > 0 && (
        <div className={clsx('grid gap-2', short && 'grid-cols-2')}>
          {options.map((o) => {
            const on = picked.includes(o)
            return (
              <PhoneButton
                key={o}
                aria-pressed={question.multiple ? on : undefined}
                disabled={locked}
                className={clsx('min-w-0 whitespace-normal break-words', on && 'border-crimson-line bg-crimson-soft')}
                onClick={() => (question.multiple ? setPicked((p) => (on ? p.filter((x) => x !== o) : [...p, o])) : void send(o))}
              >
                {on && <Check size={14} weight="bold" aria-hidden="true" />}
                {o}
              </PhoneButton>
            )
          })}
        </div>
      )}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (full) void send(full)
        }}
      >
        {question.allowOther && <Input aria-label="Your answer" placeholder={options.length ? 'Or type your own answer' : 'Type your answer'} value={other} disabled={locked} onChange={(e) => setOther(e.target.value)} className="h-11 w-full text-body" />}
        <div className="flex gap-2">
          {(question.multiple || typed) && (
            <PhoneButton type="submit" tone="primary" className="flex-1" busy={busy} disabled={locked || !full}>
              Send answer
            </PhoneButton>
          )}
          <PhoneButton tone="quiet" className="ml-auto" disabled={locked} onClick={() => void send(null)}>
            Skip
          </PhoneButton>
        </div>
      </form>
    </article>
  )
}
