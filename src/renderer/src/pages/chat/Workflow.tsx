import { attempt } from '@/lib/store'
import { warned } from '@shared/failures'
import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { motion } from 'motion/react'
import { Check, CheckCircle, FileText, ListChecks, ListBullets } from '@phosphor-icons/react'
import type { QuestionRound, SpecWorkflow, StageGate, UiMessage, WorkflowStage } from '@shared/types'
import { FINDING_AXES, FLOW_STAGES, flowIndex, openFix } from '@shared/types'
import { Markdown } from '@/components/Markdown'
import { api } from '@/lib/api'
import { parseTicket, ticketStatus, type Ticket, type TicketStatus } from '@/lib/tickets'
import { AXIS_NAME, fixMessage, isNothing, problemsMessage, splitSummary } from '@/lib/stageGate'
import { Modal } from '@/components/ui'
import { specOutline } from '@/lib/specDoc'
import { BuildSteps } from './BuildSteps'

export const STAGE_LABEL: Record<WorkflowStage, string> = { grill: 'Spec', spec: 'Spec', tickets: 'Spec', build: 'Build', review: 'Review', done: 'Done' }
export const STAGE_YOU: Record<WorkflowStage, string> = { grill: 'Answer the questions, approve the spec', spec: 'Approve the spec', tickets: 'Approve the spec', build: '', review: 'Accept the review', done: '' }
const BTN = 'h-8 rounded-[9px] px-3 text-ui transition-colors disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi'
const PRIMARY = clsx(BTN, 'bg-crimson font-semibold text-white hover:bg-crimson-hi disabled:bg-elev-2 disabled:text-dim disabled:opacity-100')
const SECONDARY = clsx(BTN, 'border border-line-strong text-fg hover:bg-elev-2')
const GHOST = clsx(BTN, 'text-muted hover:bg-elev-2 hover:text-fg')
const CARD = 'mb-2 rounded-[14px] border border-crimson-line bg-[linear-gradient(var(--color-crimson-soft),transparent_60%)] px-4 py-3.5'

