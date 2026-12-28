import { useDeferredValue, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { FolderOpen, MagnifyingGlass, X } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { plural } from '@shared/text'
import { api, useAsync } from '@/lib/api'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { Button, IconButton, Input, Spinner } from '@/components/ui'
import { Inspector } from '@/components/Inspector'
import { fromChoice, rowMatches, type Found } from './find'
import { GetPanel } from './GetPanel'
import { LoadPanel } from './LoadPanel'
import { ensureLemonade, isUp, useLemonade } from './lemonade'
import { ensureLocal, useLocal } from './local'
import { setLoaded } from './localActions'
import { groupRows, isLive, localTags, percentOf, refOf, type LocalRow } from './localRows'
import { MemoryBand, ServerNote } from './MemoryBand'
import { ModelRow, RowGroup, type RowView } from './ModelRow'
import { ModelsHeader, useUsage } from './ModelsHeader'
import { useLocalPlan } from './plan'
import { starKeyOf } from './rows'
import { PanelHead } from './SidePanel'
import { useModelsUi } from './ui'
import { useDraft } from './useDraft'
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

export function localRow(r: LocalRow): Pick<RowView, 'tone' | 'state' | 'percent'> {
  const size = r.gbUsed ? gb(r.gbUsed) : null
  if (r.dl) return { tone: 'busy', state: r.dl.total ? `Downloading, ${percentOf(r.dl)}%` : 'Downloading', percent: percentOf(r.dl) }
  if (r.starting) return { tone: 'busy', state: 'Loading' }
  if (r.loaded) return { tone: 'ok', state: size ?? 'Loaded' }
  if (r.error) return { tone: 'bad', state: r.onDisk ? 'Stopped with an error' : 'Download stopped' }
  return { state: r.onDisk ? (size ?? 'Ready') : 'No model file' }
}

export function foundRow(f: Found): RowView {
  return { key: f.key, name: f.name, tags: f.tags, on: f.on, state: f.sizeGB ? gb(f.sizeGB) : (f.maker ?? '') }
}

export function LocalPage() {
  const usage = useUsage(5000)
  const runners = useLocal((s) => s.runners)
  const lemStatus = useLemonade((s) => s.status)
  const catalog = useLemonade((s) => s.models)
  const selectedKey = useModelsUi((s) => s.selected)
  const select = useModelsUi((s) => s.select)
  const openDialog = useModelsUi((s) => s.open)
  const { rows, now } = useLocalRows()
  const plan = useLocalPlan()
  const wide = useWide()
  const { data: moved, setData: setMoved } = useAsync(() => api.runs.migratedNotice(), [isUp(lemStatus), catalog.length])
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const words = useDeferredValue(query).trim().toLowerCase()
  useSyncEffect(() => {
    ensureLocal()
    ensureLemonade()
  }, [])
  useWindowKey((e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return
    if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return
    e.preventDefault()
    searchRef.current?.focus()
    searchRef.current?.select()
  })

  const { ready, other } = useMemo(() => groupRows(rows), [rows])
  const installed = useMemo(() => [...ready, ...other].filter((r) => rowMatches({ name: r.name, tags: localTags(r) }, words)), [ready, other, words])

  const missing = rows.find((r) => r.key === selectedKey && !r.onDisk && !r.dl && !r.error)
  const row = missing ? null : (rows.find((r) => r.key === selectedKey) ?? null)
  const choice = missing?.kind === 'runner' ? [...(plan?.choices ?? []), ...(plan?.big ?? [])].find((c) => c.key === `runner:${missing.runner.id}`) : undefined
  const found = !row && choice ? fromChoice(choice, catalog) : null
  const plain = missing && !choice ? missing : row
  const draft = useDraft(plain, plan?.room ?? null, now)

  const close = () => select(null)
  const panelActive = !!(plain?.name ?? found?.name)
  useWindowKey(
    (e) => {
      if (!wide || !panelActive || e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return
      e.preventDefault()
      e.stopPropagation()
      close()
    },
    [wide, panelActive],
    true
  )
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key)
    await fn()
    setBusy(null)
  }
  const rowAction = (r: LocalRow): ReactNode => {
    if (!r.onDisk || r.dl || (r.kind === 'lemonade' && r.model.labels.some((l) => l.toLowerCase() === 'on-demand'))) return null
    const on = isLive(r)
    return (
      <Button size="sm" loading={busy === r.key} aria-label={`${on ? 'Unload' : 'Load'} ${r.name}`} onClick={() => void run(r.key, () => setLoaded(r, !on, now))}>
        {on ? 'Unload' : 'Load'}
      </Button>
    )
  }

  const title = plain?.name ?? found?.name
  const preview = plain && !isLive(plain) && draft.needGB ? { name: plain.name, gb: draft.needGB } : null
  const panel = title && (
    <>
      <PanelHead name={title} tags={plain ? localTags(plain) : (found?.tags ?? [])} starKey={plain && plain.use !== 'other' ? starKeyOf(refOf(plain)) : undefined} onClose={close} />
      {plain ? <LoadPanel key={plain.key} row={plain} draft={draft} usage={usage} /> : found && <GetPanel key={found.key} found={found} onStarted={select} />}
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
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative w-[260px] max-w-full min-w-0 shrink mobile:w-full">
                <span className="sr-only">Find an installed model</span>
                <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
                <Input
                  ref={searchRef}
                  type="text"
                  role="searchbox"
                  className={query ? 'h-8 w-full pl-8 pr-8' : 'h-8 w-full pl-8'}
                  aria-label="Find an installed model"
                  placeholder="Find an installed model"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && query) {
                      e.preventDefault()
                      e.stopPropagation()
                      setQuery('')
                    }
                  }}
                  spellCheck={false}
                  autoComplete="off"
                />
                {query && (
                  <IconButton aria-label="Clear search" title="Clear search" className="absolute right-0.5 top-1/2 -translate-y-1/2" onClick={() => setQuery('')}>
                    <X size={13} aria-hidden="true" />
                  </IconButton>
                )}
              </label>
              <span className="flex-1" />
              <Button icon={<FolderOpen size={14} />} onClick={() => openDialog('addLocal', { fromDisk: true })}>
                Add a file
              </Button>
              <Button icon={<MagnifyingGlass size={14} />} onClick={() => openDialog('find')}>
                Search models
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
                <RowGroup
                  title="Installed"
                  items={installed}
                  first={24}
                  render={(r) => <ModelRow key={r.key} row={{ key: r.key, name: r.name, tags: localTags(r), ...localRow(r) }} selected={plain?.key === r.key} action={rowAction(r)} onPick={() => select(r.key)} />}
                />
                {!installed.length && (
                  <div className="grid justify-items-center gap-3 py-14 text-ui text-muted">
                    <p>{words ? 'No installed model matches that.' : `There are no models on ${HERE} yet.`}</p>
                    {words ? <Button onClick={() => setQuery('')}>Clear</Button> : <Button onClick={() => openDialog('find')}>Search models</Button>}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
        {wide && panel && (
          <aside aria-label="Load options" className="flex w-[350px] shrink-0 flex-col border-l border-line bg-panel [--window-controls:0px]">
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
