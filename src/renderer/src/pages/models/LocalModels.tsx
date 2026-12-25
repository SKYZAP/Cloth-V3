import { useDeferredValue, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { FolderOpen, MagnifyingGlass, X } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { plural } from '@shared/text'
import { api, useAsync } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { sameRef, useApp } from '@/lib/store'
import { Button, IconButton, Input, Spinner } from '@/components/ui'
import { Inspector } from '@/components/Inspector'
import { active, progressKey } from '../run/shared'
import { fitting, fromChoice, joinFound, type Found } from './find'
import { GetPanel } from './GetPanel'
import { LoadPanel } from './LoadPanel'
import { ensureLemonade, isUp, useLemonade } from './lemonade'
import { ensureLocal, useLocal } from './local'
import { downloadCatalog, downloadChoice, setLoaded } from './localActions'
import { groupRows, isLive, localTags, percentOf, refOf, type LocalRow } from './localRows'
import { MemoryBand, ServerNote } from './MemoryBand'
import { CardGroup, ModelCard, type CardView } from './ModelCard'
import { ModelsHeader, useUsage } from './ModelsHeader'
import { useLocalPlan } from './plan'
import { starKeyOf } from './rows'
import { PanelHead } from './SidePanel'
import { TAG_LABEL } from './tags'
import { useModelsUi } from './ui'
import { useDraft } from './useDraft'
import { useHubSearch } from './useHubSearch'
import { useLocalRows } from './useLocalRows'
import { HERE, gb } from './words'

const wideQuery = window.matchMedia('(min-width: 1080px)')
const useWide = () =>
  useSyncExternalStore(
    (cb) => {
      wideQuery.addEventListener('change', cb)
      return () => wideQuery.removeEventListener('change', cb)
    },
    () => wideQuery.matches
  )

export function localCard(r: LocalRow): Pick<CardView, 'tone' | 'state' | 'percent'> {
  const size = r.gbUsed ? gb(r.gbUsed) : null
  if (r.dl) return { tone: 'busy', state: r.dl.total ? `Downloading, ${percentOf(r.dl)}%` : 'Downloading', percent: percentOf(r.dl) }
  if (r.starting) return { tone: 'busy', state: 'Loading' }
  if (r.loaded) return { tone: 'ok', state: size ? `Loaded, ${size}` : 'Loaded' }
  if (r.error) return { tone: 'bad', state: r.onDisk ? 'Stopped with an error' : 'Download stopped' }
  return { state: r.onDisk ? (size ?? 'Ready') : 'No model file' }
}

export function foundCard(f: Found): CardView {
  return { key: f.key, name: f.name, tags: f.tags, on: f.on, state: f.sizeGB ? gb(f.sizeGB) : (f.maker ?? '') }
}

export function LocalPage() {
  const usage = useUsage(5000)
  const settings = useApp((s) => s.settings)
  const runners = useLocal((s) => s.runners)
  const progress = useLocal((s) => s.progress)
  const lemStatus = useLemonade((s) => s.status)
  const catalog = useLemonade((s) => s.models)
  const pulls = useLemonade((s) => s.pulls)
  const selectedKey = useModelsUi((s) => s.selected)
  const select = useModelsUi((s) => s.select)
  const openDialog = useModelsUi((s) => s.open)
  const { rows, now } = useLocalRows()
  const plan = useLocalPlan()
  const wide = useWide()
  const { data: moved, setData: setMoved } = useAsync(() => api.runs.migratedNotice(), [isUp(lemStatus), catalog.length])
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<Found | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const words = useDeferredValue(query).trim().toLowerCase()
  const search = useHubSearch(query)
  useSyncEffect(() => {
    ensureLocal()
    ensureLemonade()
  }, [])

  const { ready, other } = useMemo(() => groupRows(rows), [rows])
  const installed = useMemo(() => {
    const all = [...ready, ...other]
    return words ? all.filter((r) => words.split(/\s+/).every((w) => `${r.name} ${localTags(r).map((t) => TAG_LABEL[t]).join(' ')}`.toLowerCase().includes(w))) : all
  }, [ready, other, words])
  const downloading = (f: Found) => !!(f.choice?.source === 'runner' ? active(progress[progressKey('model', f.choice.id)]) : f.catalog && active(pulls[f.catalog.id]))
  const offers = (words ? joinFound({ query: words, catalog, hub: search.hub, plan }) : plan ? fitting(plan, catalog) : []).filter((f) => !downloading(f))

  const missing = rows.find((r) => r.key === selectedKey && !r.onDisk && !r.dl && !r.error)
  const row = missing ? null : (rows.find((r) => r.key === selectedKey) ?? null)
  const choice = missing?.kind === 'runner' ? [...(plan?.choices ?? []), ...(plan?.big ?? [])].find((c) => c.key === `runner:${missing.runner.id}`) : undefined
  const found = row ? null : (picked ?? (choice ? fromChoice(choice, catalog) : null))
  const plain = missing && !choice ? missing : row
  const draft = useDraft(plain, plan?.room ?? null, now)

  const pickRow = (key: string) => {
    setPicked(null)
    select(key)
  }
  const pickFound = (f: Found) => {
    select(null)
    setPicked(f)
  }
  const close = () => {
    setPicked(null)
    select(null)
  }
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key)
    await fn()
    setBusy(null)
  }
  const get = (f: Found) =>
    run(f.key, async () => {
      if (f.choice) {
        const got = await downloadChoice(f.choice)
        if (got) pickRow(f.choice.source === 'runner' ? `r:${f.choice.id}` : `l:${got.ref.modelId}`)
      } else if (f.catalog) {
        void downloadCatalog(f.catalog.id)
        pickRow(`l:${f.catalog.id}`)
      }
    })
  const usedFor = (r: LocalRow) => (sameRef(settings?.defaultModel, refOf(r)) ? 'Used for chats' : sameRef(settings?.imageModel, refOf(r)) ? 'Used for images' : null)

  const rowAction = (r: LocalRow): ReactNode => {
    if (!r.onDisk || r.dl || (r.kind === 'lemonade' && r.model.labels.some((l) => l.toLowerCase() === 'on-demand'))) return null
    const on = isLive(r)
    return (
      <Button size="sm" loading={busy === r.key} aria-label={`${on ? 'Unload' : 'Load'} ${r.name}`} onClick={() => void run(r.key, () => setLoaded(r, !on, now))}>
        {on ? 'Unload' : 'Load'}
      </Button>
    )
  }
  const canGet = isUp(lemStatus) || !!lemStatus?.installed
  const foundAction = (f: Found): ReactNode => {
    if (f.place === 'too-big') return <span className="text-dim">Too big</span>
    if (!f.sizeGB) {
      return (
        <Button size="sm" aria-label={`Choose a version of ${f.name}`} onClick={() => pickFound(f)}>
          Choose
        </Button>
      )
    }
    return (
      <Button size="sm" loading={busy === f.key} disabled={f.choice?.source !== 'runner' && !canGet} aria-label={`Download ${f.name}, ${gb(f.sizeGB)}`} onClick={() => void get(f)}>
        Download
      </Button>
    )
  }

  const title = plain?.name ?? found?.name
  const preview = plain && !isLive(plain) && draft.needGB ? { name: plain.name, gb: draft.needGB } : null
  const panel = title && (
    <>
      <PanelHead name={title} tags={plain ? localTags(plain) : (found?.tags ?? [])} starKey={plain && plain.use !== 'other' ? starKeyOf(refOf(plain)) : undefined} onClose={close} />
      {plain ? <LoadPanel key={plain.key} row={plain} draft={draft} usage={usage} /> : found && <GetPanel key={found.key} found={found} onStarted={pickRow} />}
    </>
  )
  const finding = runners === null || (lemStatus === null && !rows.length)

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden">
      <ModelsHeader />
      <MemoryBand now={now} preview={preview} />
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto px-5 py-4 mobile:px-3 mobile:py-3">
          <div className="grid gap-5">
            <div className="flex items-center gap-2">
              <label className="relative min-w-0 flex-1">
                <span className="sr-only">Search models</span>
                <MagnifyingGlass size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
                <Input ref={field} type="text" role="searchbox" aria-label="Search models" placeholder="Search models…" className="h-[42px] w-full rounded-[10px] pl-10 pr-11 text-body" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} autoComplete="off" />
                <span className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center">
                  {search.busy ? (
                    <Spinner size={14} className="mr-1.5 text-dim" />
                  ) : (
                    query && (
                      <IconButton
                        aria-label="Clear search"
                        onClick={() => {
                          setQuery('')
                          field.current?.focus()
                        }}
                      >
                        <X size={14} />
                      </IconButton>
                    )
                  )}
                </span>
              </label>
              <Button className="h-[42px]" icon={<FolderOpen size={15} />} onClick={() => openDialog('addLocal', { fromDisk: true })}>
                Add a file
              </Button>
            </div>
            <ServerNote />
            {!!moved?.length && (
              <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line bg-panel px-4 py-2.5 text-ui text-muted">
                <span className="min-w-0 flex-1">{moved.length === 1 ? `${moved[0].runnerName} now runs in Lemonade.` : `${plural(moved.length, 'model')} now run in Lemonade.`}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setMoved([])
                    void api.runs.dismissMigratedNotice().catch(warned('closing the notice'))
                  }}
                >
                  Dismiss
                </Button>
              </div>
            )}
            {finding ? (
              <p role="status" className="flex items-center justify-center gap-2 py-10 text-ui text-dim">
                <Spinner size={14} /> Finding your models…
              </p>
            ) : (
              <>
                <CardGroup
                  title="Installed"
                  items={installed}
                  first={24}
                  render={(r) => <ModelCard key={r.key} card={{ key: r.key, name: r.name, tags: localTags(r), usedFor: usedFor(r), ...localCard(r) }} selected={plain?.key === r.key} action={rowAction(r)} onPick={() => pickRow(r.key)} />}
                />
                {!rows.some((r) => r.onDisk) && !words && <p className="text-ui text-muted">There are no models on {HERE} yet.</p>}
                <CardGroup key={words} title={words ? 'Ready to download' : `Fits ${HERE}`} items={offers} render={(f) => <ModelCard key={f.key} card={foundCard(f)} selected={found?.key === f.key} action={foundAction(f)} onPick={() => pickFound(f)} />} />
                {search.error && (
                  <div role="alert" className="flex flex-wrap items-center gap-3 text-ui text-muted">
                    <span className="min-w-0 break-words">Hugging Face did not answer: {search.error}</span>
                    <Button size="sm" onClick={search.retry}>
                      Try again
                    </Button>
                  </div>
                )}
                {words && !installed.length && !offers.length && !search.error && (
                  <div className="grid justify-items-center gap-3 py-14 text-ui text-muted">
                    {search.busy ? (
                      <p role="status">Searching…</p>
                    ) : (
                      <>
                        <p>Nothing on Hugging Face or Lemonade matches that.</p>
                        <Button onClick={() => setQuery('')}>Clear search</Button>
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
        {wide && panel && (
          <aside aria-label="Load options" className="flex w-[350px] shrink-0 flex-col border-l border-line bg-panel">
            {panel}
          </aside>
        )}
      </div>
      <Inspector open={!wide && !!panel} label={title ?? 'Model'} onClose={close} width={390}>
        {panel}
      </Inspector>
    </div>
  )
}
