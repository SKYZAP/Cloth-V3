import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Brain, CaretDown, ChatCircle, Image, MagnifyingGlass, SpeakerHigh, Star, Wrench, type Icon } from '@phosphor-icons/react'
import type { FoundOn } from './find'
import { TAG_LABEL, type Tag } from './tags'

const TAG_ICON: Record<Tag, Icon> = { chat: ChatCircle, tools: Wrench, images: Image, thinking: Brain, search: MagnifyingGlass, speech: SpeakerHigh }

export function TagChips({ tags, row = false }: { tags: Tag[]; row?: boolean }) {
  if (!tags.length) return null
  return (
    <ul aria-label="Good for" className={clsx('flex gap-1.5', !row && 'flex-wrap')}>
      {tags.map((t) => {
        const TagIcon = TAG_ICON[t]
        return (
          <li key={t} title={row ? TAG_LABEL[t] : undefined} className={clsx('inline-flex h-[22px] items-center gap-1 rounded-md bg-elev-2 px-2 text-caption font-medium text-muted', row && '@max-[800px]:px-1.5')}>
            <TagIcon size={12} aria-hidden="true" />
            <span className={row ? '@max-[800px]:sr-only' : undefined}>{TAG_LABEL[t]}</span>
          </li>
        )
      })}
    </ul>
  )
}

export const SourceTags = ({ on }: { on: FoundOn[] }) =>
  on.map((s) => (
    <span key={s} className="inline-flex h-[22px] items-center whitespace-nowrap rounded-md border border-line-strong px-1.5 text-caption text-muted">
      {s}
    </span>
  ))

export interface RowView {
  key: string
  name: string
  tags: Tag[]
  tone?: 'ok' | 'busy' | 'bad'
  state: string
  on?: FoundOn[]
  usedFor?: string | null
  starred?: boolean
  percent?: number | null
}

export const ROW_BOX = 'relative grid min-h-[50px] items-center gap-x-4 border-line pl-4 pr-2.5 text-ui transition-colors [&:not(:first-child)]:border-t has-[>h3>button:focus-visible]:ring-2 has-[>h3>button:focus-visible]:ring-inset has-[>h3>button:focus-visible]:ring-crimson-line'
export const rowTone = (selected: boolean) => (selected ? 'bg-crimson-soft shadow-[inset_2px_0_var(--color-crimson-hi)]' : 'hover:bg-card')

export function RowName({ name, selected, starred, onPick }: { name: string; selected: boolean; starred?: boolean; onPick(): void }) {
  return (
    <h3 className="flex min-w-0 items-center gap-2 text-body font-semibold text-fg">
      <button type="button" aria-current={selected ? 'true' : undefined} onClick={onPick} title={name} className="block min-w-0 truncate text-left outline-none after:absolute after:inset-0 after:content-['']" translate="no">
        {name}
      </button>
      {starred && <Star size={13} weight="fill" className="shrink-0 text-warn" aria-label="Favourite" />}
    </h3>
  )
}

export function RowProgress({ name, percent }: { name: string; percent: number | null | undefined }) {
  if (percent === undefined || percent === null) return null
  return (
    <span role="progressbar" aria-label={`Downloading ${name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="absolute inset-x-0 bottom-0 h-[3px] bg-elev-2">
      <span className="block h-full bg-info transition-[width] motion-reduce:transition-none" style={{ width: `${percent}%` }} />
    </span>
  )
}

export function ModelRow({ row, selected, action, onPick }: { row: RowView; selected: boolean; action?: ReactNode; onPick(): void }) {
  return (
    <article
      aria-label={row.name}
      className={clsx(ROW_BOX, rowTone(selected), 'grid-cols-[minmax(0,1fr)_330px_minmax(150px,auto)_104px] @max-[800px]:grid-cols-[minmax(0,1fr)_auto_minmax(84px,auto)_minmax(64px,auto)] @max-[560px]:grid-cols-[minmax(0,1fr)_auto_minmax(64px,auto)] @max-[560px]:gap-x-3')}
    >
      <RowName name={row.name} selected={selected} starred={row.starred} onPick={onPick} />
      <div className="@max-[560px]:hidden">
        <TagChips tags={row.tags} row />
      </div>
      <span className="flex min-w-0 items-center justify-end gap-2">
        {row.on && <SourceTags on={row.on} />}
        <span data-status className={clsx('flex min-w-0 items-center gap-1.5 whitespace-nowrap tabular-nums', row.tone === 'bad' ? 'text-danger-hi' : row.tone === 'ok' ? 'text-ok' : 'text-muted')}>
          {(row.tone === 'ok' || row.tone === 'busy') && <span aria-hidden="true" className={clsx('h-[7px] w-[7px] shrink-0 rounded-full', row.tone === 'ok' ? 'bg-ok' : 'bg-info')} />}
          {row.tone === 'ok' && row.state !== 'Loaded' && <span className="sr-only">Loaded</span>}
          <span className="truncate">{row.state}</span>
        </span>
      </span>
      <span className="flex justify-end text-right">{action ? <span className="relative z-[1]">{action}</span> : row.usedFor && <span className="whitespace-nowrap text-caption font-medium text-crimson-text">{row.usedFor}</span>}</span>
      <RowProgress name={row.name} percent={row.percent} />
    </article>
  )
}

const FIRST = 12
const STEP = 48

export function RowGroup<T extends { key: string }>({ title, icon, items, first = FIRST, render }: { title: string; icon?: ReactNode; items: T[]; first?: number; render(item: T): ReactNode }) {
  const [shown, setShown] = useState(first)
  if (!items.length) return null
  const cut = items.length > shown + 1 ? shown : items.length
  const more = Math.min(items.length - cut, STEP)
  return (
    <section aria-label={title} className="@container grid gap-2">
      <h2 className="flex items-center gap-2 px-0.5 text-body font-semibold text-fg">
        {icon}
        {title}
        <span className="font-normal tabular-nums text-dim">{items.length}</span>
      </h2>
      <div className="overflow-hidden rounded-[12px] border border-line bg-panel">
        {items.slice(0, cut).map(render)}
        {more > 0 && (
          <button
            type="button"
            aria-label={`Show ${more} more from ${title}`}
            onClick={() => setShown(cut + STEP)}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 border-t border-line bg-elev-2 text-ui font-semibold text-fg outline-none transition-colors hover:bg-card focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
          >
            Show {more} more
            <CaretDown size={14} className="text-muted" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  )
}
