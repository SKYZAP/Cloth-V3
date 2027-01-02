import { memo, useMemo, useState } from 'react'
import { modelFailure } from '@shared/model-failure'
import { plural } from '@shared/text'
import type { Agent, PlanProposal, ToolTrace, UiBlock, UiMessage } from '@shared/types'
import { api } from '@/lib/api'
import { openPlanOf } from '@/lib/plan'
import { liveStep, toolVerb } from '@/lib/tool-verbs'
import { BuildGate, Round } from './Build'
import { Approval, Changed, PastPlan, Plan, Question, Run, SwatchCard, Todos } from './Cards'
import { useStick } from './lib/hooks'
import { agentOf, attempt, chatOf, isRunning, permissionsOf, useCloth } from './lib/store'
import { specFile } from '../shared/specs'
import { flowOf, openCard, stageLine } from './lib/build'
import { inProject, partsOf, shownMessages, tracesOf, turnsOf, type Turn } from './lib/turns'
import { Markdown } from './Markdown'
import { Face, Icon, type IconName } from './ui'

const RECENT = 12
const OPEN_STEPS = 4
const RESULT_CHARS = 4000

const ICONS: [RegExp, IconName][] = [
  [/^(read|read_file|ls|list_dir)$/, 'file'],
  [/^(write|edit|ast_edit)$/, 'edit'],
  [/grep|find|lsp|rag_search/, 'search'],
  [/^(bash|powershell|shell_|terminal)/, 'terminal'],
  [/web/, 'globe'],
  [/image/, 'image']
]

const iconFor = (name: string): IconName => ICONS.find(([re]) => re.test(name))?.[1] ?? 'tool'

function Step({ trace }: { trace: ToolTrace }) {
  const { verb, target } = trace.status === 'running' ? liveStep(trace) : toolVerb(trace)
  const body = trace.result.slice(0, RESULT_CHARS)
  const line = (
    <>
      <Icon name={iconFor(trace.name)} size={14} />
      <span>{trace.status === 'error' ? `${verb}, failed` : verb}</span>
      <code>{(/^(read|write|edit)/.test(trace.name) && specFile(target)) || target}</code>
    </>
  )
  if (!body) return <div className={`step ${trace.status}`}>{line}</div>
  return (
    <details className={`step ${trace.status}`}>
      <summary>{line}</summary>
      <pre tabIndex={0}>{body}</pre>
    </details>
  )
}

function StepLine({ block }: { block: UiBlock }) {
  if (block.type === 'tool') return <Step trace={block.trace} />
  if (!block.text.trim()) return null
  return (
    <details className="step">
      <summary>
        <Icon name="thought" size={14} />
        <span>Thought</span>
      </summary>
      <div className="thought">{block.text}</div>
    </details>
  )
}

function Steps({ blocks, live }: { blocks: UiBlock[]; live: boolean }) {
  const lines = blocks.map((b, i) => <StepLine key={b.type === 'tool' ? b.trace.id : i} block={b} />)
  if (blocks.length <= OPEN_STEPS) return <div className="steps">{lines}</div>
  const hidden = live ? lines.slice(0, -2) : lines
  return (
    <div className="steps">
      <details className="more">
        <summary>
          <Icon name="right" size={14} />
          {plural(hidden.length, live ? 'earlier step' : 'step')}
        </summary>
        {hidden}
      </details>
      {live && lines.slice(-2)}
    </div>
  )
}

function Said({ message }: { message: UiMessage }) {
  const text = message.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n\n')
  const stage = stageLine(message)
  if (stage)
    return (
      <div className="stage" role="separator" aria-label={stage}>
        <span>{stage}</span>
      </div>
    )
  return (
    <div className="said">
      {text && <div className="text">{message.planApproval ? 'Build this plan.' : text}</div>}
      {!!message.attachments?.length && (
        <div className="chips">
          {message.attachments.map((a, i) =>
            a.kind === 'image' ? (
              <img key={i} src={`data:${a.mimeType};base64,${a.data}`} alt="Attached image" />
            ) : (
              <span key={i} className="chip">
                <Icon name="file" size={13} />
                <code>{a.name}</code>
              </span>
            )
          )}
        </div>
      )}
    </div>
  )
}

function Failure({ message, user }: { message: UiMessage; user: UiMessage | null }) {
  const chatId = useCloth((s) => s.chatId)
  const failure = modelFailure(message.error ?? '')
  return (
    <div className="card failure" role="alert">
      <b>{failure.title}</b>
      <p>{failure.detail}</p>
      <details>
        <summary>What the model said</summary>
        <pre tabIndex={0}>{message.error}</pre>
      </details>
      {user && chatId && (
        <button type="button" className="secondary" onClick={() => void attempt(() => api.chat.resend(chatId, user.id))}>
          Try again
        </button>
      )}
    </div>
  )
}

