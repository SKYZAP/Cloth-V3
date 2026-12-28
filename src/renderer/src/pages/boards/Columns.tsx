import type { Icon } from '@phosphor-icons/react'
import { CheckCircle, CircleNotch, HandPalm, Tray } from '@phosphor-icons/react'
import clsx from 'clsx'
import { CLOTH_LOOK } from '@shared/agent-look'
import type { Agent } from '@shared/types'
import { AgentFace } from '@/components/AgentFace'
import { Button } from '@/components/ui'

export type ColumnId = 'todo' | 'working' | 'you' | 'done'

export interface BoardCard {
  id: string
  title: string
  code?: string
  sub: string
  action?: { label: string; run(): void }
  face?: Agent | 'cloth'
  working?: boolean
  onOpen?(): void
}

export interface ColumnView {
  id: ColumnId
  cards: BoardCard[]
}

export const COLUMN: Record<ColumnId, { title: string; icon: Icon; empty(agent: string): string }> = {
  todo: { title: 'To do', icon: Tray, empty: (agent) => `Add a ticket for ${agent}` },
  working: { title: 'Working', icon: CircleNotch, empty: () => 'Tickets being worked on' },
  you: { title: 'Needs you', icon: HandPalm, empty: () => 'Questions and finished work wait here' },
  done: { title: 'Done', icon: CheckCircle, empty: () => 'Approved tickets' }
}

export function Face({ who, size = 20, working }: { who: Agent | 'cloth'; size?: number; working?: boolean }) {
  const mood = working ? 'working' : 'idle'
  return who === 'cloth' ? <AgentFace look={CLOTH_LOOK} size={size} mood={mood} /> : <AgentFace agent={who} size={size} mood={mood} />
}

function Head({ id, count }: { id: ColumnId; count: number }) {
  const { title, icon: Glyph } = COLUMN[id]
  return (
    <h2 className="flex items-center gap-2 text-ui font-semibold">
      <Glyph size={16} aria-hidden className={id === 'you' && count ? 'text-warn' : 'text-muted'} />
      {title}
      {count > 0 && <span className="font-normal tabular-nums text-dim">{count}</span>}
    </h2>
  )
}

const TITLE = 'text-left font-semibold outline-none [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-[10px] focus-visible:after:ring-2 focus-visible:after:ring-crimson-line'

export function BoardColumns({ columns, agent, searchQuery, onClearSearch }: { columns: ColumnView[]; agent: string; searchQuery?: string; onClearSearch?(): void }) {
  const q = searchQuery?.trim() ?? ''
  if (q && columns.every((c) => !c.cards.length)) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-ui text-dim">No tickets match “{q}”.</p>
        {onClearSearch && <Button size="sm" onClick={onClearSearch}>Clear search</Button>}
      </div>
    )
  }
  return (
    <div className="grid min-h-0 flex-1 auto-cols-[minmax(210px,1fr)] grid-flow-col gap-3 overflow-x-auto px-5 py-4 mobile:auto-cols-[minmax(min(84%,300px),1fr)] mobile:snap-x mobile:snap-mandatory mobile:scroll-px-3 mobile:px-3">
      {columns.map((c) => (
        <section key={c.id} aria-label={COLUMN[c.id].title} className={clsx('flex min-h-0 min-w-0 flex-col rounded-[12px] border mobile:snap-start', c.id === 'you' && c.cards.length ? 'border-warn/35 bg-warn/[0.07]' : 'border-transparent bg-panel')}>
          <div className="px-3.5 pt-3.5 pb-3">
            <Head id={c.id} count={c.cards.length} />
          </div>
          <ul aria-label={`${COLUMN[c.id].title} tickets`} className="grid min-h-0 flex-1 content-start gap-2.5 overflow-y-auto px-3 pt-0.5 pb-3">
            {c.cards.map((card) => (
              <li key={card.id} className={clsx('relative grid gap-2.5 rounded-[10px] border border-line bg-elev p-3 transition-colors', card.onOpen && 'hover:border-line-strong')}>
                {card.onOpen ? (
                  <button type="button" onClick={card.onOpen} className={clsx(TITLE, 'text-body leading-snug')}>{card.title}</button>
                ) : (
                  <span className="text-body leading-snug font-semibold [overflow-wrap:anywhere]">{card.title}</span>
                )}
                <div className="flex min-h-7 min-w-0 items-center gap-2 text-caption text-muted">
                  {card.face && <Face who={card.face} working={card.working} />}
                  <span className="min-w-0 flex-1 truncate" title={card.sub}>{card.sub}</span>
                  {card.action && <Button size="sm" className="relative z-[1]" onClick={card.action.run}>{card.action.label}</Button>}
                </div>
              </li>
            ))}
            {!c.cards.length && <li className="px-1 text-caption text-dim">{COLUMN[c.id].empty(agent)}</li>}
          </ul>
        </section>
      ))}
    </div>
  )
}

export function BoardList({ columns, searchQuery, onClearSearch }: { columns: ColumnView[]; searchQuery?: string; onClearSearch?(): void }) {
  const shown = columns.filter((c) => c.cards.length)
  const q = searchQuery?.trim() ?? ''
  if (!shown.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-ui text-dim">{q ? `No tickets match “${q}”.` : 'No tickets here.'}</p>
        {q && onClearSearch && <Button size="sm" onClick={onClearSearch}>Clear search</Button>}
      </div>
    )
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 mobile:px-3">
      <div className="mx-auto grid max-w-5xl gap-6">
        {shown.map((c) => (
          <section key={c.id} aria-label={COLUMN[c.id].title} className="grid gap-2.5">
            <Head id={c.id} count={c.cards.length} />
            <ul aria-label={`${COLUMN[c.id].title} tickets`} className={clsx('divide-y divide-line overflow-hidden rounded-[12px] border', c.id === 'you' ? 'border-warn/35 bg-warn/[0.07]' : 'border-line bg-panel')}>
              {c.cards.map((card) => (
                <li key={card.id} className={clsx('relative flex min-h-12 items-center gap-3 px-3.5 py-2', card.onOpen && 'hover:bg-tint/[0.03]')}>
                  {card.face ? <Face who={card.face} working={card.working} /> : <span className="w-5" aria-hidden />}
                  {card.code && <span className="w-16 shrink-0 truncate font-mono text-caption text-dim mobile:hidden">{card.code}</span>}
                  <span className="grid min-w-0 flex-1 text-ui">
                    {card.onOpen ? <button type="button" onClick={card.onOpen} className={clsx(TITLE, 'truncate')}>{card.title}</button> : <span className="truncate font-semibold">{card.title}</span>}
                    <span className="hidden truncate text-caption text-muted mobile:block">{card.sub}</span>
                  </span>
                  <span className="max-w-[40%] truncate text-caption text-muted mobile:hidden">{card.sub}</span>
                  {card.action && <Button size="sm" className="relative z-[1]" onClick={card.action.run}>{card.action.label}</Button>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
