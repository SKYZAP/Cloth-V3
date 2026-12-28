import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, ArrowsClockwise, Cloud, Cpu, Desktop, DownloadSimple, MagnifyingGlass, X } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { api, useAsync } from '@/lib/api'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import type { SettingsRowId } from '@/lib/settings-rows'
import { sameRef, useApp } from '@/lib/store'
import { Button, Empty, IconButton, Input, Segmented } from '@/components/ui'
import { Inspector } from '@/components/Inspector'
import { active, progressKey } from '../run/shared'
import { openSettings } from '@/lib/settings-place'
import { Details } from './Details'
import { fromChoice } from './find'
import { GetPanel } from './GetPanel'
import { LoadPanel } from './LoadPanel'
import { foundRow, localRow } from './LocalModels'
import { ensureLemonade, isUp, useLemonade } from './lemonade'
import { ensureLocal, useLocal } from './local'
import { switchLemonade } from './localActions'
import { localTags, type LocalRow } from './localRows'
import { ModelRow, RowGroup, type RowView } from './ModelRow'
import { ModelsHeader, useUsage } from './ModelsHeader'
import { useLocalPlan } from './plan'
import { ago, buildRows, ctxLabel, fetchedTimes, markFetched, type Row } from './rows'
import { PanelHead } from './SidePanel'
import { byProvider, rowOrder, offerRows, withChoices } from './table'
import { TAG_LABEL, rowTags } from './tags'
import { useModelsUi } from './ui'
import { useDraft } from './useDraft'
import { useLocalRows } from './useLocalRows'
import { HERE, HERE_TITLE } from './words'

type Show = 'all' | 'local' | 'favourites'

const localKey = (r: Row) => (r.runner ? `r:${r.runner.id}` : r.provider?.runnerId === 'lemonade' ? `l:${r.id}` : null)
const toGet = (r: Row) => r.kind === 'offer' || (!!r.runner && !r.runner.modelPath)