export function RoundCard({ round, actionable, onAnswer }: { round: QuestionRound; actionable: boolean; onAnswer(text: string): Promise<void> }) {
  const [picked, setPicked] = useState<Record<number, 'yes' | 'other' | undefined>>({})
  const [other, setOther] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const send = async (all = false) => {
    const lines = round.questions.map((q, i) => {
      const p = all ? 'yes' : picked[i]
      if (p === 'other' && other[i]?.trim()) return `Q${i + 1} (${q.title}): ${other[i].trim()}`
      if (p === 'yes') return `Q${i + 1} (${q.title}): yes, ${q.recommendation}`
      return null
    })
    if (!all && lines.some((l) => !l)) {
      setError('Answer every question, or accept all the recommendations.')
      return
    }
    setBusy(true)
    try {
      await onAnswer(lines.join('\n'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={CARD}>
      <h4 className="mb-0.5 flex items-center gap-2 text-body font-semibold">
        <ListBullets size={15} weight="bold" className="shrink-0 text-muted" aria-hidden="true" />
        Questions · round {round.round}
      </h4>
      <p className="mb-1 text-ui text-dim">Each has my recommendation; “Yes” accepts it.</p>
      {round.questions.map((q, i) => (
        <div key={i} className={clsx('grid grid-cols-[24px_minmax(0,1fr)] gap-2 py-3', i > 0 && 'border-t border-line')}>
          <span className="pt-px text-caption font-semibold text-dim">Q{i + 1}</span>
          <div className="min-w-0">
            <div className="text-body font-semibold">{q.title}</div>
            {q.context && <p className="mb-2 mt-0.5 text-ui text-muted">{q.context}</p>}
            <div className="mt-1 flex gap-2 rounded-[9px] border border-line bg-panel px-2.5 py-1.5 text-ui">
              <span className="shrink-0 text-dim">Recommended</span>
              <span className="selectable min-w-0">{q.recommendation}</span>
            </div>
            {actionable && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <button type="button" aria-pressed={picked[i] === 'yes'} onClick={() => (setPicked({ ...picked, [i]: picked[i] === 'yes' ? undefined : 'yes' }), setError(null))} className={clsx(BTN, 'border', picked[i] === 'yes' ? 'border-ok bg-ok/10 text-fg' : 'border-line-strong text-muted hover:bg-elev-2 hover:text-fg')}>
                  Yes
                </button>
                <button type="button" aria-pressed={picked[i] === 'other'} onClick={() => (setPicked({ ...picked, [i]: 'other' }), setError(null))} className={clsx(BTN, 'border', picked[i] === 'other' ? 'border-warn bg-warn/10 text-fg' : 'border-line-strong text-muted hover:bg-elev-2 hover:text-fg')}>
                  Something else…
                </button>
                {picked[i] === 'other' && (
                  <input
                    autoFocus
                    aria-label={`Your answer to question ${i + 1}`}
                    placeholder="Your answer…"
                    value={other[i] ?? ''}
                    onChange={(e) => setOther({ ...other, [i]: e.target.value })}
                    className="h-8 min-w-[200px] flex-1 rounded-[9px] border border-line-strong bg-bg px-2.5 text-ui outline-none focus:border-crimson-line"
                  />
                )}
              </div>
            )}
          </div>
        </div>
      ))}
      {actionable && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <span className="mr-auto text-caption text-dim">{error ? <span className="text-danger-hi" role="alert">{error}</span> : round.recorded}</span>
          <button type="button" disabled={busy} onClick={() => void send(true)} className={SECONDARY}>
            Accept all
          </button>
          <button type="button" disabled={busy} onClick={() => void send()} className={PRIMARY}>
            Send answers
          </button>
        </div>
      )}
      {!actionable && round.recorded && <p className="border-t border-line pt-2 text-caption text-dim">{round.recorded}</p>}
    </div>
  )
}

interface GateProps {
  gate: StageGate
  actionable: boolean
  onApprove(): Promise<void>
  onRevise(): void
  onFix?(text: string): Promise<void>
  docs?: { sessionId: string; slug: string | null; version: number }
}

export function StageGateCard(props: GateProps) {
  return props.gate.stage === 'build' || props.gate.stage === 'review' ? <ResultCard {...props} /> : <SpecCard {...props} />
}

function SpecCard({ gate, actionable, onApprove, onRevise, docs }: GateProps) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<'spec' | 'screens' | null>(null)
  const { spec, mockup } = useSpecDocs(docs?.sessionId ?? null, docs?.slug ?? null, docs?.version ?? 0)
  const { bullets, assumed, unverified } = splitSummary(gate.summary)
  const outline = spec ? specOutline(spec.text) : null
  const title = outline?.title ?? 'The spec'
  const approve = async () => {
    setBusy(true)
    try {
      await onApprove()
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label={`Spec: ${title}`} className="mb-2 rounded-xl border border-line-strong bg-card px-4 py-3.5">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <FileText size={17} className="shrink-0 text-crimson-hi" aria-hidden="true" />
        <h4 className="min-w-0 flex-1 break-words text-body font-semibold">{title}</h4>
        {mockup && docs && (
          <button type="button" onClick={() => setOpen('screens')} className={GHOST}>
            See the screens
          </button>
        )}
        {spec && (
          <button type="button" onClick={() => setOpen('spec')} className={clsx(BTN, 'font-medium text-crimson-hi hover:bg-elev-2')}>
            Open it all
          </button>
        )}
      </div>
      {bullets.length > 0 && (
        <ul className="mb-2 space-y-1.5 text-ui leading-relaxed">
          {bullets.map((b, i) => (
            <li key={i} className="flex gap-2.5">
              <Check size={13} className="mt-1 shrink-0 text-ok" aria-hidden="true" />
              <span className="selectable min-w-0">{b}</span>
            </li>
          ))}
        </ul>
      )}
      {!!outline?.leftOut.length && <p className="selectable mb-3 text-ui text-muted">Left out for now: {outline.leftOut.join('; ')}</p>}
      <GateNotes gate={gate} assumed={assumed} unverified={unverified} />
      {!spec && gate.files?.length ? <p className="mb-3 break-words font-mono text-caption text-dim">{gate.files.join(' · ')}</p> : null}
      {actionable && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={busy} onClick={() => void approve()} className={PRIMARY}>
            Approve and build
          </button>
          <button type="button" disabled={busy} onClick={onRevise} className={SECONDARY}>
            Ask for changes
          </button>
        </div>
      )}
      <Modal open={open === 'spec' && !!spec} onClose={() => setOpen(null)} width={760} title={title}>
        {spec && (
          <div className="text-ui">
            <p className="mb-2 font-mono text-caption text-dim">{spec.path}</p>
            <Markdown text={spec.text} />
          </div>
        )}
      </Modal>
      <Modal open={open === 'screens' && !!mockup} onClose={() => setOpen(null)} width={960} title="The screens">
        {mockup && docs && <MockupPreview sessionId={docs.sessionId} doc={mockup} />}
      </Modal>
    </section>
  )
}

