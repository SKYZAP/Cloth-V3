import { useRef, type ReactNode } from 'react'
import clsx from 'clsx'
import { CaretDoubleUp, CaretDown, CaretUp, Check, CircleNotch, Equals, GitPullRequest, Pause, Wrench, X } from '@phosphor-icons/react'
import { CARD_STATE_LABELS, cardState, type BoardTicket, type CardState, type PrConfidence, type PrReview, type TicketPriority } from '@shared/boards'
import type { Agent } from '@shared/types'
import { AgentFace } from '@/components/AgentFace'

/*
 * A ticket as a foil card: a sheen in its state's colour that follows the pointer, and a slight tilt.
 * The sheen and tilt are off with reduced motion (CSS) and on boards past LIVE_LIMIT cards (`still`).
 */

/** Past this many cards, cards stay flat and still (no tilt or moving sheen). */
export const LIVE_LIMIT = 300

const PRIORITY: Record<TicketPriority, { icon: ReactNode; label: string } | null> = {
  urgent: { icon: <CaretDoubleUp size={13} weight="bold" className="text-danger" />, label: 'Urgent' },
  high: { icon: <CaretUp size={13} weight="bold" className="text-danger" />, label: 'High' },
  medium: { icon: <Equals size={13} weight="bold" className="text-warn" />, label: 'Medium' },
  low: { icon: <CaretDown size={13} weight="bold" className="text-dim" />, label: 'Low' },
  none: null
}

const REVIEW: Record<PrReview, { label: string; tone: string } | null> = {
  approved: { label: 'Approved', tone: 'text-ok' },
  changes: { label: 'Changes requested', tone: 'text-danger-hi' },
  pending: { label: 'Review requested', tone: 'text-warn' },
  none: null
}

/** Whose face is the art on a full card: the working agent, else whoever built it. */
function artAgent(t: BoardTicket, agents: Agent[]): Agent | null {
  const id = t.pipeline?.agents.implementer
  return workingAgent(t, agents) ?? ((id && agents.find((a) => a.id === id)) || null)
}

/** The step's agent on a running ticket: planner while writing requirements, reviewer in review, else the implementer. */
function workingAgent(t: BoardTicket, agents: Agent[]): Agent | null {
  const p = t.pipeline
  if (!p || (p.status !== 'running' && p.status !== 'queued')) return null
  const id = p.stage === 'req' ? p.agents.planner : p.stage === 'rev' ? p.agents.reviewer : p.agents.implementer
  return (id && agents.find((a) => a.id === id)) || null
}

export function ConfidenceMark({ c, className }: { c: PrConfidence; className?: string }) {
  return (
    <span title={`Merge confidence ${c.score}/100 (${c.verdict})`} className={clsx('holo-chip tabular-nums', c.verdict === 'high' ? 'text-ok' : c.verdict === 'medium' ? 'text-warn' : 'text-danger-hi', className)}>
      <span aria-hidden className="holo-ring" style={{ ['--pct' as string]: `${c.score}%` }} />
      <span aria-hidden>{c.score}</span>
      <span className="sr-only">Merge confidence {c.score} out of 100, {c.verdict}</span>
    </span>
  )
}

/** What's happening on the card's bottom line: the PR (checks, review, score), or what the agents are doing. */
function Status({ t, noScore }: { t: BoardTicket; noScore?: boolean }) {
  const p = t.pipeline
  const pr = p?.pr ?? t.linkedPr ?? null
  if (pr) {
    const review = REVIEW[pr.review ?? 'none']
    const confidence = p?.pr?.confidence
    return (
      <>
        <span className="holo-chip">
          <GitPullRequest size={12} />#{pr.number}
        </span>
        {p?.fixing ? (
          <span className="holo-chip text-agent"><CircleNotch size={11} className="animate-spin motion-reduce:animate-none" />Fixing checks</span>
        ) : pr.checks === 'fail' ? (
          <span className="holo-chip text-danger-hi"><X size={11} weight="bold" />Checks failed</span>
        ) : pr.checks === 'pending' ? (
          <span className="holo-chip text-info"><CircleNotch size={11} className="animate-spin motion-reduce:animate-none" />Checks running</span>
        ) : pr.checks === 'pass' ? (
          <span className="holo-chip text-ok"><Check size={11} weight="bold" />Checks pass</span>
        ) : null}
        {review && <span className={clsx('holo-chip', review.tone)}>{review.label}</span>}
        {confidence && !noScore && <ConfidenceMark c={confidence} className="ml-auto" />}
      </>
    )
  }
  if (!p) return <span className="holo-chip text-dim">No agents</span>
  if (p.status === 'error') return <span className="holo-chip text-danger-hi">Stopped</span>
  if (p.status === 'paused') return <span className="holo-chip text-dim"><Pause size={11} />Paused</span>
  if (p.status === 'needsYou') return <span className="holo-chip text-crimson-text">{p.local ? 'Your review' : 'Needs you'}</span>
  if (p.status === 'queued') return <span className="holo-chip text-dim">{p.fixing ? <><Wrench size={11} />Queued to fix</> : 'Queued'}</span>
  return (
    <span className="holo-chip min-w-0 text-fg">
      <CircleNotch size={11} className="shrink-0 animate-spin motion-reduce:animate-none" />
      <span className="truncate">{p.activity ?? 'Working'}</span>
    </span>
  )
}