const TurnView = memo(function TurnView({ turn, agent, live, open, card }: { turn: Turn; agent: Agent | null; live: boolean; open: PlanProposal | null; card: string | null }) {
  const traces = useMemo(() => inProject(turn.replies.flatMap(tracesOf)), [turn.replies])
  const failed = turn.replies.at(-1)?.error ? turn.replies.at(-1) : undefined
  return (
    <article className="turn">
      {turn.user && <Said message={turn.user} />}
      {(turn.replies.length > 0 || live) && (
        <div className="reply">
          <div className="who">
            <Face agent={agent} size={20} busy={live} />
            <b>{agent?.name ?? 'Cloth'}</b>
          </div>
          {turn.replies.map((m, k) => {
            const parts = partsOf(m.blocks)
            const last = live && k === turn.replies.length - 1
            return parts.map((p, i) => {
              const key = `${m.id}:${i}`
              if (p.kind === 'text') return <Markdown key={key} text={p.text} />
              if (p.kind === 'todos') return <Todos key={key} trace={p.trace} />
              if (p.kind === 'plan') return p.plan !== open && <PastPlan key={key} plan={p.plan} />
              if (p.kind === 'swatch') return <SwatchCard key={key} swatch={p.swatch} />
              if (p.kind === 'round') return <Round key={key} round={p.round} open={p.id === card} />
              if (p.kind === 'gate') return <BuildGate key={key} gate={p.gate} open={p.id === card} />
              if (p.kind === 'run') return <Run key={key} trace={p.trace} />
              return <Steps key={key} blocks={p.blocks} live={last && i === parts.length - 1} />
            })
          })}
          {turn.replies.at(-1)?.stopped && <p className="muted">Stopped</p>}
          {failed && !live && !/abort/i.test(failed.error ?? '') && <Failure message={failed} user={turn.user} />}
          <Changed traces={traces} busy={live} past={turn.replies.some((m) => m.archived)} />
        </div>
      )}
    </article>
  )
}, (a, b) => a.live === b.live && a.open === b.open && a.card === b.card && a.agent === b.agent && a.turn.user === b.turn.user && a.turn.replies.length === b.turn.replies.length && a.turn.replies.every((r, i) => r === b.turn.replies[i]))

const Working = () => (
  <div className="working" role="status">
    <i className="dot pulse" />
    Working
  </div>
)

export function Chat() {
  const s = useCloth()
  const [all, setAll] = useState<string | null>(null)
  const running = isRunning(s)
  const agent = agentOf(s)
  const workflow = chatOf(s)?.workflow ?? null
  const turns = useMemo(() => turnsOf(s.messages, workflow), [s.messages, workflow])
  const card = flowOf(chatOf(s)) && !running ? openCard(turns.at(-1)?.replies.flatMap(tracesOf) ?? []) : null
  const approvals = s.approvals.filter((a) => a.sessionId === s.chatId)
  const questions = s.questions.filter((q) => q.sessionId === s.chatId)
  const waiting = approvals.length + questions.length
  const plan = useMemo(() => (permissionsOf(s) === 'plan' ? openPlanOf(s.messages.filter((m) => !m.archived), running) : null), [s.messages, running, s.chats, s.chatId])
  const stick = useStick(`${waiting}:${running}`, s.messages, s.chatId)
  const from = all === s.chatId ? 0 : Math.max(0, turns.length - RECENT)
  return (
    <div className="scroll-wrap">
      <div className="scroll" ref={stick.box} onScroll={stick.onScroll}>
        {from > 0 && (
          <button type="button" className="quiet link" onClick={() => setAll(s.chatId)}>
            Show {plural(from, 'earlier message')}
          </button>
        )}
        {shownMessages(s.messages, workflow).length < s.messages.length && <p className="muted">Earlier messages were shortened.</p>}
        {s.loading && !s.messages.length && <p className="muted">Opening the chat</p>}
        {turns.slice(from).map((t, i, shown) => (
          <TurnView key={t.id} turn={t} agent={agent} live={running && i === shown.length - 1} open={plan?.plan ?? null} card={i === shown.length - 1 ? card : null} />
        ))}
        {plan && <Plan plan={plan.plan} />}
        {approvals.map((a) => (
          <Approval key={a.id} approval={a} manual={permissionsOf(s) === 'manual'} />
        ))}
        {questions.map((q) => (
          <Question key={q.id} question={q} />
        ))}
        {s.compacting && <p className="muted">Shortening earlier messages</p>}
        {running && !waiting && !s.compacting && <Working />}
        {s.nudges.map((n) => (
          <div key={n.id} className="held">
            <span>Cloth reads this next: {n.text || plural(n.attachments, 'file')}</span>
            <button type="button" className="quiet" onClick={() => void attempt(() => api.chat.unnudge(s.chatId!, n.id))}>
              Take back
            </button>
          </div>
        ))}
      </div>
      {stick.away && (
        <button type="button" className="secondary to-end" onClick={stick.toEnd}>
          Go to latest
        </button>
      )}
    </div>
  )
}