function GateNotes({ gate, assumed, unverified }: { gate: StageGate; assumed: string | null; unverified: string | null }) {
  const problems = gate.problems ?? []
  return (
    <>
      {problems.length > 0 && (
        <div className="mb-3 rounded-[10px] border border-danger-line bg-danger-soft px-2.5 py-2 text-ui">
          <h5 className="mb-1 font-semibold text-danger-hi">Problems left</h5>
          <p className="mb-1.5 text-muted">The agent couldn’t clear these after two tries. Ask it to fix them, or finish anyway and they go in the decision log.</p>
          {problems.map((p, i) => (
            <pre key={i} className="selectable mt-1 whitespace-pre-wrap break-words font-mono text-caption text-fg">
              {p}
            </pre>
          ))}
        </div>
      )}
      {gate.ignores?.length ? (
        <p className="mb-3 text-caption text-muted">
          New ignore comments: <span className="font-mono text-dim">{gate.ignores.join(' · ')}</span>
        </p>
      ) : null}
      {gate.attention?.length ? (
        <div className="mb-3 rounded-[10px] border border-line bg-panel px-2.5 py-2 text-ui">
          <h5 className="mb-1 font-semibold text-muted">Second opinion</h5>
          <ul className="list-disc space-y-0.5 pl-[18px] text-fg marker:text-dim">
            {gate.attention.map((a, i) => (
              <li key={i} className="selectable">
                {a}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {(assumed !== null || unverified !== null) && (
        <dl className="mb-3 rounded-[10px] border border-line bg-panel text-ui">
          {assumed !== null && (
            <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-2.5 px-2.5 py-1.5">
              <dt className="text-dim">Assumed</dt>
              <dd className={clsx('selectable', isNothing(assumed) ? 'text-dim' : 'text-fg')}>{assumed}</dd>
            </div>
          )}
          {unverified !== null && (
            <div className={clsx('grid grid-cols-[88px_minmax(0,1fr)] gap-2.5 px-2.5 py-1.5', assumed !== null && 'border-t border-line')}>
              <dt className={isNothing(unverified) ? 'text-dim' : 'text-warn'}>Unverified</dt>
              <dd className={clsx('selectable', isNothing(unverified) ? 'text-dim' : 'text-fg')}>{unverified}</dd>
            </div>
          )}
        </dl>
      )}
    </>
  )
}

function ResultCard({ gate, actionable, onApprove, onRevise, onFix }: GateProps) {
  const [busy, setBusy] = useState(false)
  const { bullets, assumed, unverified } = splitSummary(gate.summary)
  const findings = gate.stage === 'review' ? (gate.findings ?? []) : []
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => new Set(findings.flatMap((f, i) => (openFix(f) ? [i] : []))))
  const axes = FINDING_AXES.filter((a) => findings.some((f) => f.axis === a))
  const fixed = findings.filter((f) => f.status === 'fixed').length
  const problems = gate.problems ?? []
  const go = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={CARD}>
      <h4 className="mb-2 flex items-center gap-2 text-body font-semibold">
        <ListChecks size={15} weight="fill" className="shrink-0 text-muted" aria-hidden="true" />
        {gate.stage === 'build' ? 'Build done' : actionable ? 'Accept the review' : 'Review done'}
      </h4>
      {bullets.length > 0 && (
        <ul className="mb-3 list-disc space-y-0.5 pl-[18px] text-ui leading-relaxed text-muted marker:text-dim">
          {bullets.map((s, i) => (
            <li key={i} className="selectable">
              {s}
            </li>
          ))}
        </ul>
      )}
      {gate.stage === 'review' && (gate.rounds || fixed > 0) ? (
        <p className="mb-2 text-ui text-muted">
          Fixed {fixed} of {findings.filter((f) => f.fix).length} must-fix finding{findings.filter((f) => f.fix).length === 1 ? '' : 's'} itself
          {gate.rounds ? ` in ${gate.rounds} round${gate.rounds === 1 ? '' : 's'}` : ''}.
        </p>
      ) : null}
      {findings.length > 0 && (
        <div className={clsx('mb-3 grid gap-2.5 mobile:grid-cols-1', axes.length > 1 && 'grid-cols-2')}>
          {axes.map((axis) => (
            <div key={axis} className="min-w-0 rounded-[10px] border border-line bg-panel">
              <h5 className="border-b border-line px-2.5 py-1.5 text-caption font-semibold text-muted">{AXIS_NAME[axis]}</h5>
              {findings.map((f, i) =>
                f.axis !== axis ? null : (
                  <label key={i} className={clsx('flex gap-2 px-2.5 py-2 text-ui [&+&]:border-t [&+&]:border-line', actionable && f.status !== 'fixed' && 'cursor-pointer')}>
                    <input
                      type="checkbox"
                      disabled={!actionable || f.status === 'fixed'}
                      checked={picked.has(i)}
                      onChange={() => setPicked((p) => (p.has(i) ? new Set([...p].filter((x) => x !== i)) : new Set([...p, i])))}
                      className="mt-0.5 size-[14px] shrink-0 accent-crimson"
                      aria-label={`Fix: ${f.title}`}
                    />
                    <span className="selectable min-w-0">
                      <span
                        className={clsx(
                          'mr-1.5 inline-block rounded-[4px] border px-1 text-micro font-semibold',
                          f.status === 'fixed' ? 'border-ok/40 text-ok' : f.fix ? 'border-danger-line bg-danger-soft text-danger-hi' : 'border-line-strong text-dim'
                        )}
                      >
                        {f.status === 'fixed' ? 'Fixed' : f.fix ? 'Fix before ship' : 'Optional'}
                      </span>
                      <span className={clsx(f.status === 'fixed' && 'text-muted')}>{f.title}</span>
                      {f.where && <span className="mt-0.5 block font-mono text-caption text-dim">{f.where}</span>}
                      {f.proof && (
                        <span className="mt-1 block rounded-[6px] border border-line bg-bg px-2 py-1 font-mono text-caption leading-relaxed">
                          <span className="block break-all text-fg">$ {f.proof.command}</span>
                          <span className="block break-words text-dim">{f.proof.observed}</span>
                          {f.proof.expected && <span className="block break-words text-muted">Expected: {f.proof.expected}</span>}
                        </span>
                      )}
                    </span>
                  </label>
                )
              )}
            </div>
          ))}
        </div>
      )}
      <GateNotes gate={gate} assumed={assumed} unverified={unverified} />
      {gate.files?.length ? (
        <p className="mb-3 truncate font-mono text-caption text-dim" title={gate.files.join('\n')}>
          {gate.files.join(' · ')}
        </p>
      ) : null}
      {actionable && (
        <div className="flex flex-wrap items-center gap-2">
          {findings.length > 0 && onFix && (
            <>
              <span className="mr-auto text-caption text-dim">
                {picked.size} of {findings.length} ticked
              </span>
              <button type="button" disabled={busy || picked.size === 0} onClick={() => void go(() => onFix(fixMessage(findings.filter((_, i) => picked.has(i)))))} className={PRIMARY}>
                Fix {picked.size} finding{picked.size === 1 ? '' : 's'}
              </button>
            </>
          )}
          {problems.length > 0 && onFix && (
            <button type="button" disabled={busy} onClick={() => void go(() => onFix(problemsMessage(problems)))} className={PRIMARY}>
              Fix the problems
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => void go(onApprove)} className={(findings.length > 0 || problems.length > 0) && onFix ? SECONDARY : PRIMARY}>
            {problems.length > 0 ? 'Finish anyway' : gate.stage === 'build' ? 'Approve and review' : 'Accept and finish'}
          </button>
          <button type="button" disabled={busy} onClick={onRevise} className={findings.length > 0 && onFix ? GHOST : SECONDARY}>
            Ask for changes
          </button>
        </div>
      )}
    </div>
  )
}

const NONE: ReadonlySet<string> = new Set()

export function MockupPreview({ sessionId, doc, compact, fill }: { sessionId: string; doc: DocFile; compact?: boolean; fill?: boolean }) {
  return (
    <div className={clsx('flex flex-col overflow-hidden rounded-[12px] border border-line bg-panel', fill ? 'h-full min-h-[320px]' : 'mb-3')}>
      <div className="flex items-center gap-2 border-b border-line py-1 pl-3 pr-1">
        <span className="min-w-0 flex-1 truncate font-mono text-caption text-dim">{doc.path}</span>
        <button
          type="button"
          onClick={() => void attempt(() => api.panel.open(sessionId, doc.path))}
          className="h-7 shrink-0 rounded-[8px] px-2.5 text-caption text-muted hover:bg-elev-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi"
        >
          Open in browser
        </button>
      </div>
      <iframe title="Proposed UI" sandbox="" srcDoc={doc.text} className={clsx('w-full bg-white', fill ? 'min-h-0 flex-1' : compact ? 'h-[280px]' : 'h-[460px]')} />
    </div>
  )
}

const COLUMNS: { id: TicketStatus; label: string }[] = [
  { id: 'todo', label: 'To do' },
  { id: 'doing', label: 'In progress' },
  { id: 'done', label: 'Done' }
]

export function TicketBoard({ tickets, active, finished = NONE, compact }: { tickets: Ticket[]; active: ReadonlySet<string>; finished?: ReadonlySet<string>; compact?: boolean }) {
  const [open, setOpen] = useState<Ticket | null>(null)
  const byCol = (c: TicketStatus) => tickets.filter((t) => ticketStatus(t, active, finished) === c).sort((a, b) => a.n.localeCompare(b.n))
  return (
    <>
      <div className={clsx('grid gap-2', compact ? 'grid-cols-3 mobile:grid-cols-1' : 'grid-cols-1')}>
        {COLUMNS.map((c) => {
          const list = byCol(c.id)
          return (
            <section key={c.id} aria-label={c.label} className="min-w-0 rounded-[12px] border border-line bg-bg/60 p-1.5">
              <h5 className="flex items-center gap-1.5 px-1.5 pb-1.5 pt-0.5 text-caption font-semibold text-muted">
                <span aria-hidden="true" className={clsx('h-2 w-2 rounded-full', c.id === 'done' ? 'bg-ok' : c.id === 'doing' ? 'bg-warn' : 'border border-line-strong')} />
                {c.label}
                <span className="font-normal tabular-nums text-dim">{list.length}</span>
              </h5>
              <div className="grid gap-1.5">
                {list.map((t) => (
                  <button
                    key={t.path}
                    type="button"
                    onClick={() => setOpen(t)}
                    className="grid gap-1 rounded-[10px] border border-line bg-panel px-2.5 py-2 text-left transition-colors hover:border-line-strong hover:bg-elev focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi"
                  >
                    <span className="flex items-baseline gap-2">
                      <span className="shrink-0 font-mono text-caption text-dim">#{t.n}</span>
                      <span className="min-w-0 text-ui font-medium leading-snug">{t.title}</span>
                    </span>
                    <span className="flex items-center gap-2 text-caption text-dim">
                      <span>{t.blockedBy.length ? `after ${t.blockedBy.map((b) => `#${b}`).join(', ')}` : 'can start now'}</span>
                      {t.total > 0 && (
                        <span className="ml-auto tabular-nums" title={`${t.done} of ${t.total} acceptance criteria met`}>
                          {t.done}/{t.total}
                        </span>
                      )}
                    </span>
                  </button>
                ))}
                {!list.length && <p className="px-1.5 pb-1 text-caption text-dim">None</p>}
              </div>
            </section>
          )
        })}
      </div>
      <Modal
        open={!!open}
        onClose={() => setOpen(null)}
        width={620}
        title={
          open ? (
            <span>
              <span className="mr-2 font-mono text-caption text-dim">#{open.n}</span>
              {open.title}
            </span>
          ) : (
            ''
          )
        }
      >
        {open && (
          <div className="text-ui">
            <p className="mb-2 font-mono text-caption text-dim">{open.path}</p>
            <Markdown text={open.text} />
          </div>
        )}
      </Modal>
    </>
  )
}

const NO_IDEA = new Set(['', 'Started Spec → Ship', 'Started a Build'])

export function StageDivider({ message, fresh, steps }: { message: UiMessage; fresh: boolean; steps?: { flow: SpecWorkflow; running: boolean; specReady: boolean } }) {
  const stage = message.workflowStage!
  const text = message.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('').trim()
  const isIdea = stage === 'grill' && !NO_IDEA.has(text)
  return (
    <motion.div initial={fresh ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0 }} className="mb-7">
      {stage === 'grill' && steps ? (
        <BuildSteps {...steps} />
      ) : (
        <div className={clsx('flex items-center gap-3 text-caption text-dim', isIdea && 'mb-6')} role="separator" aria-label={`Build: ${STAGE_LABEL[stage]}`}>
          <span className="h-px flex-1 bg-gradient-to-r from-transparent to-line-strong" />
          <span className="flex items-center gap-1.5">
            {stage !== 'grill' && <CheckCircle size={13} weight="fill" className="text-ok" aria-hidden="true" />}
            {stage !== 'grill' && <span>{text} ·</span>}
            <b className="font-semibold text-mode">{STAGE_LABEL[stage]}</b>
            {stage !== 'done' && <span className="tabular-nums">· step {flowIndex(stage) + 1} of {FLOW_STAGES.length}</span>}
          </span>
          <span className="h-px flex-1 bg-gradient-to-l from-transparent to-line-strong" />
        </div>
      )}
      {isIdea && <div className="selectable ml-auto w-fit max-w-[80%] whitespace-pre-wrap rounded-2xl border border-line bg-elev px-3.5 py-2.5">{text}</div>}
    </motion.div>
  )
}

type DocFile = { path: string; text: string }

export function useSpecDocs(sessionId: string | null, slug: string | null, version: number) {
  const [docs, setDocs] = useState<{ glossary: DocFile | null; adrs: DocFile[]; mockup: DocFile | null; spec: DocFile | null; built: DocFile | null; tickets: Ticket[] }>({ glossary: null, adrs: [], mockup: null, spec: null, built: null, tickets: [] })
  useEffect(() => {
    if (!sessionId) return
    let cancelled = false
    const list = (dir: string) => api.panel.list(sessionId, dir).catch(warned('listing files', []))
    const read = async (path: string): Promise<DocFile> => ({ path, text: (await api.panel.read(sessionId, path).catch(warned('reading a file', null)))?.text ?? '' })
    void (async () => {
      const root = await list('')
      const glossaryPath = root.find((e) => e.name === 'GLOSSARY.md')?.path
      const adrPaths = (await list('docs/adr')).filter((e) => !e.dir && e.name.endsWith('.md')).map((e) => e.path)
      const feature = slug ? await list(`docs/specs/${slug}`) : []
      const specPath = feature.find((e) => e.name === 'spec.md')?.path
      const mockupPath = feature.find((e) => e.name === 'mockup.html')?.path
      const builtPath = feature.find((e) => e.name === 'as-built.md')?.path
      const ticketPaths = slug ? (await list(`docs/specs/${slug}/tickets`)).filter((e) => !e.dir && e.name.endsWith('.md')).map((e) => e.path) : []
      const [glossary, adrs, mockup, spec, built, tickets] = await Promise.all([
        glossaryPath ? read(glossaryPath) : null,
        Promise.all(adrPaths.map(read)),
        mockupPath ? read(mockupPath) : null,
        specPath ? read(specPath) : null,
        builtPath ? read(builtPath) : null,
        Promise.all(ticketPaths.map(async (p) => {
          const d = await read(p)
          return parseTicket(d.path, d.text)
        }))
      ])
      if (!cancelled) setDocs({ glossary, adrs, mockup, spec, built, tickets })
    })()
    return () => {
      cancelled = true
    }
  }, [sessionId, slug, version])
  return docs
}

function useSpecFolders(sessionId: string | null, version: number): string[] {
  const [folders, setFolders] = useState<string[]>([])
  useEffect(() => {
    if (!sessionId) return
    let cancelled = false
    void api.panel
      .list(sessionId, 'docs/specs')
      .catch(warned('listing spec folders', []))
      .then((entries) => {
        if (!cancelled) setFolders(entries.filter((e) => e.dir).map((e) => e.name))
      })
    return () => {
      cancelled = true
    }
  }, [sessionId, version])
  return folders
}

type DocTab = 'glossary' | 'decisions' | 'mockup' | 'spec' | 'built' | 'tickets'

export function SpecPanel({ sessionId, workflow, version, active, finished }: { sessionId: string; workflow: SpecWorkflow | null | undefined; version: number; active?: ReadonlySet<string>; finished?: ReadonlySet<string> }) {
  const folders = useSpecFolders(workflow ? sessionId : null, version)
  const [picked, setPicked] = useState<string | null>(null)
  const current = workflow?.slug ?? null
  const slug = picked && folders.includes(picked) ? picked : current
  const live = slug === current
  const docs = useSpecDocs(workflow ? sessionId : null, slug, version)
  const [tab, setTab] = useState<DocTab>('glossary')
  const tabs: { id: DocTab; label: string; count: number }[] = [
    { id: 'glossary', label: 'Glossary', count: docs.glossary?.text.trim() ? Math.max(1, docs.glossary.text.match(/^\s*(?:[-*]\s+)?\*\*[^*]+\*\*/gm)?.length ?? 0) : 0 },
    { id: 'decisions', label: 'Decisions', count: docs.adrs.length },
    ...(docs.mockup ? [{ id: 'mockup' as const, label: 'Mockup', count: 1 }] : []),
    { id: 'spec', label: 'Spec', count: docs.spec ? 1 : 0 },
    ...(docs.built ? [{ id: 'built' as const, label: 'As built', count: 1 }] : []),
    { id: 'tickets', label: 'Tickets', count: docs.tickets.length }
  ]
  if (!workflow) return <p className="px-4 py-6 text-ui text-dim">This chat isn’t running a Build. Pick Build in the message box to start one.</p>
  const shown: DocFile[] = tab === 'glossary' ? (docs.glossary ? [docs.glossary] : []) : tab === 'decisions' ? docs.adrs : tab === 'spec' ? (docs.spec ? [docs.spec] : []) : tab === 'built' ? (docs.built ? [docs.built] : []) : []
  return (
    <div className="flex h-full min-h-0 flex-col">
      {workflow.stage !== 'done' && (
        <label className="flex cursor-pointer items-start gap-2 border-b border-line px-4 py-2.5 text-ui text-muted">
          <input
            type="checkbox"
            checked={workflow.autoContinue !== false}
            onChange={(e) => void attempt(() => api.chat.setWorkflowAutoContinue(sessionId, e.target.checked))}
            className="mt-0.5 size-[14px] shrink-0 accent-crimson"
          />
          <span>
            Build and Review run by themselves
            <span className="block text-caption text-dim">Off: Cloth asks before each step. The spec always waits for you.</span>
          </span>
        </label>
      )}
      {folders.length > (current && folders.includes(current) ? 1 : 0) && (
        <label className="flex items-center gap-2 px-4 pt-2.5 text-caption text-dim">
          Spec
          <select value={slug ?? ''} onChange={(e) => setPicked(e.target.value || null)} className="h-7 min-w-0 flex-1 rounded-lg border border-line bg-elev px-2 font-mono text-caption text-fg">
            {!current && <option value="">This workflow (not named yet)</option>}
            {[...new Set([...(current ? [current] : []), ...folders])].map((f) => (
              <option key={f} value={f}>
                {f}
                {f === current ? ' (this workflow)' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <div role="tablist" aria-label="Spec documents" className="flex flex-wrap gap-0.5 px-3 pb-1.5 pt-2.5">
        {tabs.map((d) => (
          <button
            key={d.id}
            role="tab"
            aria-selected={tab === d.id}
            onClick={() => setTab(d.id)}
            className={clsx('flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-ui', tab === d.id ? 'bg-elev-2 font-semibold text-fg' : d.count ? 'text-muted hover:text-fg' : 'text-dim hover:text-muted')}
          >
            {d.label}
            {d.count > 0 && d.id !== 'spec' && d.id !== 'built' && d.id !== 'mockup' && <span className="text-caption tabular-nums text-dim">{d.count}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto px-3 pb-6 text-ui">
        {tab === 'mockup' && docs.mockup ? (
          <div className="h-full pt-1">
            <MockupPreview sessionId={sessionId} doc={docs.mockup} fill />
          </div>
        ) : tab === 'tickets' ? (
          docs.tickets.length ? (
            <TicketBoard tickets={docs.tickets} active={live ? (active ?? NONE) : NONE} finished={live ? (finished ?? NONE) : NONE} />
          ) : (
            <p className="px-1 py-4 text-ui text-dim">Not written yet.</p>
          )
        ) : !shown.length ? (
          <p className="px-1 py-4 text-ui text-dim">Not written yet.</p>
        ) : (
          shown.map((f) => (
            <section key={f.path} className="mb-4 px-1">
              <div className="mb-1.5 mt-2 font-mono text-caption text-dim">{f.path}</div>
              <Markdown text={f.text} />
            </section>
          ))
        )}
      </div>
    </div>
  )
}
