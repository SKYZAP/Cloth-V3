import type { ReactNode } from 'react'
import clsx from 'clsx'
import { BookOpen, Browser, CaretDown, CaretRight, Check, CheckCircle, Circle, CircleDashed, CircleHalf, CircleNotch, Compass, FileText, GitPullRequest, Hammer, ListChecks, SealCheck, Signpost, Square, type Icon } from '@phosphor-icons/react'
import { Markdown } from '@/components/Markdown'
import type { ItemKind, Progress, WorkRow, WorkStatus } from '@/lib/planItems'
import type { DocIcon } from '@/lib/planFiles'

export const ITEM_ICON: Record<ItemKind, Icon> = { plan: ListChecks, build: Hammer, change: GitPullRequest, spec: FileText }
export const DOC_ICON: Record<DocIcon, Icon> = { spec: FileText, mockup: Browser, decisions: Signpost, glossary: BookOpen, built: SealCheck, design: Compass }

export const ROW = 'flex w-full min-h-11 items-center gap-3 px-3.5 py-2.5 text-left text-body leading-snug'
export const TAP = 'outline-none transition-colors hover:bg-tint/[0.045] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line'

export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section>
      {title && <h3 className="px-1 pb-2 text-ui font-semibold text-muted">{title}</h3>}
      {children}
    </section>
  )
}

export function Rows({ children, ordered }: { children: ReactNode; ordered?: boolean }) {
  const List = ordered ? 'ol' : 'ul'
  return <List className="overflow-hidden rounded-xl border border-line bg-card [&>li+li]:border-t [&>li+li]:border-line">{children}</List>
}

const STATUS: Record<WorkStatus, { label: string; icon: Icon; cls: string }> = {
  done: { label: 'Done', icon: CheckCircle, cls: 'text-ok' },
  doing: { label: 'In progress', icon: CircleHalf, cls: 'text-info' },
  ready: { label: 'Ready to start', icon: Circle, cls: 'text-muted' },
  waiting: { label: 'Waiting', icon: CircleDashed, cls: 'text-dim' }
}

export function StatusIcon({ status, running, waitsFor = [] }: { status: WorkStatus; running?: boolean; waitsFor?: string[] }) {
  const s = STATUS[status]
  const spin = status === 'doing' && running
  const Shape = spin ? CircleNotch : s.icon
  const label = waitsFor.length ? `${s.label} for: ${waitsFor.join(', ')}` : s.label
  return (
    <span role="img" aria-label={label} title={label} className={clsx('flex shrink-0', s.cls)}>
      <Shape size={17} weight={status === 'done' || (status === 'doing' && !spin) ? 'fill' : 'regular'} className={clsx(spin && 'animate-spin')} />
    </span>
  )
}

const SEGMENTS = 12

export function ProgressBar({ done, doing, total }: Progress) {
  return (
    <div role="img" aria-label={`${done} of ${total} done`} className="flex gap-1">
      {total <= SEGMENTS ? (
        Array.from({ length: total }, (_, i) => <span key={i} className={clsx('h-[5px] flex-1 rounded-full transition-colors', i < done ? 'bg-ok' : i < done + doing ? 'bg-info' : 'bg-line-strong')} />)
      ) : (
        <span className="h-[5px] flex-1 overflow-hidden rounded-full bg-line-strong">
          <span className="block h-full rounded-full bg-ok" style={{ width: `${(done / total) * 100}%` }} />
        </span>
      )}
    </div>
  )
}

const ROUND = 2 * Math.PI * 6

export function Ring({ done, total }: { done: number; total: number }) {
  return (
    <span role="img" aria-label={`${done} of ${total} done`} className="flex shrink-0 items-center gap-2 text-ui tabular-nums text-dim">
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" strokeWidth="2.4" aria-hidden="true">
        <circle cx="8" cy="8" r="6" className="stroke-line-strong" />
        <circle cx="8" cy="8" r="6" className="stroke-info" strokeDasharray={`${(ROUND * done) / total} ${ROUND}`} transform="rotate(-90 8 8)" />
      </svg>
      {done}/{total}
    </span>
  )
}

export function Finished() {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-ui text-dim">
      <CheckCircle size={15} weight="fill" className="text-ok" aria-hidden="true" /> Done
    </span>
  )
}

export const Caret = () => <CaretRight size={12} className="shrink-0 text-dim" aria-hidden="true" />

export function Fold({ open, onFlip, head, end, children }: { open: boolean; onFlip(): void; head: ReactNode; end?: ReactNode; children: ReactNode }) {
  return (
    <li className={clsx(open && 'bg-tint/[0.03]')}>
      <button type="button" aria-expanded={open} onClick={onFlip} className={clsx(ROW, TAP)}>
        {head}
        {end}
        <CaretDown size={12} className={clsx('shrink-0 text-dim transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && children}
    </li>
  )
}

export function WorkItem({ row, running, open, onFlip }: { row: WorkRow; running: boolean; open: boolean; onFlip(): void }) {
  const head = (
    <>
      <StatusIcon status={row.status} running={running} waitsFor={row.waitsFor} />
      <span className={clsx('min-w-0 flex-1 text-pretty break-words', row.status === 'done' ? 'text-muted' : 'text-fg', row.status === 'doing' && 'font-semibold')}>{row.title}</span>
    </>
  )
  if (!row.checks.length && !row.body)
    return (
      <li>
        <div className={ROW}>{head}</div>
      </li>
    )
  const met = row.checks.filter((c) => c.met).length
  return (
    <Fold open={open} onFlip={onFlip} head={head} end={row.checks.length > 0 && <span className="shrink-0 text-ui tabular-nums text-dim">{`${met}/${row.checks.length}`}</span>}>
      {row.checks.length ? (
        <ul className="px-3.5 pb-2.5 pl-[43px]">
          {row.checks.map((c, i) => (
            <li key={i} className={clsx('flex gap-2.5 py-1 text-ui', c.met ? 'text-muted' : 'text-fg')}>
              <span role="img" aria-label={c.met ? 'Met' : 'Not met yet'} className="flex shrink-0 pt-0.5">
                {c.met ? <Check size={14} className="text-ok" /> : <Square size={14} className="text-dim" />}
              </span>
              <span className="selectable min-w-0 flex-1 break-words">{c.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        <Prose text={row.body} className="px-3.5 pb-3 pl-[43px]" />
      )}
    </Fold>
  )
}

export function Prose({ text, className }: { text: string; className?: string }) {
  return (
    <div className={clsx('selectable [&_.prose-cloth]:text-body [&_.prose-cloth]:leading-relaxed', className)}>
      <Markdown text={text} />
    </div>
  )
}
