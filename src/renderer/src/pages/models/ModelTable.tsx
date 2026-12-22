import clsx from 'clsx'
import { CaretDown, CaretUp, Star } from '@phosphor-icons/react'
import { contextIsGuess } from '@shared/types'
import { CAP_LABEL, CAP_TONE, ctxLabel, type Row } from './rows'
import { SORT_START, priceCell, providerName, type ModelSort, type SortKey } from './table'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line'
const COLS =
  'grid items-center gap-x-3 pl-3 pr-5 grid-cols-[24px_minmax(0,1fr)_64px] @min-[560px]:grid-cols-[24px_minmax(160px,2.2fr)_minmax(90px,1fr)_64px_72px_72px] @min-[780px]:grid-cols-[24px_minmax(170px,2.2fr)_minmax(112px,1fr)_minmax(168px,1.2fr)_64px_72px_72px]'
const MID = 'hidden @min-[560px]:block'
const WIDE = 'hidden @min-[780px]:block'

const HEADS: { key: SortKey; label: string; className?: string; right?: boolean }[] = [
  { key: 'id', label: 'Model' },
  { key: 'provider', label: 'Provider', className: MID },
  { key: 'caps', label: 'Can do', className: WIDE },
  { key: 'ctx', label: 'Context', className: MID, right: true },
  { key: 'input', label: 'In / 1M', className: MID, right: true },
  { key: 'output', label: 'Out / 1M', right: true }
]

export function ModelTable({ rows, currentKey, starred, live, sort, onSort, onPick, onStar }: { rows: Row[]; currentKey: string | null; starred: Set<string>; live(r: Row): boolean; sort: ModelSort; onSort(s: ModelSort): void; onPick(r: Row): void; onStar(r: Row): void }) {
  return (
    <div role="table" aria-label="Models" aria-rowcount={rows.length + 1}>
      <div role="rowgroup" className="sticky top-0 z-10 border-b border-line bg-panel">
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
      <div role="rowgroup">
        {rows.map((r) => (
          <ModelRow key={r.key} row={r} on={r.key === currentKey} fav={starred.has(r.starKey)} live={live(r)} onPick={() => onPick(r)} onStar={() => onStar(r)} />
        ))}
      </div>
    </div>
  )
}

function ModelRow({ row, on, fav, live, onPick, onStar }: { row: Row; on: boolean; fav: boolean; live: boolean; onPick(): void; onStar(): void }) {
  const guess = !!row.model && contextIsGuess(row.model)
  const ctx = guess ? '?' : ctxLabel(row.ctx)
  const name = providerName(row)
  const off = row.provider && !row.provider.enabled
  return (
    <div
      role="row"
      className={clsx(COLS, 'relative min-h-[52px] @min-[560px]:min-h-[34px] border-b border-line/60 transition-colors [contain-intrinsic-size:auto_34px] [content-visibility:auto]', on ? 'bg-elev-2' : 'hover:bg-elev/60')}
    >
      <span role="cell" className="relative z-[1]">
        <button
          type="button"
          aria-pressed={fav}
          aria-label={`Favourite ${row.id}`}
          title={fav ? 'Remove from favourites' : 'Add to favourites'}
          onClick={onStar}
          className={clsx('grid h-6 w-6 place-items-center rounded', FOCUS, fav ? 'text-crimson' : 'text-dim hover:text-muted')}
        >
          <Star size={14} weight={fav ? 'fill' : 'regular'} />
        </button>
      </span>
      <span role="cell" className="min-w-0">
        <span className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            aria-current={on ? 'true' : undefined}
            title={row.id}
            onClick={onPick}
            className="min-w-0 truncate text-left font-mono text-ui font-medium text-fg after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-crimson-line"
            translate="no"
          >
            {row.id}
          </button>
          {live && <span className="shrink-0 rounded bg-ok/15 px-1.5 py-px text-micro font-medium text-ok">Running</span>}
        </span>
        <span className="block truncate text-caption text-dim @min-[560px]:hidden">
          {name}
          {off && ', off'}
          {!guess && row.ctx ? `, ${ctx} context` : ''}
        </span>
      </span>
      <span role="cell" className={clsx(MID, 'truncate text-ui text-muted')} title={off ? `${name} is turned off` : name}>
        {name}
        {off && <span className="text-dim">, off</span>}
      </span>
      <span role="cell" className={clsx(WIDE, 'truncate')}>
        {row.caps.map((c) => (
          <span key={c} className={clsx('mr-1 rounded px-1.5 py-px text-micro', CAP_TONE[c])}>
            {CAP_LABEL[c]}
          </span>
        ))}
      </span>
      <span role="cell" className={clsx(MID, 'text-right text-ui tabular-nums text-muted')} title={guess ? 'The provider does not report this' : undefined}>
        {ctx}
      </span>
      <span role="cell" className={clsx(MID, 'text-right text-ui tabular-nums text-muted')}>
        {priceCell(row, 'input')}
      </span>
      <span role="cell" className="text-right text-ui tabular-nums text-muted">
        {priceCell(row, 'output')}
      </span>
    </div>
  )
}
