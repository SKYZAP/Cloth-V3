import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { ChevronRight } from 'lucide-react'
import type { Collection, CollectionFreshness, RagDocument } from '@shared/types'
import { timeAgo } from '@/lib/format'
import { Button } from '@/components/ui'
import { attention, freshText, sourcesOf } from './sources'

const COLS = 'grid grid-cols-[minmax(0,2fr)_90px_minmax(200px,1fr)_100px] items-center gap-4 px-4 mobile:grid-cols-[minmax(0,1fr)_auto]'

export function CollectionTable({
  collections,
  docsBy,
  fresh,
  checking,
  onOpen,
  onUpdate
}: {
  collections: Collection[]
  docsBy: Record<string, RagDocument[]>
  fresh: Record<string, CollectionFreshness>
  checking: boolean
  onOpen(id: string): void
  onUpdate(id: string): Promise<void>
}) {
  return (
    <section aria-label="Collections" className="overflow-hidden rounded-[12px] border border-line bg-panel">
      <div className={clsx(COLS, 'border-b border-line py-2 text-caption text-dim')}>
        <span>Collection</span>
        <span className="mobile:hidden">Documents</span>
        <span>Status</span>
        <span className="text-right mobile:hidden">Updated</span>
      </div>
      {collections.map((c) => (
        <Row key={c.id} collection={c} docs={docsBy[c.id]} fresh={fresh[c.id]} checking={checking} onOpen={() => onOpen(c.id)} onUpdate={() => onUpdate(c.id)} />
      ))}
    </section>
  )
}

function Row({ collection: c, docs, fresh, checking, onOpen, onUpdate }: { collection: Collection; docs?: RagDocument[]; fresh?: CollectionFreshness; checking: boolean; onOpen(): void; onUpdate(): Promise<void> }) {
  const [updating, setUpdating] = useState(false)
  const sources = useMemo(() => sourcesOf(docs ?? []), [docs])
  const need = attention(docs, c)
  const changed = freshText(fresh)
  const updated = docs?.length ? Math.max(...docs.map((d) => d.updatedAt)) : null
  const text = need ? need[0].toUpperCase() + need.slice(1) : (changed ?? (!c.docCount ? 'Empty' : fresh ? 'Up to date' : checking ? 'Checking files…' : 'Ready'))
  const where = c.description || (sources.length ? `${sources[0].label}${sources.length > 1 ? ` and ${sources.length - 1} more` : ''}` : 'Nothing added yet')
  return (
    <div className={clsx(COLS, 'relative border-t border-line text-ui first-of-type:border-t-0 hover:bg-tint/[0.03]')}>
      <button type="button" data-focus-key={c.id} onClick={onOpen} className="grid min-w-0 gap-0.5 py-3 text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-crimson-line">
        <span className="truncate font-semibold">{c.name}</span>
        <span className="truncate text-caption text-dim" title={where}>
          {where}
        </span>
      </button>
      <span className="tabular-nums text-muted mobile:hidden">{c.docCount}</span>
      <span className="flex min-w-0 items-center gap-2">
        <span className={clsx('h-1.5 w-1.5 shrink-0 rounded-full', need || changed ? 'bg-warn' : c.docCount && fresh ? 'bg-ok' : 'bg-line-strong')} aria-hidden="true" />
        <span className="truncate">{text}</span>
        {changed && !need && (
          <Button
            size="sm"
            className="relative z-[1]"
            loading={updating}
            aria-label={`Update ${c.name}`}
            onClick={() => {
              setUpdating(true)
              void onUpdate().finally(() => setUpdating(false))
            }}
          >
            Update
          </Button>
        )}
      </span>
      <span className="flex items-center justify-end gap-1.5 text-dim mobile:hidden">
        <span>{updated !== null ? timeAgo(updated) : ''}</span>
        <ChevronRight size={14} aria-hidden="true" className="shrink-0 opacity-60" />
      </span>
    </div>
  )
}
