import { useState } from 'react'
import { Folder, Kanban, Plus, Trash } from '@phosphor-icons/react'
import type { SampleAction, SampleBoard, SampleColumn, SampleState, SampleTicket } from '@shared/board-sample'
import { api } from '@/lib/api'
import { attempt } from '@/lib/store'
import { Button, Field, Input, Modal, PageHeader, PageTitle, Spinner, Textarea } from '@/components/ui'
import { BoardColumns, type BoardCard } from './Columns'

const COLUMNS: { id: SampleColumn; title: string; empty: string }[] = [
  { id: 'todo', title: 'To do', empty: 'Nothing to start' },
  { id: 'working', title: 'Working', empty: 'No one is working' },
  { id: 'you', title: 'Needs you', empty: 'Nothing is waiting for you' },
  { id: 'done', title: 'Done', empty: 'Finished tickets show here' }
]

const edits = (t: SampleTicket) => t.edits?.length ?? 0
const files = (n: number) => `${n} ${n === 1 ? 'edit' : 'edits'}`

function sampleCard(t: SampleTicket, onOpen: () => void): BoardCard {
  const sub = t.column === 'todo' ? 'Not started' : t.column === 'working' ? (edits(t) ? `Making ${files(edits(t))}` : 'Working on it') : t.column === 'done' ? 'Approved by you' : t.ask === 'answer' ? (t.question ?? 'Has a question') : edits(t) ? `${files(edits(t))} ready` : 'Ready to review'
  return { id: t.id, title: t.title, sub, face: t.column === 'todo' ? undefined : 'cloth', ask: t.column === 'you' ? (t.ask === 'answer' ? 'Answer' : 'Review') : undefined, onOpen }
}

export function SampleView({ board, onState, onUseFolder }: { board: SampleBoard; onState(s: SampleState): void; onUseFolder(): Promise<void> }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const ticket = board.tickets.find((t) => t.id === openId) ?? null
  const play = async (action: SampleAction, close = true) => {
    const next = await attempt(() => api.boards.playSample(action))
    if (next) onState(next)
    if (next && close) setOpenId(null)
    return !!next
  }
  const clear = async () => {
    const next = await attempt(() => api.boards.removeSample())
    if (next) onState(next)
  }
  return (
    <>
      <PageHeader title={<PageTitle>Sample board</PageTitle>} actions={<Button icon={<Plus size={14} />} onClick={() => setAdding(true)}>New ticket</Button>} />
      <div className="mx-5 mt-4 flex flex-wrap items-center gap-3 rounded-[10px] border border-line bg-panel px-4 py-3.5 mobile:mx-3">
        <Kanban size={18} aria-hidden className="shrink-0 text-crimson-text" />
        <div className="min-w-[200px] flex-1">
          <p className="text-ui font-semibold">This is a sample. Try it, then use your own folder.</p>
          <p className="mt-0.5 text-caption text-muted">No agent runs here and no files change. On your own board, Cloth works on a separate copy and asks you before merging.</p>
        </div>
        <Button variant="ghost" onClick={() => void clear()}>Clear sample</Button>
        <Button variant="primary" icon={<Folder size={14} />} onClick={() => void onUseFolder()}>Use my folder</Button>
      </div>
      <BoardColumns columns={COLUMNS.map((c) => ({ ...c, cards: board.tickets.filter((t) => t.column === c.id).map((t) => sampleCard(t, () => setOpenId(t.id))) }))} />
      {ticket && <SampleTicketModal ticket={ticket} onClose={() => setOpenId(null)} onPlay={(a) => void play(a)} />}
      {adding && <AddSample onClose={() => setAdding(false)} onAdd={async (title, goal) => { if (await play({ type: 'add', title, goal })) setAdding(false) }} />}
    </>
  )
}

function SampleTicketModal({ ticket: t, onClose, onPlay }: { ticket: SampleTicket; onClose(): void; onPlay(a: SampleAction): void }) {
  const showEdits = t.column === 'done' || t.ask === 'review'
  const footer =
    t.column === 'todo' ? (
      <Button variant="primary" onClick={() => onPlay({ type: 'start', id: t.id })}>Hand to agents</Button>
    ) : t.ask === 'review' ? (
      <>
        <Button onClick={() => onPlay({ type: 'sendBack', id: t.id })}>Send back</Button>
        <Button variant="primary" onClick={() => onPlay({ type: 'approve', id: t.id })}>Approve</Button>
      </>
    ) : t.ask === 'answer' ? undefined : (
      <Button onClick={onClose}>Close</Button>
    )
  return (
    <Modal open onClose={onClose} title={t.title} width={520} footer={<><Button variant="ghost" className="mr-auto" icon={<Trash size={14} />} onClick={() => onPlay({ type: 'delete', id: t.id })}>Delete</Button>{footer}</>}>
      <div className="grid gap-4 text-ui">
        <p className="text-caption text-muted">Sample ticket</p>
        {t.goal && (
          <div>
            <h3 className="text-caption text-muted">Goal</h3>
            <p className="mt-0.5">{t.goal}</p>
          </div>
        )}
        {t.answer && <p className="text-muted">You answered: <span className="text-fg">{t.answer}</span></p>}
        {t.column === 'working' && <p className="flex items-center gap-2 text-muted"><Spinner />Working. It moves to Needs you when it is ready.</p>}
        {t.ask === 'answer' && (
          <div role="group" aria-label={t.question} className="grid gap-2">
            <h3 className="font-semibold">{t.question}</h3>
            <div className="flex flex-wrap gap-2">{t.choices?.map((c) => <Button key={c} onClick={() => onPlay({ type: 'answer', id: t.id, choice: c })}>{c}</Button>)}</div>
          </div>
        )}
        {showEdits && (t.edits?.length ? (
          <div className="grid gap-2">
            {t.edits.map((e) => (
              <div key={e.file} className="overflow-hidden rounded-[10px] border border-line">
                <div className="border-b border-line px-3 py-1.5 font-mono text-caption text-muted">{e.file}</div>
                <pre className="overflow-x-auto px-3 py-2 font-mono text-caption leading-relaxed"><span className="block text-danger-hi">- {e.before}</span><span className="block text-ok">+ {e.after}</span></pre>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-muted">On your own board, the changed files show here for you to read.</p>
        ))}
      </div>
    </Modal>
  )
}

function AddSample({ onClose, onAdd }: { onClose(): void; onAdd(title: string, goal: string): Promise<void> }) {
  const [title, setTitle] = useState('')
  const [goal, setGoal] = useState('')
  return (
    <Modal open onClose={onClose} title="New sample ticket" width={480} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!title.trim()} onClick={() => void onAdd(title, goal)}>Create ticket</Button></>}>
      <div className="grid gap-3.5">
        <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus placeholder="Add a search box…" /></Field>
        <Field label="Goal" hint="What should be true when it’s done."><Textarea rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}