export function HoloCard({ ticket: t, agents, active, still, compact, onOpen }: { ticket: BoardTicket; agents: Agent[]; active: boolean; still: boolean; compact?: boolean; onOpen(): void }) {
  const ref = useRef<HTMLButtonElement>(null)
  // Measured once when the pointer enters, not on every move.
  const rect = useRef<DOMRect | null>(null)
  const state: CardState = cardState(t)
  const pri = PRIORITY[t.priority]
  const agent = workingAgent(t, agents)
  // Pointer position as CSS variables (no re-render); the sheen and tilt read them.
  const move = (e: React.PointerEvent) => {
    const el = ref.current
    if (!el || still) return
    const r = (rect.current ??= el.getBoundingClientRect())
    const x = (e.clientX - r.left) / r.width
    const y = (e.clientY - r.top) / r.height
    el.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`)
    el.style.setProperty('--my', `${(y * 100).toFixed(1)}%`)
    el.style.setProperty('--tx', (x * 2 - 1).toFixed(3))
    el.style.setProperty('--ty', (y * 2 - 1).toFixed(3))
  }
  const leave = () => {
    rect.current = null
    for (const v of ['--mx', '--my', '--tx', '--ty']) ref.current?.style.removeProperty(v)
  }
  return (
    <button
      ref={ref}
      type="button"
      data-state={state}
      data-still={still ? '' : undefined}
      aria-current={active ? 'true' : undefined}
      onClick={onOpen}
      onPointerEnter={() => (rect.current = null)}
      onPointerMove={move}
      onPointerLeave={leave}
      className={clsx('holo-card text-left', compact ? 'w-full' : 'holo-full', active && 'holo-active')}
    >
      {compact ? <Compact t={t} agent={agent} pri={pri} state={state} /> : <FullArt t={t} art={artAgent(t, agents)} working={!!agent} pri={pri} state={state} />}
    </button>
  )
}

type Pri = (typeof PRIORITY)[TicketPriority]

/** "MB-1: Title": the key leads the title, a shade dimmer, and never breaks across lines. */
function KeyedTitle({ t }: { t: BoardTicket }) {
  return (
    <>
      <span className="whitespace-nowrap tabular-nums text-muted">{t.key}:</span> {t.title}
    </>
  )
}

/** Full-art foil: the key and title on dark glass, the agent as the art, and the state, status and priority underneath. */
function FullArt({ t, art, working, pri, state }: { t: BoardTicket; art: Agent | null; working: boolean; pri: Pri; state: CardState }) {
  const confidence = t.pipeline?.pr?.confidence
  return (
    <span className="foil-in">
      <span className="foil-glass flex items-start gap-2 px-2.5 py-2">
        <span className="line-clamp-3 min-w-0 flex-1 text-[13.5px] font-bold leading-tight tracking-[-0.01em] text-fg [overflow-wrap:anywhere]"><KeyedTitle t={t} /></span>
        {confidence && (
          <span className={clsx('shrink-0 text-[19px] font-extrabold leading-none tabular-nums', confidence.verdict === 'high' ? 'text-ok' : confidence.verdict === 'medium' ? 'text-warn' : 'text-danger-hi')} title={`Merge confidence ${confidence.score}/100 (${confidence.verdict})`}>
            <span aria-hidden><span className="mr-0.5 text-[9px] font-semibold text-muted">MC</span>{confidence.score}</span>
            <span className="sr-only">Merge confidence {confidence.score} out of 100, {confidence.verdict}</span>
          </span>
        )}
      </span>
      <span className="foil-art relative z-[1] grid place-items-center" aria-hidden>
        {art ? <AgentFace agent={art} size={88} mood={working ? 'working' : 'idle'} className="shadow-[0_10px_24px_-8px_#000]" /> : <span className="h-[76px] w-[76px] rounded-[30%] bg-white/10" />}
      </span>
      <span className="foil-glass grid gap-1.5 px-2.5 py-2">
        <span className="holo-state">
          <span className="holo-dot" aria-hidden />
          {CARD_STATE_LABELS[state]}
          {art && <span className="ml-auto truncate text-muted">{art.name}</span>}
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-1">
          <Status t={t} noScore />
        </span>
        {pri && (
          <span className="flex items-center gap-1 border-t border-white/10 pt-1.5 text-micro text-muted" title={pri.label}>
            {pri.icon}{pri.label}<span className="sr-only"> priority</span>
          </span>
        )}
      </span>
    </span>
  )
}

/** The narrow card used in the lane columns. */
function Compact({ t, agent, pri, state }: { t: BoardTicket; agent: Agent | null; pri: Pri; state: CardState }) {
  return (
    <>
      <span className="holo-foil" aria-hidden />
      <span className="relative grid h-full grid-rows-[auto_1fr_auto] gap-2">
        <span className="flex items-center gap-1.5 font-mono text-micro text-dim">
          {pri && <span title={pri.label}>{pri.icon}<span className="sr-only">{pri.label} priority</span></span>}
          <span className="holo-state ml-auto">
            <span className="holo-dot" aria-hidden />
            {CARD_STATE_LABELS[state]}
          </span>
        </span>
        <span className="line-clamp-3 leading-snug font-medium text-fg [overflow-wrap:anywhere]"><KeyedTitle t={t} /></span>
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          {agent && <AgentFace agent={agent} size={20} mood="working" className="shrink-0" />}
          <Status t={t} />
        </span>
      </span>
    </>
  )
}
