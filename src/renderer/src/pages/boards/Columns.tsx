import { type ReactNode } from 'react'
import clsx from 'clsx'
import { askWord, boardColumn, type BoardOverview, type BoardTicket, type DoneTicket } from '@shared/boards'
import { CLOTH_LOOK } from '@shared/agent-look'
import type { Agent } from '@shared/types'
import { timeAgo } from '@/lib/format'
import { AgentFace } from '@/components/AgentFace'

export interface BoardCard {
  id: string
  title: string
  code?: string
  sub: string
  ask?: string
  face?: Agent | 'cloth'
  active?: boolean
  onOpen?(): void
}

export interface ColumnView {
  id: string
  title: string
  empty: string
  cards: BoardCard[]
}

export function BoardColumns({ columns }: { columns: ColumnView[] }) {
  return (
    <div className="grid min-h-0 flex-1 auto-cols-[minmax(220px,1fr)] grid-flow-col gap-3 overflow-x-auto px-5 py-4 mobile:auto-cols-[82%] mobile:snap-x mobile:snap-mandatory mobile:px-3">
      {columns.map((c) => (
        <section key={c.id} aria-label={c.title} className="flex min-h-0 min-w-0 flex-col rounded-[10px] bg-panel mobile:snap-start">
          <h2 className="flex items-center gap-2 px-3 pt-3 pb-2.5 text-ui font-semibold">
            {c.title}
            <span className="text-caption font-medium tabular-nums text-muted">{c.cards.length}</span>
          </h2>
          <ul aria-label={`${c.title} tickets`} className="grid min-h-0 flex-1 content-start gap-2.5 overflow-y-auto px-3 pt-0.5 pb-3">
            {c.cards.length ? c.cards.map((card) => <li key={card.id}><Card card={card} /></li>) : <li className="px-1 text-caption text-dim">{c.empty}</li>}
          </ul>
        </section>
      ))}
    </div>
  )
}

const SHELL = 'grid w-full gap-2 rounded-[10px] border bg-elev px-3 py-2.5 text-left'

function Card({ card }: { card: BoardCard }) {
  const body: ReactNode = (
    <>
      <span className="text-ui font-semibold [overflow-wrap:anywhere]">{card.title}</span>
      <span className="flex min-w-0 items-center gap-2 text-caption text-muted">
        {card.face && (card.face === 'cloth' ? <AgentFace look={CLOTH_LOOK} size={20} /> : <AgentFace agent={card.face} size={20} />)}
        <span className="min-w-0 flex-1 truncate" title={card.sub}>{card.sub}</span>
        {card.ask ? <span className="shrink-0 font-medium text-warn">{card.ask}</span> : card.code ? <span className="shrink-0 font-mono text-dim">{card.code}</span> : null}
      </span>
    </>
  )
  if (!card.onOpen) return <div className={clsx(SHELL, 'border-line')}>{body}</div>
  return (
    <button type="button" onClick={card.onOpen} aria-current={card.active ? 'true' : undefined} className={clsx(SHELL, 'outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line', card.active ? 'border-crimson-line' : 'border-line hover:border-line-strong')}>
      {body}
    </button>
  )
}

function ticketSub(t: BoardTicket, stage: string): string {
  const p = t.pipeline
  if (!p) return t.linkedPr ? `PR #${t.linkedPr.number}${t.linkedPr.checks === 'fail' ? ', checks failed' : ''}` : t.stage === 'new' ? 'Not started' : t.stateName || stage
  if (p.status === 'running') return p.activity || (p.stage === 'pr' ? `PR #${p.pr?.number ?? ''} open` : stage)
  if (p.status === 'queued') return 'Waiting for its turn'
  if (p.stage === 'pr' && p.status === 'needsYou') return p.pr ? `PR #${p.pr.number}${p.pr.checks === 'fail' ? ', checks failed' : ''}` : p.files ? `${p.files} ${p.files === 1 ? 'edit' : 'edits'} ready` : 'Ready to apply'
  return p.note || (p.status === 'paused' ? 'Paused' : p.status === 'error' ? 'Stopped' : 'Waiting for you')
}

const DONE_WORD: Record<DoneTicket['how'], string> = { merged: 'Merged', applied: 'Applied', done: 'Done' }

export function boardViews({ overview, tickets, showDone, agents, selected, stageText, onOpen, onOpenUrl }: { overview: BoardOverview; tickets: BoardTicket[]; showDone: DoneTicket[]; agents: Agent[]; selected: string | null; stageText(t: BoardTicket): string; onOpen(id: string): void; onOpenUrl(url: string): void }): ColumnView[] {
  const worker = (id: string | null | undefined) => agents.find((a) => a.id === id) ?? ('cloth' as const)
  const card = (t: BoardTicket): BoardCard => {
    const p = t.pipeline
    const who = p ? (p.stage === 'req' ? p.agents.planner : p.stage === 'rev' ? p.agents.reviewer : p.agents.implementer) : null
    return { id: t.id, title: t.title, code: t.key, sub: ticketSub(t, stageText(t)), ask: boardColumn(t) === 'you' ? askWord(t) : undefined, face: p ? worker(who) : undefined, active: t.id === selected, onOpen: () => onOpen(t.id) }
  }
  const of = (c: ReturnType<typeof boardColumn>) => tickets.filter((t) => boardColumn(t) === c).map(card)
  return [
    { id: 'todo', title: 'To do', empty: 'Nothing to start', cards: of('todo') },
    { id: 'working', title: 'Working', empty: 'No one is working', cards: of('working') },
    { id: 'you', title: 'Needs you', empty: 'Nothing is waiting for you', cards: of('you') },
    {
      id: 'done',
      title: 'Done',
      empty: overview.tickets.length ? 'Nothing finished yet' : 'Finished tickets show here',
      cards: showDone.map((d) => ({ id: d.id, title: d.title, code: d.key, sub: d.at ? `${DONE_WORD[d.how]} ${timeAgo(d.at)}` : DONE_WORD[d.how], face: d.how === 'done' ? undefined : worker(d.agent), onOpen: d.url ? () => onOpenUrl(d.url) : undefined }))
    }
  ]
}
