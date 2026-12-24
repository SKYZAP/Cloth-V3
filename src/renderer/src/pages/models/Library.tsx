import { useDeferredValue, useMemo, useState } from 'react'
import { Cpu, MagnifyingGlass } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { api, useAsync } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { sameRef, useApp } from '@/lib/store'
import { Button, Empty, Input, Segmented, Select } from '@/components/ui'
import { Inspector, InspectorHead } from '@/components/Inspector'
import { active, progressKey } from '../run/shared'
import { openSettingsSection } from '../Settings'
import { Details } from './Details'
import { ModelTable } from './ModelTable'
import { ModelsHeader } from './ModelsHeader'
import { OfferDetails } from './OfferDetails'
import { ensureLemonade, isUp, useLemonade } from './lemonade'
import { ensureLocal, useLocal } from './local'
import { downloadChoice, switchLemonade } from './localActions'
import { useLocalPlan } from './plan'
import { CAN_DO, ago, buildRows, fetchedTimes, isLocalUrl, isRunning, markFetched, matchesChip, matchesSource, saveSort, savedSort, type CapFilter, type Row } from './rows'
import { offerRows, rowStatus, sortRows, withChoices, type RowStatus } from './table'
import { useModelsUi, type SourceFilter } from './ui'
import { Here } from './words'

type Show = 'all' | 'ready' | 'here' | 'cloud'

const sourceValue = (s: SourceFilter) => ('id' in s ? s.id : s.kind)

function useRowStatus(): (r: Row) => RowStatus {
  const settings = useApp((s) => s.settings)
  const statuses = useLocal((s) => s.statuses)
  const progress = useLocal((s) => s.progress)
  const loaded = useLemonade((s) => s.status?.loadedModels)
  const pulls = useLemonade((s) => s.pulls)
  return useMemo(() => {
    const inUse = new Set((loaded ?? []).map((m) => m.model_name))
    return (r) => {
      const dl = active(r.runner ? progress[progressKey('model', r.runner.id)] : r.provider?.runnerId === 'lemonade' || r.kind === 'offer' ? pulls[r.id] : undefined)
      const lemonade = r.provider?.runnerId === 'lemonade'
      const isDefault = [settings?.defaultModel, settings?.embeddingModel, settings?.imageModel].some((m) => sameRef(m, r.ref))
      const here = r.runner || lemonade
      return rowStatus(r, {
        ...(dl ? { downloading: dl.total ? Math.floor((dl.received / dl.total) * 100) : null } : {}),
        starting: !!r.runner && statuses[r.runner.id]?.state === 'starting',
        inUse: r.runner ? isRunning(statuses[r.runner.id]) : lemonade ? inUse.has(r.id) : !here && isDefault && !!r.provider?.enabled
      })
    }
  }, [settings?.defaultModel, settings?.embeddingModel, settings?.imageModel, statuses, progress, loaded, pulls])
}

