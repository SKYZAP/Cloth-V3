import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { CaretDown, X } from '@phosphor-icons/react'
import { type TicketChange, type TicketDocs } from '@shared/boards'
import { isSpecPath } from '@shared/spec-doc'
import type { QuestionRound } from '@shared/types'
import { DiffStat, DiffView } from '@/components/DiffView'
import { Diagram } from '@/components/Diagram'
import { Markdown } from '@/components/Markdown'
import { useWindowKey } from '@/lib/hooks'
import { Button, IconButton, Input, Textarea } from '@/components/ui'

export function DrawerHead({ title, onClose, children, actions }: { title: string; onClose(): void; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="shrink-0 border-b border-line pt-2.5 pr-3 pb-3 pl-5">
      <div className="flex items-start gap-1 pr-[max(0px,calc(var(--window-controls)-12px))]">
        <h2 className="min-w-0 flex-1 pt-0.5 text-section leading-snug font-semibold [overflow-wrap:anywhere]">{title}</h2>
        {actions}
        <IconButton aria-label="Close" title="Close (Esc)" onClick={onClose}><X size={16} /></IconButton>
      </div>
      {children}
    </div>
  )
}

export function Section({ label, children, aside }: { label: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="grid grid-cols-1 gap-2">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 className="text-ui font-semibold">{label}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

export function Fold({ label, sub, open, children }: { label: ReactNode; sub?: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group/fold rounded-[10px] border border-line bg-card">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2.5 rounded-[10px] px-3 py-2 text-ui outline-none select-none focus-visible:ring-2 focus-visible:ring-crimson-line [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
        {sub}
        <CaretDown size={12} aria-hidden className="shrink-0 text-dim transition-transform group-open/fold:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="border-t border-line px-3 py-3">{children}</div>
    </details>
  )
}

export function StepBar({ step, steps, live }: { step: number; steps: string[]; live: boolean }) {
  return (
    <div role="group" aria-label={`Step ${step} of ${steps.length}: ${steps[step - 1]}`} className="mt-3 grid auto-cols-fr grid-flow-col gap-1.5">
      {steps.map((name, i) => (
        <div key={name} className="grid gap-1.5">
          <span className={clsx('h-1 rounded-full', i + 1 < step ? 'bg-ok' : i + 1 === step ? (live ? 'animate-pulse bg-crimson motion-reduce:animate-none' : 'bg-crimson') : 'bg-line-strong')} />
          <span className={clsx('truncate text-micro', i + 1 === step ? 'font-medium text-fg' : 'text-dim')}>{name}</span>
        </div>
      ))}
    </div>
  )
}

const PICK = 'flex w-full items-start gap-3 rounded-[10px] border px-3.5 py-3 text-left text-ui outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line'
export const pickClass = (on: boolean) => clsx(PICK, on ? 'border-crimson-line bg-crimson-soft' : 'border-line bg-card hover:border-line-strong')

function Radio({ on }: { on: boolean }) {
  return <span aria-hidden className={clsx('mt-0.5 h-4 w-4 shrink-0 rounded-full border', on ? 'border-[5px] border-crimson bg-white' : 'border-line-strong')} />
}

export function Questions({ round, onSend }: { round: QuestionRound; onSend(answers: (string | null)[]): Promise<void> }) {
  const [own, setOwn] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const blank = round.questions.some((_, i) => own[i] !== undefined && !own[i].trim())
  const send = async () => {
    setBusy(true)
    await onSend(round.questions.map((_, i) => own[i]?.trim() || null))
    setBusy(false)
  }
  return (
    <div className="grid grid-cols-1 gap-6">
      {round.questions.map((q, i) => {
        const other = own[i] !== undefined
        return (
          <fieldset key={i} className="grid min-w-0 gap-2">
            <legend className="mb-2 text-body font-semibold [overflow-wrap:anywhere]">{q.title}</legend>
            {q.context && <p className="mb-1 text-ui text-muted [overflow-wrap:anywhere]">{q.context}</p>}
            <button type="button" role="radio" aria-checked={!other} className={pickClass(!other)} onClick={() => setOwn(({ [i]: _drop, ...rest }) => rest)}>
              <Radio on={!other} />
              <span className="min-w-0 [overflow-wrap:anywhere]">{q.recommendation}</span>
            </button>
            <button type="button" role="radio" aria-checked={other} className={pickClass(other)} onClick={() => setOwn((o) => ({ ...o, [i]: o[i] ?? '' }))}>
              <Radio on={other} />
              Something else
            </button>
            {other && <Input autoFocus aria-label={`Your answer: ${q.title}`} value={own[i]} onChange={(e) => setOwn((o) => ({ ...o, [i]: e.target.value }))} />}
          </fieldset>
        )
      })}
      <Button variant="primary" className="h-9 justify-self-end px-5" loading={busy} disabled={blank} onClick={() => void send()}>{round.questions.length > 1 ? 'Send answers' : 'Send answer'}</Button>
    </div>
  )
}

export function NoteForm({ label, start = '', action, onCancel, onSend }: { label: string; start?: string; action: string; onCancel(): void; onSend(note: string): Promise<void> }) {
  const [note, setNote] = useState(start)
  const [busy, setBusy] = useState(false)
  useWindowKey(
    (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="alertdialog"]')) return
      e.preventDefault()
      e.stopPropagation()
      onCancel()
    },
    [onCancel],
    true
  )
  return (
    <form
      className="grid w-full gap-2.5"
      onSubmit={(e) => {
        e.preventDefault()
        setBusy(true)
        void onSend(note).finally(() => setBusy(false))
      }}
    >
      <label className="grid gap-1.5 text-ui font-medium">
        {label}
        <Textarea rows={start ? 5 : 3} value={note} autoFocus onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel} type="button">Cancel</Button>
        <Button variant="primary" type="submit" loading={busy} disabled={!note.trim()}>{action}</Button>
      </div>
    </form>
  )
}

