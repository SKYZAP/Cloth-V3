import { useMemo, useState } from 'react'
import { SWATCH_KIND, type SwatchTrace } from '@shared/swatches'
import { plural } from '@shared/text'
import type { ApprovalDecision, PendingApproval, PendingQuestion, PlanProposal, ToolTrace } from '@shared/types'
import { changedFiles, todosOf } from '@/lib/activity'
import { approvalTitle, risksOf } from '@/lib/approvals'
import { splitPatches } from '../shared/patch'
import { act } from './lib/host'
import { answer, attempt, buildPlan, chatOf, decide, undo, useCloth } from './lib/store'
import { diffsOf } from './lib/turns'
import { Markdown } from './Markdown'
import { Face, Icon } from './ui'

const SHOWN_LINES = 60

const openDiff = (path: string, diffs: string[], stage: 'proposed' | 'done') => void attempt(() => act({ do: 'openDiff', root: chatOf(useCloth.getState())?.workspace ?? null, path, diffs, stage }))

export function Stat({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="stat">
      <span className="added">+{added}</span> <span className="removed">−{removed}</span>
    </span>
  )
}

export function SwatchCard({ swatch }: { swatch: SwatchTrace }) {
  const boards = swatch.boards?.length ? ` · ${plural(swatch.boards.length, 'board')}` : ''
  return (
    <div className="card swatch" role="group" aria-label={`Swatch: ${swatch.title}`}>
      <Icon name="page" />
      <span className="grow">
        <b>{swatch.title}</b>
        <small>
          {SWATCH_KIND[swatch.format]}
          {boards}
          {swatch.version > 1 && ` · version ${swatch.version}`}
        </small>
      </span>
      <button type="button" className="primary" aria-label={`Preview ${swatch.title}`} onClick={() => void attempt(() => act({ do: 'openSwatch', id: swatch.id, title: swatch.title }))}>
        Preview
      </button>
    </div>
  )
}

function Diff({ text }: { text: string }) {
  const rows = text.split('\n').filter((l) => l && !/^(--- |\+\+\+ |@@ )/.test(l))
  return (
    <div className="diff" tabIndex={0} aria-label="The change">
      {rows.slice(0, SHOWN_LINES).map((l, i) => (
        <div key={i} className={l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : undefined}>
          <i>{l[0] === '+' ? '+' : l[0] === '-' ? '−' : ''}</i>
          <span>{/^[+\- ]/.test(l) ? l.slice(1) : l}</span>
        </div>
      ))}
      {rows.length > SHOWN_LINES && <p>{plural(rows.length - SHOWN_LINES, 'more line')}. Open it in the editor to see them all.</p>}
    </div>
  )
}

export function Approval({ approval, manual }: { approval: PendingApproval; manual: boolean }) {
  const [busy, setBusy] = useState(false)
  const files = approval.kind === 'write' || approval.kind === 'edit'
  const patches = useMemo(() => (files ? splitPatches(approval.diff ?? '') : []), [files, approval.diff])
  const risks = risksOf(approval)
  const toAuto = manual && approval.kind !== 'tool' && approval.kind !== 'computer'
  const choose = async (d: ApprovalDecision) => {
    setBusy(true)
    await decide(approval, d)
    setBusy(false)
  }
  return (
    <div className="card ask" role="group" aria-label={approvalTitle(approval)}>
      <header>
        <Icon name="shield" />
        <b>{approvalTitle(approval)}</b>
      </header>
      {patches.map((p) => (
        <div key={p.path}>
          <div className="file-row">
            <code>{p.path}</code>
            {patches.length === 1 && <Stat added={approval.added ?? 0} removed={approval.removed ?? 0} />}
            <button type="button" className="quiet link" onClick={() => openDiff(p.path, [p.text], 'proposed')}>
              Open in editor
            </button>
          </div>
          <Diff text={p.text} />
        </div>
      ))}
      {!files && approval.command && <pre tabIndex={0}>{approval.command}</pre>}
      {risks.length > 0 && (
        <ul className="risks">
          {risks.map((r) => (
            <li key={r.id}>
              <b>{r.title}</b>
              {r.detail && <small>{r.detail}</small>}
            </li>
          ))}
        </ul>
      )}
      {approval.safePart && (
        <p className="note">
          The safe part is <code>{approval.safePart.command}</code>. It leaves out <code>{approval.safePart.rest}</code>.
        </p>
      )}
      <footer>
        <button type="button" className="primary" disabled={busy} onClick={() => void choose('allow')}>
          {approval.kind === 'command' ? (approval.safePart ? 'Run it all' : 'Run') : files ? 'Apply' : 'Allow'}
        </button>
        {approval.safePart && (
          <button type="button" className="secondary" disabled={busy} onClick={() => void choose('safe')}>
            Run only the safe part
          </button>
        )}
        <button type="button" className="secondary" disabled={busy} onClick={() => void choose('deny')}>
          Deny
        </button>
        {(toAuto || approval.kind === 'tool') && (
          <button type="button" className="quiet push" disabled={busy} title={toAuto ? 'Runs this and stops asking in this chat, even for risky actions' : `Stops asking for ${approval.tool?.server} tools in this chat`} onClick={() => void choose('always')}>
            {toAuto ? 'Switch to Auto' : `Always allow ${approval.tool?.server}`}
          </button>
        )}
      </footer>
    </div>
  )
}