export function LibraryPage() {
  const all = useApp((s) => s.providers)
  const loadProviders = useApp((s) => s.loadProviders)
  const starredList = useApp((s) => s.settings?.starredModels)
  const updateSettings = useApp((s) => s.updateSettings)
  const runners = useLocal((s) => s.runners)
  const lemStatus = useLemonade((s) => s.status)
  const chosenSource = useModelsUi((s) => s.source)
  const setSource = useModelsUi((s) => s.setSource)
  const selected = useModelsUi((s) => s.selected)
  const select = useModelsUi((s) => s.select)
  const openDialog = useModelsUi((s) => s.open)
  const plan = useLocalPlan()
  const status = useRowStatus()
  const [q, setQ] = useState('')
  const [show, setShow] = useState<Show>('all')
  const [can, setCan] = useState<CapFilter>('any')
  const [sort, setSort] = useState(savedSort)
  const [refreshing, setRefreshing] = useState(false)
  const [turningOn, setTurningOn] = useState(false)
  const [starting, setStarting] = useState<string | null>(null)
  const [inspecting, setInspecting] = useState(false)
  const [fetched, setFetched] = useState(fetchedTimes)
  const { data: evals } = useAsync(() => api.evals.history(), [], 'evals:history')
  useSyncEffect(() => {
    ensureLocal()
    ensureLemonade()
  }, [])

  const starred = useMemo(() => new Set(starredList ?? []), [starredList])
  const providers = useMemo(() => all.filter((p) => !p.runnerId || p.runnerId === 'lemonade'), [all])
  const source: SourceFilter = 'id' in chosenSource && !providers.some((p) => p.id === chosenSource.id) ? { kind: 'all' } : chosenSource
  const rows = useMemo(() => [...withChoices(buildRows(all, runners), plan), ...(plan ? offerRows(plan) : [])], [all, runners, plan])
  const query = useDeferredValue(q).trim().toLowerCase()
  const shown = useMemo(() => {
    const inShow = (r: Row) => {
      if (show === 'all') return true
      if (show === 'ready') return ['use', 'ready'].includes(status(r).kind)
      return (r.kind === 'cloud') === (show === 'cloud')
    }
    return sortRows(rows.filter((r) => inShow(r) && matchesChip(r, can) && matchesSource(r, source, starred) && (!query || `${r.name} ${r.id} ${r.source}`.toLowerCase().includes(query))), sort, status)
  }, [rows, show, can, source, starred, query, sort, status])
  const current = rows.find((r) => r.key === selected) ?? null

  const toggleStar = (r: Row) => {
    const now = useApp.getState().settings?.starredModels ?? []
    void updateSettings({ starredModels: now.includes(r.starKey) ? now.filter((k) => k !== r.starKey) : [...now, r.starKey] })
  }
  const download = async (r: Row) => {
    if (!r.choice) return
    setStarting(r.key)
    const started = await downloadChoice(r.choice)
    if (r.choice.source === 'hub') await started?.done
    setStarting(null)
  }

  const targets = 'id' in source ? providers.filter((p) => p.id === source.id) : providers.filter((p) => p.enabled)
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
  const lemonadeOff = !!lemStatus?.installed && !isUp(lemStatus) && lemStatus.state !== 'starting' && show !== 'cloud'

  return (
    <div className="flex h-full flex-col">
      <ModelsHeader />
      <div className="@container min-h-0 flex-1 overflow-y-auto px-5 py-4 mobile:px-3 mobile:py-3">
        <section aria-label="Models" className="grid gap-3.5">
          {nothing ? (
            <Empty
              icon={<Cpu size={20} />}
              title="No models yet"
              action={
                <Button variant="primary" onClick={() => openDialog('add')}>
                  Add a model
                </Button>
              }
            >
              Run one on {Here.charAt(0).toLowerCase()}
              {Here.slice(1)}, or connect an account.
            </Empty>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <label className="relative w-[280px] max-w-full mobile:w-full">
                  <span className="sr-only">Search models</span>
                  <MagnifyingGlass size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
                  <Input type="search" className="h-8 w-full pl-7" aria-label="Search models" placeholder={`Search ${rows.length} models`} value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} autoComplete="off" />
                </label>
                <div role="group" aria-label="Show">
                  <Segmented<Show>
                    value={show}
                    onChange={setShow}
                    items={[
                      { value: 'all', label: 'All' },
                      { value: 'ready', label: 'Ready now' },
                      { value: 'here', label: Here },
                      { value: 'cloud', label: 'Cloud' }
                    ]}
                  />
                </div>
                <span className="flex-1" />
                <Select
                  aria-label="Provider"
                  className="w-auto max-w-[200px]"
                  value={sourceValue(source)}
                  onChange={(e) => {
                    const p = providers.find((x) => x.id === e.target.value)
                    setSource(p ? { kind: isLocalUrl(p.baseUrl) ? 'server' : 'provider', id: p.id } : { kind: e.target.value === 'favourites' ? 'favourites' : 'all' })
                  }}
                >
                  <option value="all">Any provider</option>
                  <option value="favourites">Favourites</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.enabled ? '' : ', turned off'}
                    </option>
                  ))}
                </Select>
                <Select aria-label="Can do" className="w-auto" value={can} onChange={(e) => setCan(CAN_DO.find((c) => c.id === e.target.value)?.id ?? 'any')}>
                  {CAN_DO.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </div>
              {lemonadeOff && (
                <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line bg-panel px-4 py-2.5 text-ui text-muted">
                  <span className="min-w-0 flex-1">Lemonade is off, so its models are not listed.</span>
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
              {shown.length ? (
                <ModelTable
                  rows={shown}
                  currentKey={inspecting ? (current?.key ?? null) : null}
                  starred={starred}
                  status={status}
                  sort={sort}
                  busy={starting}
                  onSort={(next) => {
                    setSort(next)
                    saveSort(next)
                  }}
                  onPick={(r) => {
                    select(r.key)
                    setInspecting(true)
                  }}
                  onStar={toggleStar}
                  onDownload={(r) => void download(r)}
                />
              ) : (
                <p className="rounded-[12px] border border-line bg-panel py-8 text-center text-ui text-dim">
                  {source.kind === 'favourites' && !query && can === 'any' && show === 'all' ? 'No favourites yet. Star the models you use most; they come first in every model picker.' : 'No models match.'}
                </p>
              )}
              <Defaults />
              <div className="flex items-center justify-end gap-2 text-caption text-dim">
                {times.length > 0 && `Provider lists fetched ${ago(Math.min(...times))}.`}
                <Button size="sm" variant="ghost" loading={refreshing} disabled={!targets.length} onClick={() => void refresh()}>
                  Refresh lists
                </Button>
              </div>
            </>
          )}
        </section>
      </div>
      <Inspector open={inspecting && !!current} label={current?.name ?? 'Model'} onClose={() => setInspecting(false)} width={420}>
        <InspectorHead title={<span translate="no">{current?.name}</span>} sub={current?.source} onClose={() => setInspecting(false)} />
        <div className="min-h-0 flex-1 overflow-y-auto">
          {current?.kind === 'offer' ? (
            <OfferDetails key={current.key} row={current} status={status(current)} busy={starting === current.key} onDownload={() => void download(current)} />
          ) : (
            current && <Details key={current.key} row={current} rows={rows} evals={evals ?? []} />
          )}
        </div>
      </Inspector>
    </div>
  )
}

function Defaults() {
  const settings = useApp((s) => s.settings)
  const items = [
    ['Chat', settings?.defaultModel?.modelId ?? 'Not set'],
    ['Images', settings?.imageModel?.modelId ?? 'Picked for you'],
    ['Search', settings?.embeddingModel?.modelId ?? 'Keywords only']
  ]
  return (
    <div role="group" aria-label="Default models" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[12px] border border-line bg-panel px-4 py-3 text-ui">
      <Cpu size={15} className="text-muted" aria-hidden="true" />
      <span className="text-muted">Used for</span>
      {items.map(([label, value]) => (
        <span key={label} className="flex min-w-0 max-w-full gap-1 text-fg">
          {label}:
          <span className="truncate font-semibold" translate="no" title={value}>
            {value}
          </span>
        </span>
      ))}
      <span className="flex-1" />
      <button type="button" onClick={() => openSettingsSection('models')} className="rounded text-crimson-text outline-none hover:underline focus-visible:ring-2 focus-visible:ring-crimson-line">
        Change defaults
      </button>
    </div>
  )
}
