import { useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowSquareOut, ArrowUpRight, ChatCircleDots, Check, CheckCircle, DotsThree, FolderOpen, PencilSimple, Robot, Trash } from '@phosphor-icons/react'
import { goalOf, ticketStep, TRACKER_NAMES, type BoardAgents, type BoardOverview, type BoardProjectSettings, type BoardTicket, type TicketDocs, type TrackerKind } from '@shared/boards'
import { openFix, type Agent, type StageGate } from '@shared/types'
import { api, useAsync } from '@/lib/api'
import { useBackHandler } from '@/lib/back'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { leaveDraft } from '@/lib/drafts'
import { remember } from '@/lib/prefs'
import { AXIS_NAME, fixMessage, isNothing, splitSummary } from '@/lib/stageGate'
import { attempt, useApp } from '@/lib/store'
import { ContextMenu, type MenuEntry } from '@/components/ContextMenu'
import { Inspector } from '@/components/Inspector'
import { MergeLedger } from '@/components/MergeLedger'
import { Badge, Button, IconButton, Spinner, Textarea, confirmAction } from '@/components/ui'
import { AgentPicks } from './AgentPicks'
import { Face } from './Columns'
import { LinkedPrBox, TicketDetailsBox } from './Details'
import { ChangeList, DrawerHead, Fold, NoteForm, Questions, Section, SpecView, StepBar } from './parts'
import { inCopy, openFindings, ticketPrompt, ticketSub, ticketWorker } from './ticketText'

export type Run = (fn: () => Promise<BoardOverview>, done?: string) => Promise<boolean>

interface Props {
  ticket: BoardTicket
  kind: TrackerKind
  settings: BoardProjectSettings
  chatProjectId: string | null
  agents: Agent[]
  onClose(): void
  onFolder(): Promise<boolean>
  run: Run
}

export function TicketDrawer({ ticket, onClose, ...rest }: Omit<Props, 'ticket'> & { ticket: BoardTicket | null }) {
  useBackHandler(!!ticket, onClose)
  return (
    <Inspector open={!!ticket} label={ticket?.title ?? 'Ticket'} onClose={onClose} width={580}>
      {ticket && <Body key={ticket.id} ticket={ticket} onClose={onClose} {...rest} />}
    </Inspector>
  )
}

type Tab = 'ticket' | 'spec' | 'changes' | 'review'

function firstTab(t: BoardTicket): Tab {
  const p = t.pipeline
  if (p?.status !== 'needsYou') return 'ticket'
  if (p.ship?.waiting === 'spec') return 'spec'
  if (p.ship?.waiting === 'problems') return 'review'
  return p.stage === 'pr' ? (p.pr ? 'review' : 'changes') : 'ticket'
}

