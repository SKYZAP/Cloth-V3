import { useState } from 'react'
import { plural } from '@shared/text'
import { FINDING_AXES, openFix, type QuestionRound, type ReviewFinding, type StageGate } from '@shared/types'
import { useAsync } from '@/lib/api'
import { AXIS_NAME, fixMessage, isNothing, problemsMessage, splitSummary } from '@/lib/stageGate'
import type { Strip } from '@/lib/strip'
import { SPEC_DOCS, type SpecDoc, type SpecDocs } from '../shared/specs'
import { act } from './lib/host'
import { approveStage, attempt, chatOf, reply, runsAlone, stopForApprovals, toComposer, useCloth } from './lib/store'
import { Icon } from './ui'

export function BuildBar({ progress }: { progress: Strip }) {
  const alone = useCloth(runsAlone)
  return (
    <section className="build-bar" aria-label="Build">
      {(progress.tone === 'ask' || progress.halted) && <b className={progress.halted ? '' : 'warn'}>{progress.title}</b>}
      <ol>
        {progress.steps.map((s) => (
          <li key={s.key} className={s.status} aria-current={s.status === 'now' ? 'step' : undefined}>
            {s.status === 'done' ? <Icon name="check" size={13} /> : <i className="dot" />}
            {s.text}
          </li>
        ))}
      </ol>
      <label className="toggle">
        <input type="checkbox" checked={!alone} onChange={(e) => void stopForApprovals(e.target.checked)} />
        <span>
          Stop for approvals
          {alone && <small>Off: Cloth goes all the way by itself, and runs commands without asking</small>}
        </span>
      </label>
    </section>
  )
}

export function Round({ round, open }: { round: QuestionRound; open: boolean }) {
  const [given, setGiven] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const give = async () => {
    setBusy(true)
    await reply(round.questions.map((q, i) => `Q${i + 1} (${q.title}): ${given[i]?.trim() || `yes, ${q.recommendation}`}`).join('\n'))
    setBusy(false)
  }
  const own = Object.values(given).filter((g) => g.trim()).length
  return (
    <form
      className={`card rounds${open ? ' ask' : ''}`}
      aria-label={`Questions, round ${round.round}`}
      onSubmit={(e) => {
        e.preventDefault()
        void give()
      }}
    >
      <small className={open ? 'warn' : ''}>{plural(round.questions.length, 'question')} before the spec</small>
      {round.questions.map((q, i) => (
        <div key={i} className="asked">
          <b>{q.title}</b>
          {q.context && <p className="muted">{q.context}</p>}
          <p>
            <span className="muted">Recommended: </span>
            {q.recommendation}
          </p>
          {open && <input className="input" aria-label={`Your answer to: ${q.title}`} placeholder="Or your own answer" value={given[i] ?? ''} disabled={busy} onChange={(e) => setGiven({ ...given, [i]: e.target.value })} />}
        </div>
      ))}
      {open && (
        <footer>
          <button type="submit" className="primary" disabled={busy}>
            {own ? 'Send answers' : round.questions.length > 1 ? 'Accept all' : 'Accept'}
          </button>
          {own > 0 && own < round.questions.length && <small>The empty ones take the recommendation</small>}
        </footer>
      )}
      {round.recorded && <small>{round.recorded}</small>}
    </form>
  )
}

const OPEN_LABEL: Record<SpecDoc, string> = { spec: 'Open the spec', mockup: 'See the screens', built: 'How it works', proof: 'See the proof' }

function Docs({ docs, chat, slug, main }: { docs: SpecDoc[]; chat: string; slug: string; main: boolean }) {
  return (
    <div className="docs">
      {docs.map((doc) => (
        <button key={doc} type="button" className={main ? 'secondary small' : 'quiet link'} title={`Open ${SPEC_DOCS[doc].file} in a tab`} onClick={() => void attempt(() => act({ do: 'openSpec', chat, slug, doc }))}>
          <Icon name={doc === 'mockup' ? 'page' : 'file'} size={14} />
          {OPEN_LABEL[doc]}
        </button>
      ))}
    </div>
  )
}

function Finding({ finding, open, picked, onPick }: { finding: ReviewFinding; open: boolean; picked: boolean; onPick(on: boolean): void }) {
  const fixed = finding.status === 'fixed'
  return (
    <li>
      <label>
        {open && !fixed ? <input type="checkbox" checked={picked} onChange={(e) => onPick(e.target.checked)} /> : <Icon name={fixed ? 'check' : 'right'} size={14} />}
        <span>
          <small className={fixed ? 'added' : finding.fix ? 'error' : ''}>
            {fixed ? 'Fixed' : finding.fix ? 'Fix before shipping' : 'Optional'} · {AXIS_NAME[finding.axis]}
          </small>
          {finding.title}
          {finding.where && <code>{finding.where}</code>}
        </span>
      </label>
      {finding.proof && (
        <details>
          <summary>What showed it</summary>
          <pre tabIndex={0}>{[`$ ${finding.proof.command}`, finding.proof.observed, finding.proof.expected && `Expected: ${finding.proof.expected}`].filter(Boolean).join('\n')}</pre>
        </details>
      )}
    </li>
  )
}

