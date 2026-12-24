import clsx from 'clsx'
import { CaretDown, CaretUp, Star } from '@phosphor-icons/react'
import { contextIsGuess } from '@shared/types'
import { Button } from '@/components/ui'
import { CAP_LABEL, ctxLabel, type Row } from './rows'
import { SORT_START, costCell, runsOn, type ModelSort, type RowStatus, type SortKey } from './table'
import { Here, aboutWords, gb } from './words'

const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-crimson-line'
const COLS =
  'grid items-center gap-x-4 pl-3 pr-4 grid-cols-[24px_minmax(0,1fr)_auto] @min-[620px]:grid-cols-[24px_minmax(150px,2fr)_minmax(110px,1.2fr)_minmax(90px,1fr)_120px] @min-[900px]:grid-cols-[24px_minmax(170px,2fr)_minmax(110px,1.1fr)_minmax(170px,1.5fr)_84px_minmax(120px,1fr)_120px]'
const MID = 'hidden @min-[620px]:block'
const WIDE = 'hidden @min-[900px]:block'

const HEADS: { key: SortKey; label: string; className?: string; right?: boolean }[] = [
  { key: 'id', label: 'Model' },
  { key: 'where', label: 'Runs on', className: MID },
  { key: 'caps', label: 'Can do', className: WIDE },
  { key: 'ctx', label: 'Remembers', className: WIDE, right: true },
  { key: 'cost', label: 'Cost', className: MID, right: true },
  { key: 'status', label: 'Status', right: true }
]

const TONE: Record<RowStatus['kind'], string> = { use: 'text-ok', ready: 'text-fg', busy: 'text-info', off: 'text-dim', download: 'text-fg', big: 'text-warn', none: 'text-dim' }

export interface TableProps {
  rows: Row[]
  currentKey: string | null
  starred: Set<string>
  status(r: Row): RowStatus
  sort: ModelSort
  busy: string | null
  onSort(s: ModelSort): void
  onPick(r: Row): void
  onStar(r: Row): void
  onDownload(r: Row): void
}

export function ModelTable({ rows, currentKey, starred, status, sort, busy, onSort, onPick, onStar, onDownload }: TableProps) {
  return (
    <div role="table" aria-label="Models" aria-rowcount={rows.length + 1} className="overflow-hidden rounded-[12px] border border-line bg-panel">
      <div role="rowgroup" className="border-b border-line">
        <div role="row" className={clsx(COLS, 'h-9')}>
          <span role="columnheader">
            <span className="sr-only">Favourite</span>
          </span>
          {HEADS.map((h) => {
            const on = sort.key === h.key
            const Caret = sort.dir === 1 ? CaretUp : CaretDown
            return (
              <span key={h.key} role="columnheader" aria-sort={on ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} className={clsx(h.className, h.right && 'text-right')}>
                <button
                  type="button"
                  onClick={() => onSort({ key: h.key, dir: on ? (sort.dir === 1 ? -1 : 1) : SORT_START[h.key] })}
                  className={clsx('inline-flex items-center gap-1 whitespace-nowrap rounded py-1 text-caption transition-colors hover:text-fg', on ? 'text-fg' : 'text-dim', FOCUS)}
                >
                  {h.label}
                  {on && <Caret size={10} aria-hidden="true" />}
                </button>
              </span>
            )
          })}
        </div>
      </div>
      <div role="rowgroup" className="divide-y divide-line">
        {rows.map((r) => (
          <ModelRow key={r.key} row={r} on={r.key === currentKey} fav={starred.has(r.starKey)} status={status(r)} busy={busy === r.key} onPick={() => onPick(r)} onStar={() => onStar(r)} onDownload={() => onDownload(r)} />
        ))}
      </div>
    </div>
  )
}

function ModelRow({ row, on, fav, status, busy, onPick, onStar, onDownload }: { row: Row; on: boolean; fav: boolean; status: RowStatus; busy: boolean; onPick(): void; onStar(): void; onDownload(): void }) {
  const known = row.ctx && !(row.model && contextIsGuess(row.model)) && !row.model?.image ? row.ctx : null
  const where = runsOn(row, Here)
  const size = row.choice?.downloadGB ? gb(row.choice.downloadGB) : null
  return (
    <div role="row" className={clsx(COLS, 'relative min-h-[52px] transition-colors [contain-intrinsic-size:auto_52px] [content-visibility:auto] @min-[620px]:min-h-[43px]', on ? 'bg-tint/[0.08]' : 'hover:bg-tint/[0.04]')}>
      <span role="cell" className="relative z-[1]">
        {row.starKey && (
          <button
            type="button"
            aria-pressed={fav}
            aria-label={`Favourite ${row.name}`}
            title={fav ? 'Remove from favourites' : 'Add to favourites'}
            onClick={onStar}
            className={clsx('grid h-6 w-6 place-items-center rounded', FOCUS, fav ? 'text-crimson' : 'text-dim hover:text-muted')}
          >
            <Star size={14} weight={fav ? 'fill' : 'regular'} />
          </button>
        )}
      </span>
      <span role="cell" className="min-w-0 py-1.5">
        <button
          type="button"
          aria-current={on ? 'true' : undefined}
          title={row.id}
          onClick={onPick}
          className="block max-w-full truncate text-left text-ui font-medium text-fg outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-crimson-line"
          translate="no"
        >
          {row.name}
        </button>
        <span className="block truncate text-caption text-dim @min-[620px]:hidden">{[where, costCell(row)].filter(Boolean).join(', ')}</span>
      </span>
      <span role="cell" className={clsx(MID, 'truncate text-ui text-muted')} title={where}>
        {where}
      </span>
      <span role="cell" className={clsx(WIDE, 'truncate')}>
        {row.caps.map((c) => (
          <span key={c} className="mr-1.5 inline-block rounded-md bg-elev-2 px-2 py-0.5 text-caption text-fg">
            {CAP_LABEL[c]}
          </span>
        ))}
      </span>
      <span role="cell" className={clsx(WIDE, 'text-right text-ui tabular-nums text-muted')} title={known ? `About ${aboutWords(known)} words` : 'Not reported'}>
        {ctxLabel(known)}
      </span>
      <span role="cell" className={clsx(MID, 'relative text-right text-ui tabular-nums text-muted')}>
        {costCell(row) ?? (
          <button type="button" aria-label={`Set the price of ${row.name}`} onClick={onPick} className={clsx('z-[1] rounded text-muted hover:text-fg', FOCUS)}>
            Set price
          </button>
        )}
      </span>
      <span role="cell" className={clsx('text-right text-ui tabular-nums', TONE[status.kind])} title={status.kind === 'big' && row.choice ? `Needs about ${gb(row.choice.needGB)} of memory` : undefined}>
        {status.kind === 'download' ? (
          <Button size="sm" className="relative z-[1]" loading={busy} aria-label={`Download ${row.name}, ${size}`} onClick={onDownload}>
            Download {size}
          </Button>
        ) : (
          status.label
        )}
      </span>
    </div>
  )
}