const NO_HEAD = /^#\s+.*\r?\n/
const STATE_PART = /^#{2,6}\s*state machine[^\n]*\n[\s\S]*?(?=^#{1,6}\s|(?![\s\S]))/im

export function SpecView({ docs }: { docs: TicketDocs }) {
  const text = (docs.spec ?? '').replace(NO_HEAD, '')
  return (
    <div className="grid grid-cols-1 gap-5">
      {docs.diagram && (
        <Section label="States">
          <div className="[&_.diagram]:my-0"><Diagram source={docs.diagram} /></div>
        </Section>
      )}
      <div className="text-ui [&_.markdown>*:first-child]:mt-0"><Markdown text={docs.diagram ? text.replace(STATE_PART, '') : text} /></div>
      {docs.built && (
        <Fold label="What was built">
          <div className="text-ui"><Markdown text={docs.built.replace(NO_HEAD, '')} /></div>
        </Fold>
      )}
    </div>
  )
}

const WORD: Record<TicketChange['status'], string | null> = { added: 'New', removed: 'Deleted', changed: null }

export function ChangeList({ changes }: { changes: TicketChange[] }) {
  return (
    <ul className="grid grid-cols-1 gap-2.5">
      {changes.map((c, i) => (
        <li key={c.path}>
          <Fold
            open={i < 5 && !isSpecPath(c.path)}
            label={<span className="font-mono text-caption" title={c.path}>{c.path}</span>}
            sub={<span className="flex shrink-0 items-center gap-2 text-caption text-dim">{WORD[c.status]}<DiffStat added={c.added} removed={c.removed} /></span>}
          >
            <div className="-mx-3 -my-3 overflow-hidden rounded-b-[10px]">{c.diff.trim() ? <DiffView diff={c.diff} filePath={c.path} maxHeight={null} /> : <p className="px-3 py-3 text-caption text-dim">No text to compare.</p>}</div>
          </Fold>
        </li>
      ))}
    </ul>
  )
}
