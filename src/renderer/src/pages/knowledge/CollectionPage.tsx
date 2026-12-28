import { useMemo, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowLeft, ChevronDown, ChevronUp, FolderPlus, Globe, Plus, RefreshCw, Search, Settings2, Type as TypeIcon, X, Zap } from 'lucide-react'
import type { Collection, CollectionFreshness, RagDocument } from '@shared/types'
import { plural } from '@shared/text'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { bytes, timeAgo } from '@/lib/format'
import { Button, IconButton, Input, Segmented, Select } from '@/components/ui'
import { SearchPanel } from './SearchPanel'
import { attention, freshText, needsAttention, shortLabel, sourcesOf, type Source } from './sources'

export function CollectionPage({
  collection: c,
  docs,
  fresh,
  onUpdate,
  onBack,
  onAdd,
  onSettings,
  onOpenDoc
}: {
  collection: Collection
  docs?: RagDocument[]
  fresh?: CollectionFreshness
  onUpdate(): Promise<void>
  onBack(): void
  onAdd(): void
  onSettings(): void
  onOpenDoc(id: string): void
}) {
  const [tab, setTab] = useState<'documents' | 'search'>('documents')
  const [syncing, setSyncing] = useState<string | null>(null)
  const missing = c.embedding ? (docs ?? []).filter((d) => d.status === 'ready' && !d.embedded).length : 0
  const need = attention(docs, c)
  const changed = freshText(fresh)
  const [updating, setUpdating] = useState(false)
  const sources = useMemo(() => sourcesOf(docs ?? []), [docs])
  const sync = async (key: string) => {
    setSyncing(key)
    const r = await attempt(() => api.rag.syncSource(c.id, key))
    setSyncing(null)
    if (r) useApp.getState().toast(r.removed ? `Re-checking ${plural(r.queued, 'file')}; removed ${r.removed} that are gone` : `Re-checking ${plural(r.queued, 'document')}`, 'info')
  }
  const tabs = useRef<HTMLDivElement>(null)
  const onTabKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    const next = tab === 'documents' ? 'search' : 'documents'
    setTab(next)
    requestAnimationFrame(() => (tabs.current?.querySelector(`[data-tab="${next}"]`) as HTMLElement | null)?.focus())
  }

  return (
    <>
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-caption text-dim">
        <Button variant="ghost" size="sm" icon={<ArrowLeft size={13} />} onClick={onBack} data-focus-key="knowledge-back">
          Knowledge
        </Button>
        <span aria-hidden="true">/</span>
        <span className="truncate font-medium text-fg">{c.name}</span>
      </nav>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-[220px] flex-1">
          <h1 className="text-title font-semibold tracking-tight">{c.name}</h1>
          {c.description && <p className="mt-0.5 text-ui text-dim">{c.description}</p>}
        </div>
        <Button icon={<Plus size={13} />} onClick={onAdd} data-focus-key="add">
          Add sources
        </Button>
        <Button variant="ghost" icon={<Settings2 size={13} />} onClick={onSettings} data-focus-key="settings">
          Settings
        </Button>
      </div>

      <section aria-label="Health" className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[12px] border border-line bg-elev px-4 py-3">
        <dl className="contents">
          <Fact label="documents" value={c.docCount} />
          <Fact label="passages" value={c.chunkCount} />
          <Fact label="embedding model" value={c.embedding?.modelId ?? 'none'} small />
          <Fact label="search" value={c.embeddingDim ? 'keywords + meaning' : 'keywords only'} small />
        </dl>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className={clsx('rounded-full border px-2 py-px text-caption', need ? 'border-warn/35 text-warn' : 'border-ok/35 text-ok')}>{need ?? (c.embedding ? 'all embedded' : 'keyword search')}</span>
          {missing > 0 && (
            <Button size="sm" icon={<Zap size={12} />} onClick={() => void attempt(() => api.rag.embedMissing(c.id), 'Embedding complete')}>
              Embed {plural(missing, 'document')}
            </Button>
          )}
        </div>
      </section>

      {changed && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-[12px] border border-warn/30 bg-warn/10 px-4 py-2.5">
          <span className="min-w-[200px] flex-1 text-ui">{changed} since the last update.</span>
          <Button
            size="sm"
            loading={updating}
            onClick={() => {
              setUpdating(true)
              void onUpdate().finally(() => setUpdating(false))
            }}
          >
            Update now
          </Button>
        </div>
      )}

      <div ref={tabs} role="tablist" aria-label={c.name} onKeyDown={onTabKey} className="flex gap-1 border-b border-line">
        {(
          [
            ['documents', 'Documents'],
            ['search', 'Search']
          ] as const
        ).map(([value, label]) => {
          const on = tab === value
          return (
            <button
              key={value}
              data-tab={value}
              role="tab"
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              onClick={() => setTab(value)}
              className={clsx('-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-ui', on ? 'border-crimson text-fg' : 'border-transparent text-muted hover:text-fg')}
            >
              {label}
            </button>
          )
        })}
      </div>

      <div role="tabpanel" aria-label={tab === 'documents' ? 'Documents' : 'Search'} className="grid min-w-0 gap-4">
        {tab === 'search' ? (
          <SearchPanel key={c.id} collections={[c]} placeholder={`Search ${c.name}`} suggest />
        ) : (
          <>
            {sources.length > 0 && (
              <div aria-label="Sources" className="flex flex-wrap gap-2">
                {sources.map((s) => (
                  <div key={s.key} className="flex min-w-0 items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-ui">
                    {s.kind === 'folder' ? <FolderPlus size={13} className="shrink-0 text-dim" aria-hidden="true" /> : s.kind === 'site' ? <Globe size={13} className="shrink-0 text-dim" aria-hidden="true" /> : <TypeIcon size={13} className="shrink-0 text-dim" aria-hidden="true" />}
                    <span className="min-w-0 truncate" title={s.label} translate="no">
                      {shortLabel(s)}
                    </span>
                    <span className="shrink-0 text-caption tabular-nums text-dim">{s.docs.length}</span>
                    {s.kind !== 'text' && (
                      <Button size="sm" variant="ghost" icon={<RefreshCw size={11} />} loading={syncing === s.key} onClick={() => void sync(s.key)} title={`Re-index ${s.label}: new and changed ${s.kind === 'folder' ? 'files' : 'pages'} come in, missing ones go`}>
                        Sync
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
            <DocumentTable collection={c} docs={docs} sources={sources} onOpen={onOpenDoc} onAdd={onAdd} />
          </>
        )}
      </div>
    </>
  )
}

function Fact({ label, value, small }: { label: string; value: ReactNode; small?: boolean }) {
  return (
    <div className="min-w-0">
      <dd className={clsx('truncate font-semibold tabular-nums', small ? 'text-ui' : 'text-section')}>{value}</dd>
      <dt className="text-caption text-dim">{label}</dt>
    </div>
  )
}

type SortKey = 'name' | 'passages' | 'updated'

function DocumentTable({ collection: c, docs, sources, onOpen, onAdd }: { collection: Collection; docs?: RagDocument[]; sources: Source[]; onOpen(id: string): void; onAdd(): void }) {
  const [filter, setFilter] = useState('')
  const [view, setView] = useState<'all' | 'attention'>('all')
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'updated', desc: true })
  const [limit, setLimit] = useState(200)
  const sourceOf = useMemo(() => new Map(sources.flatMap((s) => s.docs.map((d) => [d.id, s] as const))), [sources])
  const name = useMemo(() => {
    const seen = new Map<string, number>()
    for (const d of docs ?? []) seen.set(d.title, (seen.get(d.title) ?? 0) + 1)
    return (d: RagDocument) => {
      if ((seen.get(d.title) ?? 0) < 2) return d.title
      if (d.sourceType === 'url') {
        try {
          const u = new URL(d.source)
          return decodeURIComponent(u.pathname + u.hash).replace(/^\/$/, u.host) || d.title
        } catch {
          return d.title
        }
      }
      return d.source.split(/[\\/]/).slice(-2).join('/')
    }
  }, [docs])
  const matching = useMemo(() => {
    const q = filter.toLowerCase()
    const list = (docs ?? []).filter((d) => (!q || `${d.title} ${d.source}`.toLowerCase().includes(q)) && (view === 'all' || needsAttention(d, c)))
    const by = (a: RagDocument, b: RagDocument) => (sort.key === 'name' ? name(a).localeCompare(name(b)) : sort.key === 'passages' ? a.chunkCount - b.chunkCount : a.updatedAt - b.updatedAt)
    return list.sort((a, b) => (sort.desc ? by(b, a) : by(a, b)))
  }, [docs, filter, view, sort, name, c])
  const shown = matching.slice(0, limit)

  if (docs && !docs.length)
    return (
      <div className="grid justify-items-center gap-3 rounded-[12px] border border-dashed border-line-strong px-4 py-8 text-center">
        <p className="text-ui text-muted">No documents yet.</p>
        <Button icon={<Plus size={13} />} onClick={onAdd}>
          Add sources
        </Button>
      </div>
    )

  const cols = 'grid grid-cols-[minmax(0,1fr)_160px_80px_90px_70px] items-center gap-3 px-3.5 @min-[1100px]:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(80px,.4fr)_minmax(90px,.4fr)_minmax(70px,.4fr)] @min-[1100px]:gap-x-8 mobile:grid-cols-[minmax(0,1fr)_80px]'
  const head = (key: SortKey, label: string, right?: boolean) => {
    const on = sort.key === key
    return (
      <button
        onClick={() => setSort(on ? { key, desc: !sort.desc } : { key, desc: key !== 'name' })}
        aria-label={`Sort by ${label.toLowerCase()}`}
        className={clsx('flex items-center gap-1 hover:text-fg', right && 'justify-self-end', on && 'text-muted')}
      >
        {label}
        {on && (sort.desc ? <ChevronDown size={11} aria-hidden="true" /> : <ChevronUp size={11} aria-hidden="true" />)}
      </button>
    )
  }

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-[260px] mobile:w-full">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
          <Input
            placeholder="Filter documents"
            aria-label="Filter documents"
            className={filter ? 'w-full pl-7 pr-8' : 'w-full pl-7'}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              setLimit(200)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && filter) {
                e.preventDefault()
                e.stopPropagation()
                setFilter('')
                setLimit(200)
              }
            }}
          />
          {filter && (
            <IconButton aria-label="Clear filter" title="Clear filter" className="absolute right-0.5 top-1/2 -translate-y-1/2" onClick={() => setFilter('')}>
              <X size={13} aria-hidden="true" />
            </IconButton>
          )}
        </div>
        <Segmented
          value={view}
          onChange={setView}
          items={[
            { value: 'all', label: 'All' },
            { value: 'attention', label: 'Needs attention' }
          ]}
        />
        <Select
          aria-label="Sort documents"
          value={sort.key}
          onChange={(e) => {
            const k = e.target.value as SortKey
            setSort({ key: k, desc: k !== 'name' })
          }}
          className="hidden w-32 mobile:block"
        >
          <option value="updated">Updated</option>
          <option value="name">Name</option>
          <option value="passages">Passages</option>
        </Select>
        <span className="ml-auto text-caption tabular-nums text-dim">{plural(matching.length, 'document')}</span>
      </div>
      <div className="overflow-hidden rounded-[12px] border border-line">
        <div className={clsx(cols, 'border-b border-line py-2 text-caption text-dim')}>
          {head('name', 'Name')}
          <span className="mobile:hidden">Source</span>
          {head('passages', 'Passages', true)}
          <span className="mobile:hidden">{head('updated', 'Updated')}</span>
          <span className="text-right mobile:hidden">Size</span>
        </div>
        {shown.map((d) => {
          const state = d.status === 'error' ? 'failed' : d.status !== 'ready' ? 'indexing' : null
          const s = sourceOf.get(d.id)
          return (
            <button key={d.id} data-focus-key={d.id} onClick={() => onOpen(d.id)} aria-haspopup="dialog" title={d.source} className={clsx(cols, 'w-full border-t border-line py-2 text-left text-ui first-of-type:border-t-0 hover:bg-elev-2')}>
              <span className="min-w-0 truncate" translate="no">
                {name(d)}
                {state && <span className={clsx('ml-2 text-caption', state === 'failed' ? 'text-danger-hi' : 'text-info')}>{state}</span>}
              </span>
              <span className="min-w-0 truncate text-dim mobile:hidden" translate="no">
                {s ? shortLabel(s) : ''}
              </span>
              <span className="text-right tabular-nums">{d.chunkCount}</span>
              <span className="text-dim mobile:hidden">{timeAgo(d.updatedAt)}</span>
              <span className="text-right tabular-nums text-dim mobile:hidden">{bytes(d.bytes)}</span>
            </button>
          )
        })}
        {docs && !matching.length && <p className="px-3.5 py-2.5 text-ui text-dim">No document matches.</p>}
        {matching.length > limit && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3.5 py-2 text-caption text-dim">
            <span>Showing {shown.length} of {matching.length}.</span>
            <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + 200)}>
              Show {Math.min(200, matching.length - limit)} more
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
