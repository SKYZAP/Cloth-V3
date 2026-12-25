import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Brain, CaretDown, ChatCircle, Image, MagnifyingGlass, SpeakerHigh, Star, Wrench, type Icon } from '@phosphor-icons/react'
import type { FoundOn } from './find'
import { TAG_LABEL, type Tag } from './tags'

const TAG_ICON: Record<Tag, Icon> = { chat: ChatCircle, tools: Wrench, images: Image, thinking: Brain, search: MagnifyingGlass, speech: SpeakerHigh }

export function TagChips({ tags }: { tags: Tag[] }) {
  if (!tags.length) return null
  return (
    <ul aria-label="Good for" className="flex flex-wrap gap-1.5">
      {tags.map((t) => {
        const TagIcon = TAG_ICON[t]
        return (
          <li key={t} className="inline-flex h-[22px] items-center gap-1 rounded-md bg-elev-2 px-2 text-caption font-medium text-muted">
            <TagIcon size={12} aria-hidden="true" />
            {TAG_LABEL[t]}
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

export interface CardView {
  key: string
  name: string
  tags: Tag[]
  tone?: 'ok' | 'busy' | 'bad' | 'off'
  state: string
  on?: FoundOn[]
  usedFor?: string | null
  starred?: boolean
  percent?: number | null
}

export function ModelCard({ card, selected, action, onPick }: { card: CardView; selected: boolean; action?: ReactNode; onPick(): void }) {
  return (
    <article
      aria-label={card.name}
      className={clsx(
        'relative flex min-w-0 flex-col gap-3 rounded-[12px] border p-3.5 transition-colors has-[>h3>button:focus-visible]:ring-2 has-[>h3>button:focus-visible]:ring-crimson-line',
        selected ? 'border-crimson-hi bg-crimson-soft' : 'border-line bg-panel hover:border-line-strong hover:bg-card'
      )}
    >
      <h3 className="flex min-w-0 items-center gap-1.5 text-section font-semibold text-fg">
        <button type="button" aria-current={selected ? 'true' : undefined} onClick={onPick} title={card.name} className="block min-w-0 flex-1 truncate text-left outline-none after:absolute after:inset-0 after:rounded-[12px] after:content-['']" translate="no">
          {card.name}
        </button>
        {card.starred && <Star size={13} weight="fill" className="shrink-0 text-warn" aria-label="Favourite" />}
      </h3>
      <TagChips tags={card.tags} />
      <div className="mt-auto flex min-h-7 items-center gap-2 text-caption">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <span data-status className={clsx('flex items-center gap-1.5 tabular-nums', card.tone === 'bad' ? 'text-danger-hi' : card.tone === 'ok' ? 'text-fg' : 'text-muted')}>
            {(card.tone === 'ok' || card.tone === 'busy') && <span aria-hidden="true" className={clsx('h-[7px] w-[7px] shrink-0 rounded-full', card.tone === 'ok' ? 'bg-ok' : 'bg-info')} />}
            {card.state}
          </span>
          {card.on && <SourceTags on={card.on} />}
        </span>
        {card.usedFor && <span className="shrink-0 font-medium text-crimson-text">{card.usedFor}</span>}
        {action && <span className="relative z-[1] shrink-0">{action}</span>}
      </div>
      {card.percent !== undefined && card.percent !== null && (
        <span role="progressbar" aria-label={`Downloading ${card.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={card.percent} className="absolute inset-x-3.5 bottom-1.5 h-[3px] overflow-hidden rounded-full bg-elev-2">
          <span className="block h-full bg-info transition-[width] motion-reduce:transition-none" style={{ width: `${card.percent}%` }} />
        </span>
      )}
    </article>
  )
}

const FIRST = 12
const STEP = 48

export function CardGroup<T extends { key: string }>({ title, icon, items, first = FIRST, render }: { title: string; icon?: ReactNode; items: T[]; first?: number; render(item: T): ReactNode }) {
  const [shown, setShown] = useState(first)
  if (!items.length) return null
  const cut = items.length > shown ? shown - 1 : items.length
  const left = items.length - cut
  return (
    <section aria-label={title} className="grid gap-2.5">
      <h2 className="flex items-center gap-2 text-body font-semibold text-fg">
        {icon}
        {title}
        <span className="font-normal tabular-nums text-dim">{items.length}</span>
      </h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(280px,100%),1fr))] gap-2.5">
        {items.slice(0, cut).map(render)}
        {left > 0 && (
          <button
            type="button"
            aria-label={`Show ${Math.min(left, STEP)} more from ${title}`}
            onClick={() => setShown(cut + Math.min(left, STEP) + (left > STEP ? 1 : 0))}
            className="flex min-h-[112px] items-center justify-center gap-2 rounded-[12px] border border-line-strong bg-elev-2 p-3.5 text-section font-semibold text-fg outline-none transition-colors hover:border-crimson-line hover:bg-card focus-visible:ring-2 focus-visible:ring-crimson-line"
          >
            Show {Math.min(left, STEP)} more
            <CaretDown size={14} className="text-muted" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  )
}