export function LibraryPage() {
  const all = useApp((s) => s.providers)
  const settings = useApp((s) => s.settings)
  const loadProviders = useApp((s) => s.loadProviders)
  const runners = useLocal((s) => s.runners)
  const progress = useLocal((s) => s.progress)
  const pulls = useLemonade((s) => s.pulls)
  const catalog = useLemonade((s) => s.models)
  const lemStatus = useLemonade((s) => s.status)
  const selected = useModelsUi((s) => s.selected)
  const select = useModelsUi((s) => s.select)
  const plan = useLocalPlan()
  const usage = useUsage(5000)
  const { rows: local, now } = useLocalRows()
  const [q, setQ] = useState('')
  const [show, setShow] = useState<Show>('all')
  const [refreshing, setRefreshing] = useState(false)
  const [turningOn, setTurningOn] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  useWindowKey((e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return
    if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return
    e.preventDefault()
    searchRef.current?.focus()
    searchRef.current?.select()
  })
  const [inspecting, setInspecting] = useState(false)
  const [fetched, setFetched] = useState(fetchedTimes)
  const { data: evals } = useAsync(() => api.evals.history(), [], 'evals:history')
  useSyncEffect(() => {
    ensureLocal()
    ensureLemonade()
  }, [])

  const starred = useMemo(() => new Set(settings?.starredModels), [settings?.starredModels])
  const providers = useMemo(() => all.filter((p) => !p.runnerId || p.runnerId === 'lemonade'), [all])
  const locals = useMemo(() => new Map(local.map((r) => [r.key, r])), [local])
  const localOf = (r: Row): LocalRow | undefined => locals.get(localKey(r) ?? '')
  const rows = useMemo(() => [...withChoices(buildRows(all, runners), plan), ...(plan ? offerRows(plan) : [])], [all, runners, plan])
  const query = useDeferredValue(q).trim().toLowerCase()
  const usedFor = (r: Row): string | null =>
    sameRef(settings?.defaultModel, r.ref) ? 'Used for chats' : sameRef(settings?.imageModel, r.ref) ? 'Used for images' : sameRef(settings?.embeddingModel, r.ref) ? 'Used for search' : null
  const downloading = (r: Row) => !!active(r.runner ? progress[progressKey('model', r.runner.id)] : pulls[r.id])
  const words = query.split(/\s+/).filter(Boolean)
  const shown = rowOrder(
    rows.filter((r) => {
      if (toGet(r) && r.choice?.place === 'too-big' && !words.length) return false
      if (show === 'local' && r.kind === 'cloud') return false
      if (show === 'favourites' && !starred.has(r.starKey)) return false
      const text = `${r.name} ${r.id} ${r.source} ${rowTags(r).map((t) => TAG_LABEL[t]).join(' ')}`.toLowerCase()
      return words.every((w) => text.includes(w))
    }),
    (r) => (usedFor(r) ? 0 : starred.has(r.starKey) ? 1 : localOf(r)?.loaded ? 2 : 3)
  )
  const current = rows.find((r) => r.key === selected) ?? null
  const currentLocal = current ? localOf(current) : undefined
  const found = current?.choice && toGet(current) && !currentLocal?.dl && !currentLocal?.error ? fromChoice(current.choice, catalog) : null
  const loadable = !found && currentLocal ? currentLocal : null
  const draft = useDraft(loadable, plan?.room ?? null, now)

  const rowOf = (r: Row): RowView => {
    const base = { key: r.key, name: r.name, tags: rowTags(r), usedFor: usedFor(r), starred: starred.has(r.starKey) }
    const l = localOf(r)
    if (toGet(r) && r.choice && !downloading(r)) return { ...foundRow(fromChoice(r.choice, catalog)), ...base, usedFor: null }
    if (l) return { ...base, tags: localTags(l), ...localRow(l) }
    if (r.provider?.enabled === false) return { ...base, state: 'Turned off' }
    return { ...base, state: r.kind === 'cloud' && r.ctx ? `${ctxLabel(r.ctx)} context` : r.source }
  }
  const line = (r: Row) => (
    <ModelRow
      key={r.key}
      row={rowOf(r)}
      selected={inspecting && current?.key === r.key}
      onPick={() => {
        select(r.key)
        setInspecting(true)
      }}
    />
  )

  const targets = providers.filter((p) => p.enabled)
  const refresh = async () => {
    setRefreshing(true)
    const before = new Map(providers.map((p) => [p.id, new Set(p.models.map((m) => m.id))]))
    const done: string[] = []
    const lines: string[] = []
    for (const p of targets) {
      const next = await api.providers.refreshModels(p.id).catch((err) => {
        useApp.getState().toast(`${p.name}: ${err instanceof Error ? err.message : err}`, 'error')
        return null
      })
      if (!next) continue
      done.push(p.id)
      const fresh = next.models.filter((m) => !before.get(p.id)?.has(m.id)).length
      lines.push(`${p.name} list refreshed: ${next.models.length} models${fresh ? `, ${fresh} new` : ''}.`)
    }
    markFetched(done)
    setFetched(fetchedTimes())
    await loadProviders()
    await useLocal.getState().load().catch(warned('loading local models'))
    setRefreshing(false)
    if (lines.length === 1) useApp.getState().toast(lines[0], 'ok')
    else if (lines.length) useApp.getState().toast(`${lines.length} model lists refreshed.`, 'ok')
  }
  const times = targets.map((p) => fetched[p.id]).filter((t): t is number => !!t)
  const nothing = !rows.length && runners !== null
  const lemonadeOff = !!lemStatus?.installed && !isUp(lemStatus) && lemStatus.state !== 'starting' && show !== 'favourites'
  const filtered = !!query || show !== 'all'
  const close = () => setInspecting(false)

  return (
    <div className="flex h-full flex-col">
      <ModelsHeader />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 mobile:px-3 mobile:py-3">
        {nothing ? (
          <Empty
            icon={<Cpu size={20} />}
            title="No models yet"
            action={
              <Button variant="primary" onClick={() => useModelsUi.getState().open('find')}>
                Find a model
              </Button>
            }
          >
            Run one on {HERE}, or add a provider.
          </Empty>
        ) : (
          <div className="grid gap-5">
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative w-[280px] max-w-full mobile:w-full">
                <span className="sr-only">Find a model</span>
                <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
                <Input
                  ref={searchRef}
                  type="text"
                  role="searchbox"
                  className={q ? 'h-8 w-full pl-8 pr-8' : 'h-8 w-full pl-8'}
                  aria-label="Find a model"
                  placeholder="Find a model"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && q) {
                      e.preventDefault()
                      e.stopPropagation()
                      setQ('')
                    }
                  }}
                  spellCheck={false}
                  autoComplete="off"
                />
                {q && (
                  <IconButton aria-label="Clear search" title="Clear search" className="absolute right-0.5 top-1/2 -translate-y-1/2" onClick={() => setQ('')}>
                    <X size={13} aria-hidden="true" />
                  </IconButton>
                )}
              </label>
              <Segmented<Show>
                label="Show"
                value={show}
                onChange={setShow}
                items={[
                  { value: 'all', label: 'All' },
                  { value: 'local', label: 'Local' },
                  { value: 'favourites', label: 'Favourites' }
                ]}
              />
              <span className="flex-1" />
              <Button size="sm" variant="secondary" icon={<DownloadSimple size={14} aria-hidden="true" />} onClick={() => useModelsUi.getState().open('find')}>
                Find models
              </Button>
              <IconButton aria-label="Refresh the model lists" title={times.length ? `Refresh the model lists. Last fetched ${ago(Math.min(...times))}.` : 'Refresh the model lists'} disabled={refreshing || !targets.length} onClick={() => void refresh()}>
                <ArrowsClockwise size={15} className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} />
              </IconButton>
            </div>
            <Defaults />
            {lemonadeOff && (
              <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line bg-panel px-4 py-2.5 text-ui text-muted">
                <span className="min-w-0 flex-1">The model server is off, so its models are not listed.</span>
                <Button
                  size="sm"
                  loading={turningOn}
                  onClick={() => {
                    setTurningOn(true)
                    void switchLemonade(true).then(() => setTurningOn(false))
                  }}
                >
                  Turn on
                </Button>
              </div>
            )}
            <RowGroup title={HERE_TITLE} icon={<Desktop size={15} className="text-muted" aria-hidden="true" />} items={shown.filter((r) => r.kind !== 'cloud' && !toGet(r))} render={line} />
            {byProvider(shown).map((g) => (
              <RowGroup key={g.id} title={g.name} icon={<Cloud size={15} className="text-muted" aria-hidden="true" />} items={g.rows} first={8} render={line} />
            ))}
            <RowGroup title="Ready to download" icon={<DownloadSimple size={15} className="text-muted" aria-hidden="true" />} items={shown.filter(toGet)} first={8} render={line} />
            {!shown.length && (
              <div className="grid justify-items-center gap-3 py-14 text-ui text-muted">
                <p>{show === 'favourites' && !query ? 'No favourites yet. Open a model and star it.' : 'No models match.'}</p>
                {filtered && (
                  <Button
                    onClick={() => {
                      setQ('')
                      setShow('all')
                    }}
                  >
                    Show all models
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <Inspector open={inspecting && !!current} label={current?.name ?? 'Model'} onClose={close} width={390}>
        {current && (
          <>
            <PanelHead name={current.name} tags={rowOf(current).tags} starKey={found ? undefined : current.starKey} onClose={close} />
            {found ? (
              <GetPanel key={found.key} found={found} onStarted={(key) => select(rows.some((r) => r.key === key) ? key : current.key)} />
            ) : loadable ? (
              <LoadPanel key={loadable.key} row={loadable} draft={draft} usage={usage} />
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <Details key={current.key} row={current} rows={rows} evals={evals ?? []} />
              </div>
            )}
          </>
        )}
      </Inspector>
    </div>
  )
}

function Defaults() {
  const settings = useApp((s) => s.settings)
  const items: [string, string, SettingsRowId][] = [
    ['Chats', settings?.defaultModel?.modelId ?? 'Not set', 'defaultModel'],
    ['Images', settings?.imageModel?.modelId ?? 'Picked for you', 'imageModel'],
    ['Document search', settings?.embeddingModel?.modelId ?? 'Keywords only', 'embeddingModel']
  ]
  return (
    <div role="group" aria-label="Default models" className="grid grid-cols-3 gap-px overflow-hidden rounded-[12px] border border-line bg-line mobile:grid-cols-1">
      {items.map(([label, value, rowId]) => (
        <button
          key={label}
          type="button"
          onClick={() => openSettings(rowId)}
          title={`Change the model for ${label.toLowerCase()}`}
          className="flex min-w-0 items-center gap-3 bg-panel px-4 py-3 text-left text-ui outline-none transition-colors hover:bg-card focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
        >
          <span className="shrink-0 text-muted">{label}</span>
          <span className="min-w-0 flex-1 truncate font-semibold text-fg" translate="no">
            {value}
          </span>
          <ArrowUpRight size={14} className="shrink-0 text-dim" aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}