function Body({ ticket: t, kind, settings, chatProjectId, agents, onClose, onFolder, run }: Props) {
  const p = t.pipeline
  const waiting = p?.status === 'needsYou' ? p.ship?.waiting : undefined
  const [tab, setTab] = useState<Tab>(() => firstTab(t))
  const [noting, setNoting] = useState(false)
  const [picks, setPicks] = useState<BoardAgents>(settings.agents)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const stageKey = `${p?.stage ?? ''}:${waiting ?? ''}:${p?.status ?? ''}`
  const prevStageKey = useRef(stageKey)
  useSyncEffect(() => {
    if (prevStageKey.current === stageKey) return
    prevStageKey.current = stageKey
    setTab(firstTab(t))
  }, [stageKey])
  const docs = useAsync<TicketDocs>(() => api.boards.docs(t.id), [t.id, p?.updatedAt]).data
  const gates = (p?.ship?.gates ?? []).filter((g) => g.stage === 'build' || g.stage === 'review')
  const tabs: { id: Tab; label: string }[] = [
    { id: 'ticket', label: 'Ticket' },
    ...(docs?.spec || waiting === 'spec' ? [{ id: 'spec' as const, label: 'Spec' }] : []),
    ...(p && (p.stage === 'rev' || p.stage === 'pr') ? [{ id: 'changes' as const, label: 'Changes' }] : []),
    ...(gates.length || p?.pr || t.linkedPr ? [{ id: 'review' as const, label: 'Review' }] : [])
  ]
  const shown = tabs.some((x) => x.id === tab) ? tab : 'ticket'
  const busy = p?.status === 'running' || p?.status === 'queued'
  const worker = agents.find((a) => a.id === ticketWorker(t)) ?? ('cloth' as const)
  const tabKeys = (e: React.KeyboardEvent) => {
    const i = tabs.findIndex((x) => x.id === shown)
    const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : -1
    if (next < 0) return
    e.preventDefault()
    setTab(tabs[next].id)
    document.getElementById(`ticket-tab-${tabs[next].id}`)?.focus()
  }
  return (
    <>
      <DrawerHead
        title={t.title}
        onClose={onClose}
        actions={
          <IconButton
            aria-label="More for this ticket"
            title="More"
            aria-haspopup="menu"
            aria-expanded={!!menu}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setMenu({ x: r.right - 240, y: r.bottom + 4 })
            }}
          >
            <DotsThree size={18} weight="bold" />
          </IconButton>
        }
      >
        <div className="mt-1.5 flex min-w-0 items-center gap-2 text-ui text-muted">
          {p && <Face who={worker} size={22} working={p.status === 'running'} />}
          <span className="min-w-0 truncate">{p?.status === 'running' && p.activity ? p.activity : ticketSub(t)}</span>
          <span className="ml-auto shrink-0 pr-2 font-mono text-caption text-dim">{t.key}</span>
        </div>
        {p && <div className="pr-2"><StepBar {...ticketStep(p, !!settings.approvals)} live={p.status === 'running'} /></div>}
      </DrawerHead>
      {menu && <ContextMenu at={menu} label="More for this ticket" onClose={() => setMenu(null)} entries={menuEntries({ t, kind, settings, chatProjectId, busy, run, onClose })} />}
      {tabs.length > 1 && (
        <div role="tablist" aria-label="Ticket" onKeyDown={tabKeys} className="flex shrink-0 gap-5 border-b border-line px-5">
          {tabs.map((x) => (
            <button
              key={x.id}
              id={`ticket-tab-${x.id}`}
              role="tab"
              type="button"
              aria-selected={shown === x.id}
              aria-controls="ticket-tabpanel"
              tabIndex={shown === x.id ? 0 : -1}
              onClick={() => setTab(x.id)}
              className={clsx('-mb-px h-10 border-b-2 text-ui font-medium transition-colors focus-visible:outline-2 focus-visible:outline-crimson-line', shown === x.id ? 'border-crimson text-fg' : 'border-transparent text-dim hover:text-muted')}
            >
              {x.label}
            </button>
          ))}
        </div>
      )}
      <div id="ticket-tabpanel" role={tabs.length > 1 ? 'tabpanel' : undefined} aria-labelledby={tabs.length > 1 ? `ticket-tab-${shown}` : undefined} className="grid min-h-0 flex-1 grid-cols-1 content-start gap-5 overflow-y-auto px-5 py-4 [overflow-wrap:anywhere]">
        {shown === 'ticket' && <TicketTab ticket={t} agents={agents} picks={picks} onPicks={setPicks} busy={busy} run={run} />}
        {shown === 'spec' && (docs ? <SpecView docs={docs} /> : <Spinner />)}
        {shown === 'changes' && <Changes ticket={t} />}
        {shown === 'review' && <ReviewTab ticket={t} gates={gates} />}
      </div>
      <Footer ticket={t} waiting={waiting} settings={settings} noting={noting} setNoting={setNoting} picks={picks} onFolder={onFolder} onClose={onClose} run={run} />
    </>
  )
}

