import { attempt } from '@/lib/store'
import { useState } from 'react'
import clsx from 'clsx'
import { motion } from 'motion/react'
import { ArrowSquareOut, Check, CheckCircle, FileText, ListChecks, ListBullets } from '@phosphor-icons/react'
import type { QuestionRound, StageGate, UiMessage, WorkflowStage } from '@shared/types'
import { FINDING_AXES, FLOW_STAGES, flowIndex, openFix } from '@shared/types'
import { Markdown } from '@/components/Markdown'
import { api, useAsync } from '@/lib/api'
import { SPECS_PATH } from '@shared/spec-doc'
import { NO_DOCS, loadSpecDocs, type DocFile, type SpecDocs } from '@/lib/planFiles'
import { isMobile } from '@/lib/platform'
import { AXIS_NAME, fixMessage, isNothing, problemsMessage, splitSummary } from '@/lib/stageGate'
import { Button, Modal } from '@/components/ui'
import { specOutline } from '@shared/spec-doc'

export const STAGE_LABEL: Record<WorkflowStage, string> = { grill: 'Spec', spec: 'Spec', tickets: 'Spec', build: 'Build', review: 'Review', done: 'Done' }
export const STAGE_YOU: Record<WorkflowStage, string> = { grill: 'Answer the questions, approve the spec', spec: 'Approve the spec', tickets: 'Approve the spec', build: '', review: 'Accept the review', done: '' }
const BTN = 'h-8 rounded-[9px] px-3 text-ui transition-colors disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi'
const PRIMARY = clsx(BTN, 'bg-crimson font-semibold text-white hover:bg-crimson-hi disabled:bg-elev-2 disabled:text-dim disabled:opacity-100')
const SECONDARY = clsx(BTN, 'border border-line-strong text-fg hover:bg-elev-2')
const GHOST = clsx(BTN, 'text-muted hover:bg-elev-2 hover:text-fg')
const CARD = 'mb-2 rounded-xl border border-line-strong bg-card px-4 py-3.5'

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
        <ListBullets size={17} className="shrink-0 text-crimson-hi" aria-hidden="true" />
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
    <section aria-label={`Spec: ${title}`} className={CARD}>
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
            <p className="mb-2 font-mono text-caption text-dim">{spec.path.replace(`${SPECS_PATH}/`, '')}</p>
            <Markdown text={spec.text} />
          </div>
        )}
      </Modal>
      <Modal open={open === 'screens' && !!mockup} onClose={() => setOpen(null)} width={960} title="The screens">
        {mockup && docs && <MockupPreview sessionId={docs.sessionId} doc={mockup} className="h-[540px]" />}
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
        <ListChecks size={17} className="shrink-0 text-crimson-hi" aria-hidden="true" />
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

export function MockupPreview({ sessionId, doc, className }: { sessionId: string; doc: DocFile; className?: string }) {
  return (
    <div className={clsx('flex flex-col items-start gap-3', className)}>
      <iframe title="Mockup" sandbox="" srcDoc={doc.text} className="min-h-0 w-full flex-1 rounded-xl border border-line bg-white" />
      {!isMobile && (
        <Button icon={<ArrowSquareOut size={14} />} onClick={() => void attempt(() => api.panel.open(sessionId, doc.path))}>
          Open in browser
        </Button>
      )}
    </div>
  )
}

const NO_IDEA = new Set(['', 'Started Spec → Ship', 'Started a Build'])

export function StageDivider({ message, fresh }: { message: UiMessage; fresh: boolean }) {
  const stage = message.workflowStage!
  const text = message.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('').trim()
  const isIdea = stage === 'grill' && !NO_IDEA.has(text)
  return (
    <motion.div initial={fresh ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0 }} className="mb-7">
      {!isIdea && (
        <div className="flex items-center gap-3 text-caption text-dim" role="separator" aria-label={`Build: ${STAGE_LABEL[stage]}`}>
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

export function useSpecDocs(sessionId: string | null, slug: string | null, version: number): SpecDocs {
  return useAsync(async () => (sessionId ? loadSpecDocs(sessionId, slug) : NO_DOCS), [sessionId, slug, version]).data ?? NO_DOCS
}
