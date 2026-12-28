import { useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { CaretLeft, CaretRight, CheckCircle, DownloadSimple, MagnifyingGlass, X } from '@phosphor-icons/react'
import { useFocusOnOpen, useWindowKey } from '@/lib/hooks'
import { Button, IconButton, Input, Modal, Segmented, Spinner } from '@/components/ui'
import { ProgressBar, active, progressKey } from '../run/shared'
import { fitting, foundKey, joinFound, searchHits, type Found, type FoundOn, type Hit, type Source } from './find'
import { GetPanel } from './GetPanel'
import { isUp, useLemonade } from './lemonade'
import { useLocal } from './local'
import { cancelDownload, downloadCatalog, downloadChoice } from './localActions'
import { localTags, percentOf, type LocalRow } from './localRows'
import { ROW_BOX, RowName, RowProgress, SourceTags, TagChips, rowTone } from './ModelRow'
import { useLocalPlan } from './plan'
import { useHubSearch } from './useHubSearch'
import { useLocalRows } from './useLocalRows'
import { gb } from './words'

const SOURCES: { value: Source; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'Hugging Face', label: 'Hugging Face' },
  { value: 'Lemonade', label: 'Lemonade' }
]

const rowOn = (r: LocalRow): FoundOn[] => (r.kind === 'lemonade' ? ['Lemonade'] : r.runner.builtin ? ['Hugging Face'] : [])

async function downloadFound(f: Found): Promise<string | null> {
  if (f.choice) return (await downloadChoice(f.choice)) ? foundKey(f) : null
  if (!f.catalog) return null
  void downloadCatalog(f.catalog.id)
  return foundKey(f)
}