function Footer({ ticket: t, waiting, settings, noting, setNoting, picks, onFolder, onClose, run }: Pick<Props, 'ticket' | 'settings' | 'onFolder' | 'onClose' | 'run'> & { waiting: string | undefined; noting: boolean; setNoting(v: boolean): void; picks: BoardAgents }) {
  const p = t.pipeline
  const wide = 'h-9 flex-1'
  const resume = () => void run(() => api.boards.resume(t.id))
  let body: ReactNode = null
  const back = (label: string) => !!p?.ship && <Button className={wide} onClick={() => setNoting(true)}>{label}</Button>
  if (noting)
    body = (
      <NoteForm
        label="What should change?"
        start={waiting === 'problems' ? fixMessage(openFindings(t)) : ''}
        action="Send back"
        onCancel={() => setNoting(false)}
        onSend={async (note) => {
          if (await run(() => api.boards.sendBack(t.id, note), 'Sent back')) setNoting(false)
        }}
      />
    )
  else if (!p)
    body = settings.repo ? (
      <Button variant="primary" className={wide} onClick={() => void run(() => api.boards.handToAgents(t.id, picks))}>Start</Button>
    ) : (
      <Button variant="primary" className={wide} onClick={() => void onFolder()}>Choose a folder to start</Button>
    )
  else if (p.status === 'running' || p.status === 'queued') body = p.stage === 'pr' && !p.fixing && !p.responding ? null : <Button className={wide} onClick={() => void run(() => api.boards.pause(t.id))}>Pause</Button>
  else if (p.status === 'paused' || p.status === 'error') body = <Button variant="primary" className={wide} onClick={resume}>{p.status === 'error' ? 'Try again' : 'Resume'}</Button>
  else if (waiting === 'folder')
    body = <Button variant="primary" className={wide} onClick={async () => { if (await onFolder()) resume() }}>Choose a folder</Button>
  else if (waiting === 'spec')
    body = <>{back('Ask for changes')}<Button variant="primary" className={wide} onClick={resume}>Approve and build</Button></>
  else if (waiting === 'problems')
    body = (
      <>
        <Button
          className={wide}
          onClick={async () => {
            if (await confirmAction('Some review items are still open. Finish this ticket anyway?', { title: 'Finish anyway?', confirmLabel: 'Finish anyway', danger: true })) resume()
          }}
        >
          Finish anyway
        </Button>
        <Button variant="primary" className={wide} onClick={() => setNoting(true)}>Send back</Button>
      </>
    )
  else if (p.stage === 'pr' && p.pr) {
    const failed = p.pr.checks === 'fail'
    const url = p.pr.url
    body = (
      <>
        {failed ? <Button className={wide} onClick={() => void run(() => api.boards.fixChecks(t.id), 'Fixing the checks')}>Fix the checks</Button> : back('Send back')}
        <Button variant="primary" className={wide} icon={<ArrowSquareOut size={14} />} onClick={() => void api.app.openExternal(url)}>Open the pull request</Button>
      </>
    )
  } else if (p.stage === 'pr')
    body = (
      <>
        {back('Send back')}
        <Button variant="primary" className={wide} title={`Puts the changes in ${settings.repo ?? 'your code folder'}, uncommitted`} onClick={async () => { if (await run(() => api.boards.applyChanges(t.id), 'The changes are in your folder')) onClose() }}>Approve</Button>
      </>
    )
  else if (waiting !== 'answers') body = <Button variant="primary" className={wide} onClick={resume}>Resume</Button>
  return body && <div className="flex shrink-0 gap-2 border-t border-line px-5 py-3.5">{body}</div>
}