export function Question({ question }: { question: PendingQuestion }) {
  const [picked, setPicked] = useState<string[]>([])
  const [other, setOther] = useState('')
  const [busy, setBusy] = useState(false)
  const give = async (text: string | null) => {
    setBusy(true)
    await answer(question, text)
    setBusy(false)
  }
  const typed = [...picked, other.trim()].filter(Boolean).join(', ')
  return (
    <form
      className="card ask question"
      aria-label="Question for you"
      onSubmit={(e) => {
        e.preventDefault()
        if (typed) void give(typed)
      }}
    >
      <small className="warn">Question for you</small>
      <p>{question.question}</p>
      {question.options.map((o) =>
        question.multiple ? (
          <label key={o} className="option">
            <input type="checkbox" checked={picked.includes(o)} disabled={busy} onChange={(e) => setPicked(e.target.checked ? [...picked, o] : picked.filter((x) => x !== o))} />
            {o}
          </label>
        ) : (
          <button key={o} type="button" className="option" disabled={busy} onClick={() => void give(o)}>
            {o}
          </button>
        )
      )}
      {(question.allowOther || !question.options.length) && <input className="input" aria-label="Your answer" placeholder={question.options.length ? 'Something else' : 'Your answer'} value={other} disabled={busy} onChange={(e) => setOther(e.target.value)} />}
      <footer>
        {(question.multiple || other.trim() || !question.options.length) && (
          <button type="submit" className="primary" disabled={busy || !typed}>
            Answer
          </button>
        )}
        <button type="button" className="quiet" disabled={busy} onClick={() => void give(null)}>
          Skip question
        </button>
      </footer>
    </form>
  )
}

export function Todos({ trace }: { trace: ToolTrace }) {
  const todos = todosOf(trace.args)
  const done = todos.filter((t) => t.status === 'completed').length
  return (
    <section className="todos" aria-label="Plan">
      <h3>
        Plan, {done} of {todos.length} done
      </h3>
      <ol>
        {todos.map((t, i) => (
          <li key={i} className={t.status}>
            {t.status === 'completed' ? <Icon name="check" /> : <i className={t.status === 'in_progress' ? 'dot pulse' : 'dot'} />}
            <span>{t.content}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function Run({ trace }: { trace: ToolTrace }) {
  const agents = useCloth((s) => s.agents)
  const run = trace.subagent
  const args = (trace.args ?? {}) as { agent?: string; description?: string }
  const name = run?.agent ?? args.agent
  const agent = agents.find((a) => a.name === name)
  const busy = trace.status === 'running'
  const about = run?.description || args.description || ''
  const now = run?.current ? `${run.current.tool.replace(/_/g, ' ')} ${run.current.summary}` : about
  return (
    <details className="card run">
      <summary>
        <Face agent={agent ?? { id: name ?? 'helper', look: null }} size={24} busy={busy} />
        <span className="grow">
          <b>
            {name ?? 'A helper'} {busy ? 'is working' : trace.status === 'error' ? 'stopped' : 'finished'}
          </b>
          <small>{busy ? now : about}</small>
        </span>
        <Icon name="right" size={14} />
      </summary>
      <div className="inside">{trace.result ? <Markdown text={trace.result} /> : <p className="muted">{about}</p>}</div>
    </details>
  )
}

export function Changed({ traces, busy, past }: { traces: ToolTrace[]; busy: boolean; past: boolean }) {
  const { files, undoable } = useMemo(() => changedFiles(traces), [traces])
  if (!files.length) return null
  return (
    <section className="card changed" aria-label="Changed files">
      <header>
        <b>{plural(files.length, 'file')} changed</b>
        {past ? null : undoable.length > 0 ? (
          <button type="button" className="secondary small" disabled={busy} title={busy ? 'You can undo when Cloth has finished' : 'Put these files back as they were'} onClick={() => void undo(undoable)}>
            <Icon name="undo" size={14} />
            Undo
          </button>
        ) : (
          <small>Undone</small>
        )}
      </header>
      {files.map((f) => (
        <button key={f.path} type="button" className="file-row" disabled={f.undone} title={`See what changed in ${f.path}`} onClick={() => openDiff(f.path, diffsOf(traces, f.path), 'done')}>
          <code>{f.path}</code>
          <Stat added={f.added} removed={f.removed} />
        </button>
      ))}
    </section>
  )
}

const PlanBody = ({ plan }: { plan: PlanProposal }) => (
  <>
    {plan.goal && <Markdown text={plan.goal} />}
    <ol>
      {plan.steps.map((s, i) => (
        <li key={i}>
          <Markdown text={s} />
        </li>
      ))}
    </ol>
    {plan.notes && <Markdown text={plan.notes} />}
  </>
)

export const PastPlan = ({ plan }: { plan: PlanProposal }) => (
  <details className="step">
    <summary>
      <Icon name="right" size={14} />
      <span>Plan: {plan.title}</span>
    </summary>
    <div className="past-plan">
      <PlanBody plan={plan} />
    </div>
  </details>
)

export function Plan({ plan }: { plan: PlanProposal }) {
  return (
    <section className="card plan" aria-label="Plan ready">
      <small className="warn">Plan ready</small>
      <h3>{plan.title}</h3>
      <PlanBody plan={plan} />
      <footer>
        <button type="button" className="primary" onClick={() => void buildPlan()}>
          Build this
        </button>
        <small>Or say what to change below</small>
      </footer>
    </section>
  )
}