const TITLE = { build: 'Build done', review: 'Review done' }

function Notes({ gate, assumed, unverified }: { gate: StageGate; assumed: string | null; unverified: string | null }) {
  return (
    <>
      {!!gate.problems?.length && (
        <div className="problems">
          <b>Problems left</b>
          <p className="muted">Cloth couldn’t clear these after two tries.</p>
          {gate.problems.map((p, i) => (
            <pre key={i} tabIndex={0}>
              {p}
            </pre>
          ))}
        </div>
      )}
      <dl>
        {!!gate.attention?.length && (
          <div>
            <dt>Good to know</dt>
            <dd>{gate.attention.join('; ')}</dd>
          </div>
        )}
        {assumed && !isNothing(assumed) && (
          <div>
            <dt>Assumed</dt>
            <dd>{assumed}</dd>
          </div>
        )}
        {unverified && !isNothing(unverified) && (
          <div>
            <dt className="warn">Not checked</dt>
            <dd>{unverified}</dd>
          </div>
        )}
        {!!gate.ignores?.length && (
          <div>
            <dt>New ignore comments</dt>
            <dd>{gate.ignores.join(', ')}</dd>
          </div>
        )}
      </dl>
    </>
  )
}

export function BuildGate({ gate, open }: { gate: StageGate; open: boolean }) {
  const chat = useCloth(chatOf)
  const slug = chat?.workflow?.slug ?? null
  const id = chat?.id
  const isSpec = gate.stage !== 'build' && gate.stage !== 'review'
  const { data } = useAsync<SpecDocs | null>(async () => (id && slug ? act<SpecDocs>({ do: 'specDocs', chat: id, slug }) : null), [id, slug, open])
  const findings = FINDING_AXES.flatMap((a) => (gate.findings ?? []).filter((f) => f.axis === a))
  const [picked, setPicked] = useState<ReadonlySet<ReviewFinding>>(() => new Set(findings.filter(openFix)))
  const [busy, setBusy] = useState(false)
  const { bullets, assumed, unverified } = splitSummary(gate.summary)
  const problems = gate.problems ?? []
  const fixable = findings.some((f) => f.status !== 'fixed')
  const go = async (run: () => Promise<void>) => {
    setBusy(true)
    await run()
    setBusy(false)
  }
  const title = isSpec ? (data?.title ?? 'The spec') : TITLE[gate.stage as 'build' | 'review']
  const docs = (data?.docs ?? []).filter((d) => (isSpec ? d === 'spec' || d === 'mockup' : true))
  return (
    <section className={`card gate${open ? ' ask' : ''}`} aria-label={isSpec ? `Spec: ${title}` : title}>
      {isSpec && <small className={open ? 'warn' : ''}>{open ? 'Spec ready for you' : 'Spec'}</small>}
      <h3>{title}</h3>
      {bullets.length > 0 && (
        <ul>
          {bullets.map((b, i) => (
            <li key={i}>{b}</li>
          ))}
        </ul>
      )}
      {isSpec && !!data?.leftOut.length && <p className="muted">Left out for now: {data.leftOut.join('; ')}</p>}
      {findings.length > 0 && (
        <ul className="findings">
          {findings.map((f, i) => (
            <Finding key={i} finding={f} open={open} picked={picked.has(f)} onPick={(on) => setPicked(new Set(on ? [...picked, f] : [...picked].filter((x) => x !== f)))} />
          ))}
        </ul>
      )}
      <Notes gate={gate} assumed={assumed} unverified={unverified} />
      {id && slug && docs.length > 0 && <Docs docs={docs} chat={id} slug={slug} main={isSpec && open} />}
      {open && (
        <footer>
          {fixable && (
            <button type="button" className="primary" disabled={busy || !picked.size} onClick={() => void go(() => reply(fixMessage([...picked])))}>
              Fix {plural(picked.size, 'finding')}
            </button>
          )}
          {problems.length > 0 && (
            <button type="button" className="primary" disabled={busy} onClick={() => void go(() => reply(problemsMessage(problems)))}>
              Fix the problems
            </button>
          )}
          <button type="button" className={fixable || problems.length ? 'secondary' : 'primary'} disabled={busy} onClick={() => void go(approveStage)}>
            {isSpec ? 'Approve and build' : problems.length ? 'Finish anyway' : gate.stage === 'build' ? 'Approve and review' : 'Accept and finish'}
          </button>
          <button type="button" className="quiet" disabled={busy} onClick={toComposer}>
            Ask for changes
          </button>
        </footer>
      )}
    </section>
  )
}