export function FindModels({ onClose, onOpen }: { onClose(): void; onOpen(key: string): void }) {
  const catalog = useLemonade((s) => s.models)
  const status = useLemonade((s) => s.status)
  const pulls = useLemonade((s) => s.pulls)
  const progress = useLocal((s) => s.progress)
  const plan = useLocalPlan()
  const { rows } = useLocalRows()
  const [query, setQuery] = useState('')
  const [source, setSource] = useState<Source>('all')
  const [picked, setPicked] = useState<string | null>(null)
  const [started, setStarted] = useState<Record<string, FoundOn[]>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const search = useHubSearch(query)
  useFocusOnOpen(true, field)

  const words = query.trim().toLowerCase()
  const offers = useMemo(() => (words ? joinFound({ query: words, catalog, hub: search.hub, plan }) : plan ? fitting(plan, catalog) : []), [words, catalog, search.hub, plan])
  const downloading = (f: Found) => !!(f.choice?.source === 'runner' ? active(progress[progressKey('model', f.choice.id)]) : f.catalog && active(pulls[f.catalog.id]))
  const here = rows.map((r) => ({ key: r.key, name: r.name, tags: localTags(r), on: rowOn(r), onDisk: r.onDisk, downloading: !!r.dl }))
  const hits = searchHits({ here, offers: offers.filter((f) => !downloading(f)), words, source, started })
  const current = hits.find((h) => h.key === picked) ?? hits[0] ?? null

  const currentRow = rows.find((r) => r.key === current?.key)

  const begun = (key: string, on: FoundOn[]) => {
    setStarted((s) => ({ ...s, [key]: on }))
    setPicked(key)
  }
  const get = async (f: Found) => {
    setBusy(f.key)
    const key = await downloadFound(f)
    if (key) begun(key, f.on)
    setBusy(null)
  }
  const canGet = (f: Found) => !!f.sizeGB && (f.choice?.source === 'runner' || isUp(status) || !!status?.installed)
  useWindowKey(
    (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="alertdialog"]')) return
      if (picked && window.innerWidth < 760) {
        e.preventDefault()
        e.stopPropagation()
        setPicked(null)
      } else if (query) {
        e.preventDefault()
        e.stopPropagation()
        setQuery('')
        setPicked(null)
      }
    },
    [picked, query],
    true
  )

  return (
    <Modal open onClose={onClose} title="Search models" width="min(960px, calc(100vw - 32px))">
      <div className="@container -m-4 flex h-[min(620px,calc(85vh-52px))] flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <label className="relative min-w-[200px] flex-1">
            <span className="sr-only">Search models</span>
            <MagnifyingGlass size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
            <Input
              ref={field}
              type="text"
              role="searchbox"
              aria-label="Search models"
              placeholder="Search models…"
              className="h-10 w-full pl-9 pr-10 text-body"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setPicked(null)
              }}
              spellCheck={false}
              autoComplete="off"
            />
            {search.busy ? (
              <Spinner size={14} className="absolute right-3 top-1/2 -mt-[7px] text-dim" />
            ) : query ? (
              <IconButton
                aria-label="Clear search"
                title="Clear search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2"
                onClick={() => {
                  setQuery('')
                  setPicked(null)
                  field.current?.focus()
                }}
              >
                <X size={13} aria-hidden="true" />
              </IconButton>
            ) : null}
          </label>
          <Segmented<Source> label="Source" value={source} onChange={setSource} items={SOURCES} />
        </div>
        <div className="flex min-h-0 flex-1">
          <section aria-label="Results" className={clsx('min-w-0 flex-1 overflow-y-auto border-line @min-[720px]:border-r', picked && '@max-[720px]:hidden')}>
            <h2 className="px-4 pb-1.5 pt-3 text-caption font-medium text-dim">{words ? `${hits.length} ${hits.length === 1 ? 'model' : 'models'}` : 'Suggested'}</h2>
            {hits.map((h) => (
              <HitRow key={h.key} hit={h} row={rows.find((r) => r.key === h.key)} selected={current?.key === h.key} busy={busy === h.key} canGet={!!h.found && canGet(h.found)} onPick={() => setPicked(h.key)} onGet={() => h.found && void get(h.found)} />
            ))}
            {search.error && source !== 'Lemonade' && (
              <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-3 text-ui text-muted">
                <span className="min-w-0 break-words">Hugging Face did not answer: {search.error}</span>
                <Button size="sm" onClick={search.retry}>
                  Try again
                </Button>
              </div>
            )}
            {!hits.length && !search.error && (
              <p role="status" className="px-4 py-14 text-center text-ui text-muted">
                {search.busy || !plan ? 'Searching…' : words ? 'Nothing matches that.' : 'Type a name to search.'}
              </p>
            )}
          </section>
          {current && (
            <div className={clsx('flex w-[340px] shrink-0 flex-col @max-[720px]:w-full', !picked && '@max-[720px]:hidden')}>
              <div className="grid shrink-0 gap-2.5 px-5 pb-3 pt-4">
                <div className="hidden @max-[720px]:block">
                  <Button size="sm" variant="ghost" icon={<CaretLeft size={13} />} onClick={() => setPicked(null)}>
                    Back
                  </Button>
                </div>
                <h2 className="text-[17px] font-semibold leading-snug text-fg [overflow-wrap:anywhere]" translate="no">
                  {current.name}
                </h2>
                <TagChips tags={current.tags} />
              </div>
              {current.found ? <GetPanel key={current.key} found={current.found} onStarted={(key) => begun(key, current.on)} /> : currentRow && <Installed row={currentRow} onOpen={() => onOpen(current.key)} />}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

function HitRow({ hit, row, selected, busy, canGet, onPick, onGet }: { hit: Hit; row?: LocalRow; selected: boolean; busy: boolean; canGet: boolean; onPick(): void; onGet(): void }) {
  const { found } = hit
  const percent = row?.dl ? percentOf(row.dl) : null
  const size = found?.sizeGB ?? row?.gbUsed ?? null
  const says = row?.dl ? (percent === null ? 'Starting' : `${percent}%`) : row?.error ? 'Stopped' : found?.place === 'too-big' ? 'Too big' : size ? gb(size) : ''
  return (
    <article aria-label={hit.name} className={clsx(ROW_BOX, rowTone(selected), 'grid-cols-[minmax(0,1fr)_auto_60px_32px] border-t')}>
      <RowName name={hit.name} selected={selected} onPick={onPick} />
      <span className="flex gap-1.5">
        <SourceTags on={hit.on} />
      </span>
      <span data-status className="whitespace-nowrap text-right tabular-nums text-muted">
        {says}
      </span>
      <span className="relative z-[1] flex h-8 w-8 items-center justify-center">
        {row?.onDisk && !row.dl ? (
          <CheckCircle size={17} weight="fill" className="text-ok" aria-label="Installed" />
        ) : found && canGet && found.place !== 'too-big' ? (
          <IconButton aria-label={`Download ${hit.name}, ${gb(found.sizeGB ?? 0)}`} title="Download" disabled={busy} onClick={onGet}>
            {busy ? <Spinner size={14} /> : <DownloadSimple size={16} />}
          </IconButton>
        ) : (
          found && found.place !== 'too-big' && !found.sizeGB && (
            <IconButton aria-label={`Choose a version of ${hit.name}`} title="Choose a version" onClick={onPick}>
              <CaretRight size={14} />
            </IconButton>
          )
        )}
      </span>
      <RowProgress name={hit.name} percent={percent} />
    </article>
  )
}

function Installed({ row, onOpen }: { row: LocalRow; onOpen(): void }) {
  return (
    <section aria-label={`${row.name} details`} className="flex min-h-0 flex-1 flex-col">
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 pb-5 pt-1">
        {row.dl && <ProgressBar p={row.dl} onCancel={() => cancelDownload(row)} />}
        {row.error && (
          <p role="alert" className="selectable break-words text-ui text-danger-hi">
            {row.error}
          </p>
        )}
        {!row.dl && !row.error && <p className="text-ui text-muted">Installed</p>}
      </div>
      {!row.dl && (
        <div className="grid shrink-0 border-t border-line px-5 pb-4 pt-3.5">
          <Button className="h-9" onClick={onOpen}>
            Load options
          </Button>
        </div>
      )}
    </section>
  )
}