function menuEntries({ t, kind, settings, chatProjectId, busy, run, onClose }: { t: BoardTicket; kind: TrackerKind; settings: BoardProjectSettings; chatProjectId: string | null; busy: boolean; run: Run; onClose(): void }): MenuEntry[] {
  const p = t.pipeline
  const tracker = TRACKER_NAMES[kind]
  const local = kind === 'cloth'
  const dir = inCopy(p?.local?.mode) ? p?.local?.dir : undefined
  const ready = p?.stage === 'pr' && !!p.local
  const close = async (fn: () => Promise<BoardOverview>, done: string) => {
    if (await run(fn, done)) onClose()
  }
  const chat = async () => {
    const made = await attempt(() => api.chat.create({ title: `${t.key}: ${t.title}`, ...(chatProjectId ? { projectId: chatProjectId } : { workspace: settings.repo }) }))
    if (!made) return
    leaveDraft(made.id, ticketPrompt(t, tracker))
    remember('cloth.chat', made.id)
    useApp.getState().setPage('chat')
  }
  const item = (label: string, icon: ReactNode, go: () => void): MenuEntry => ({ kind: 'item', label, icon, run: go })
  const ends: MenuEntry[] = [
    ...(ready ? [dir ? ({ kind: 'confirm', label: 'Mark done without approving…', icon: <CheckCircle size={14} />, question: 'The changes in its copy of the code are deleted.', confirmLabel: 'Mark done', run: () => void close(() => api.boards.finish(t.id), `${t.key} is done`) } as MenuEntry) : item('Mark done', <CheckCircle size={14} />, () => void close(() => api.boards.finish(t.id), `${t.key} is done`))] : []),
    ...(p && !busy && !ready ? [{ kind: 'confirm', label: 'Take the agent off…', icon: <Robot size={14} />, question: 'The agent stops working on this ticket and its progress pauses.', confirmLabel: 'Take agent off', run: () => void run(() => api.boards.stopAgents(t.id), 'The agent is off this ticket') } as MenuEntry] : []),
    ...(local && !busy ? [{ kind: 'confirm', label: 'Close ticket…', icon: <Check size={14} />, question: `${t.key} moves to Done.`, confirmLabel: 'Close ticket', run: () => void close(() => api.boards.closeTicket(t.id), `Closed ${t.key}`) } as MenuEntry] : []),
    ...(local && !busy ? [{ kind: 'confirm', label: 'Delete ticket…', icon: <Trash size={14} />, question: `${t.key}, its spec${dir ? ' and the changes in its copy' : ''} are deleted.`, confirmLabel: 'Delete', run: () => void close(() => api.boards.deleteTicket(t.id), `Deleted ${t.key}`) } as MenuEntry] : [])
  ]
  return [
    item('Open in a chat', <ArrowUpRight size={14} />, () => void chat()),
    ...(t.url ? [item(`Open in ${tracker}`, <ArrowSquareOut size={14} />, () => void api.app.openExternal(t.url))] : []),
    ...(dir ? [item('Open its copy of the code', <FolderOpen size={14} />, () => void attempt(() => api.app.openPath(dir)))] : []),
    ...(p?.pr && !p.pr.merging && !busy && settings.git === 'pr' ? [item('Answer the PR comments', <ChatCircleDots size={14} />, () => void run(() => api.boards.answerFeedback(t.id), 'Reading the comments'))] : []),
    ...(ends.length ? [{ kind: 'sep' } as MenuEntry, ...ends] : [])
  ]
}

function TicketTab({ ticket: t, agents, picks, onPicks, busy, run }: { ticket: BoardTicket; agents: Agent[]; picks: BoardAgents; onPicks(v: BoardAgents): void; busy: boolean; run: Run }) {
  const p = t.pipeline
  const round = p?.ship?.waiting === 'answers' && p.status === 'needsYou' ? p.ship.questions : undefined
  return (
    <>
      {round && <Questions round={round} onSend={async (answers) => void (await run(() => api.boards.answer(t.id, answers)))} />}
      {!round && p?.note && <p className={clsx('rounded-[10px] border px-3 py-2.5 text-ui', p.status === 'error' ? 'border-danger-line bg-danger-soft text-danger-hi' : 'border-line bg-card text-muted')}>{p.note}</p>}
      <Goal ticket={t} editable={!busy} run={run} />
      {!!p?.ship?.said.length && (
        <Section label="What you said">
          <ul className="grid gap-1.5 text-ui text-muted">{p.ship.said.map((s, i) => <li key={i} className="border-l-2 border-line-strong pl-3 whitespace-pre-wrap">{s}</li>)}</ul>
        </Section>
      )}
      <Fold label="Details"><TicketDetailsBox ticket={t} editable={!busy} /></Fold>
      {!p && <Fold label="Agents"><AgentPicks value={picks} onChange={onPicks} agents={agents} /></Fold>}
      {!!t.comments?.length && (
        <Fold label="Activity">
          <ul className="grid gap-3">
            {t.comments.map((c, i) => (
              <li key={i}>
                <div className="text-micro text-dim">{new Date(c.at).toLocaleString()}</div>
                <div className="text-ui whitespace-pre-wrap text-muted">{c.text}</div>
              </li>
            ))}
          </ul>
        </Fold>
      )}
    </>
  )
}

function Goal({ ticket: t, editable, run }: { ticket: BoardTicket; editable: boolean; run: Run }) {
  const goal = t.pipeline?.goal || goalOf(t.description)
  const [draft, setDraft] = useState<string | null>(null)
  useWindowKey(
    (e) => {
      if (e.key !== 'Escape' || draft === null || e.defaultPrevented || document.querySelector('[role="alertdialog"]')) return
      e.preventDefault()
      e.stopPropagation()
      setDraft(null)
    },
    [draft],
    true
  )
  const save = async () => {
    if (draft !== null && (await run(() => api.boards.setGoal(t.id, draft)))) setDraft(null)
  }
  return (
    <Section label="Goal" aside={editable && draft === null && <IconButton aria-label="Edit the goal" title="Edit the goal" onClick={() => setDraft(goal)}><PencilSimple size={14} /></IconButton>}>
      {draft === null ? (
        <p className="text-ui leading-relaxed whitespace-pre-wrap text-muted">{goal || 'No goal yet'}</p>
      ) : (
        <div className="grid grid-cols-1 gap-2">
          <Textarea aria-label="Goal" rows={4} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
            <Button size="sm" variant="primary" disabled={!draft.trim()} onClick={() => void save()}>Save goal</Button>
          </div>
        </div>
      )}
    </Section>
  )
}

