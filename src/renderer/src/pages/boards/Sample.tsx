import { useState } from 'react'
import { MagnifyingGlass, Rows, Trash } from '@phosphor-icons/react'
import type { SampleAction, SampleBoard, SampleState, SampleTicket } from '@shared/board-sample'
import { plural } from '@shared/text'
import { api } from '@/lib/api'
import { useBackHandler } from '@/lib/back'
import { attempt } from '@/lib/store'
import { Inspector } from '@/components/Inspector'
import { Button, IconButton, Spinner } from '@/components/ui'
import { BoardColumns, BoardList, Face, type BoardCard } from './Columns'
import { BoardHeader } from './Header'
import { NewTicketModal } from './NewTicket'
import { ChangeList, DrawerHead, pickClass, Section, SpecView } from './parts'

const sub = (t: SampleTicket) => (t.column === 'todo' ? 'Not started' : t.column === 'working' ? 'Step 3 of 5, build' : t.column === 'done' ? 'Approved by you' : t.ask === 'answer' ? 'Has a question' : `${plural(Math.max(1, t.edits?.length ?? 0), 'change')} ready`)

export function SampleView({ board, onState, onOwn }: { board: SampleBoard; onState(s: SampleState): void; onOwn(): void }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [list, setList] = useState(false)
  const [query, setQuery] = useState<string | null>(null)
  const ticket = board.tickets.find((t) => t.id === openId) ?? null
  const close = () => setOpenId(null)
  useBackHandler(!!ticket, close)
  const play = async (action: SampleAction) => {
    const next = await attempt(() => api.boards.playSample(action))
    if (next) onState(next)
    if (next) close()
    return !!next
  }
  const card = (t: SampleTicket): BoardCard => ({
    id: t.id,
    title: t.title,
    sub: sub(t),
    face: t.column === 'todo' ? undefined : 'cloth',
    working: t.column === 'working',
    action: t.column === 'todo' ? { label: 'Start', run: () => void play({ type: 'start', id: t.id }) } : t.column === 'you' ? { label: t.ask === 'answer' ? 'Answer' : 'Review', run: () => setOpenId(t.id) } : undefined,
    onOpen: () => setOpenId(t.id)
  })
  const q = (query ?? '').trim().toLowerCase()
  const columns = (['todo', 'working', 'you', 'done'] as const).map((id) => ({ id, cards: board.tickets.filter((t) => t.column === id && t.title.toLowerCase().includes(q)).map(card) }))
  return (
    <div className="relative flex h-full flex-col">
      <BoardHeader title="Sample board" beside={<Button size="sm" onClick={onOwn}>Use my own code</Button>} query={query} onQuery={setQuery} onNew={() => setAdding(true)}>
        <IconButton aria-label="Search tickets" title="Search tickets" active={query !== null} onClick={() => setQuery(query === null ? '' : null)}><MagnifyingGlass size={16} /></IconButton>
        <IconButton aria-label="Show as a list" title="Show as a list" aria-pressed={list} active={list} onClick={() => setList(!list)}><Rows size={16} /></IconButton>
      </BoardHeader>
      {list ? <BoardList columns={columns} /> : <BoardColumns columns={columns} agent="Cloth" />}
      <Inspector open={!!ticket} label={ticket?.title ?? 'Ticket'} onClose={close} width={580}>
        {ticket && <SampleTicketBody ticket={ticket} onClose={close} onPlay={(a) => void play(a)} />}
      </Inspector>
      {adding && <NewTicketModal name="the sample board" onClose={() => setAdding(false)} onCreate={async ({ title, goal }) => play({ type: 'add', title, goal })} />}
    </div>
  )
}

function SampleTicketBody({ ticket: t, onClose, onPlay }: { ticket: SampleTicket; onClose(): void; onPlay(a: SampleAction): void }) {
  const showEdits = t.column === 'done' || t.ask === 'review'
  const changes = (t.edits ?? []).map((e) => ({ path: e.file, status: 'changed' as const, added: 1, removed: 1, diff: `@@ -1 +1 @@\n-${e.before}\n+${e.after}` }))
  return (
    <>
      <DrawerHead title={t.title} onClose={onClose} actions={<IconButton aria-label="Delete ticket" title="Delete ticket" onClick={() => onPlay({ type: 'delete', id: t.id })}><Trash size={15} /></IconButton>}>
        <div className="mt-1.5 flex items-center gap-2 text-ui text-muted">
          {t.column !== 'todo' && <Face who="cloth" size={22} working={t.column === 'working'} />}
          {sub(t)}
        </div>
      </DrawerHead>
      <div className="grid min-h-0 flex-1 grid-cols-1 content-start gap-5 overflow-y-auto px-5 py-4 text-ui [overflow-wrap:anywhere]">
        {t.ask === 'answer' && (
          <div role="group" aria-label={t.question} className="grid grid-cols-1 gap-2">
            <h3 className="mb-1 text-body font-semibold">{t.question}</h3>
            {t.choices?.map((c) => <button key={c} type="button" className={pickClass(false)} onClick={() => onPlay({ type: 'answer', id: t.id, choice: c })}>{c}</button>)}
          </div>
        )}
        {t.column === 'working' && <p className="flex items-center gap-2 text-muted"><Spinner />It moves to Needs you when it is ready.</p>}
        {showEdits && <Section label="Changes">{changes.length ? <ChangeList changes={changes} /> : <p className="text-muted">On your own board, the changed files show here.</p>}</Section>}
        {t.goal && <Section label="Goal"><p className="text-muted">{t.goal}</p></Section>}
        {t.answer && <Section label="What you said"><p className="text-muted">{t.answer}</p></Section>}
        {t.spec && t.column !== 'todo' && <Section label="Spec"><SpecView docs={{ spec: t.spec.criteria.map((c) => `- ${c}`).join('\n'), diagram: t.spec.diagram, built: null }} /></Section>}
      </div>
      {(t.column === 'todo' || t.ask === 'review') && (
        <div className="flex shrink-0 gap-2 border-t border-line px-5 py-3.5">
          {t.column === 'todo' ? (
            <Button variant="primary" className="h-9 flex-1" onClick={() => onPlay({ type: 'start', id: t.id })}>Start</Button>
          ) : (
            <>
              <Button className="h-9 flex-1" onClick={() => onPlay({ type: 'sendBack', id: t.id })}>Send back</Button>
              <Button variant="primary" className="h-9 flex-1" onClick={() => onPlay({ type: 'approve', id: t.id })}>Approve</Button>
            </>
          )}
        </div>
      )}
    </>
  )
}