function Changes({ ticket: t }: { ticket: BoardTicket }) {
  const { data, error } = useAsync(() => api.boards.changes(t.id), [t.id, t.pipeline?.stage, t.pipeline?.files])
  if (error) return <p role="alert" className="text-ui text-danger-hi">{error}</p>
  if (!data) return <Spinner />
  return data.length ? <ChangeList changes={data} /> : <p className="text-ui text-dim">{t.pipeline?.pr ? 'Open the pull request to see the changes.' : 'No changed files.'}</p>
}

const CHECKS = { fail: 'Checks failed', pending: 'Checks are running', pass: 'Checks pass', none: 'No checks set up' }

function ReviewTab({ ticket: t, gates }: { ticket: BoardTicket; gates: StageGate[] }) {
  const pr = t.pipeline?.pr
  const c = pr?.confidence
  return (
    <>
      {!pr && t.linkedPr && <LinkedPrBox ticket={t} />}
      {pr && (
        <Section label={`Pull request #${pr.number}`}>
          <p className={clsx('text-ui', pr.checks === 'fail' ? 'text-danger-hi' : 'text-muted')}>
            {CHECKS[pr.checks]}
            {pr.checks === 'fail' && pr.failing?.length ? `: ${pr.failing.join(', ')}` : ''}
          </p>
          {c?.signals && <MergeLedger score={c.score} verdict={c.verdict} summary={c.summary} signals={c.signals} />}
        </Section>
      )}
      {[...gates].reverse().map((g) => <Gate key={g.stage} gate={g} />)}
    </>
  )
}

function Gate({ gate }: { gate: StageGate }) {
  const { bullets, assumed, unverified } = splitSummary(gate.summary)
  const findings = [...(gate.findings ?? [])].sort((a, b) => Number(openFix(b)) - Number(openFix(a)))
  const notes = ([['Assumed', assumed], ['Not checked', unverified]] as const).filter(([, v]) => v && !isNothing(v))
  return (
    <Section label={gate.stage === 'build' ? 'Build' : 'Review'}>
      {findings.length > 0 && (
        <ul className="divide-y divide-line rounded-[10px] border border-line bg-card">
          {findings.map((f, i) => (
            <li key={i} className="grid gap-1 px-3 py-2.5 text-ui">
              <span className="flex items-start gap-2">
                <span className={clsx('min-w-0 flex-1', f.status === 'fixed' && 'text-muted')}>{f.title}</span>
                <Badge tone={f.status === 'fixed' ? 'ok' : f.fix ? 'danger' : 'dim'}>{f.status === 'fixed' ? 'Fixed' : f.fix ? 'Must fix' : 'Optional'}</Badge>
              </span>
              <span className="text-caption text-dim">{AXIS_NAME[f.axis] ?? f.axis}{f.where ? <span className="font-mono">, {f.where}</span> : null}</span>
              {f.proof && <pre className="overflow-x-auto font-mono text-caption whitespace-pre-wrap text-dim">$ {f.proof.command}{'\n'}{f.proof.observed}</pre>}
            </li>
          ))}
        </ul>
      )}
      {!!gate.problems?.length && <pre className="rounded-[10px] border border-danger-line bg-danger-soft px-3 py-2.5 font-mono text-caption whitespace-pre-wrap">{gate.problems.join('\n\n')}</pre>}
      <ul className="grid gap-1.5 text-ui text-muted">
        {bullets.map((b, i) => <li key={i} className="flex gap-2.5"><Check size={13} aria-hidden className="mt-1 shrink-0 text-ok" /><span className="min-w-0">{b}</span></li>)}
      </ul>
      {notes.map(([label, v]) => <p key={label} className="text-ui text-muted"><span className="font-medium text-warn">{label}:</span> {v}</p>)}
    </Section>
  )
}
