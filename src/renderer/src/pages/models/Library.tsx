import { useDeferredValue, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { ArrowsClockwise, ArrowsDownUp, Cpu, DownloadSimple, MagnifyingGlass, WarningCircle, X } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import type { Provider } from '@shared/types'
import { api, useAsync } from '@/lib/api'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { useApp } from '@/lib/store'
import { Button, Empty, IconButton, Input } from '@/components/ui'
import { Inspector } from '@/components/Inspector'
import { active, progressKey } from '../run/shared'
import { Defaults } from './Defaults'
import { CompareDialog, ConnectionDialog, Details } from './Details'
import { FamilyRow, useDefaultFor, versionOf } from './FamilyRow'
import { fromChoice } from './find'
import { GetPanel } from './GetPanel'
import { LoadPanel } from './LoadPanel'
import { foundRow, localRow } from './LocalModels'
import { ensureLemonade, isUp, useLemonade } from './lemonade'
import { ensureLocal, useLocal } from './local'
import { switchLemonade } from './localActions'
import { localTags, type LocalRow } from './localRows'
import type { RowView } from './ModelRow'
import { ModelsHeader, useUsage } from './ModelsHeader'
import { useLocalPlan } from './plan'
import { ago, buildRows, ctxLabel, fetchedTimes, markFetched, type Row } from './rows'
import { PanelHead } from './SidePanel'
import { CAN, byProvider, canDo, families, offerRows, rowOrder, withChoices, type Cap } from './table'
import { TAG_LABEL, rowTags } from './tags'
import { useModelsUi } from './ui'
import { useDraft } from './useDraft'
import { useLocalRows } from './useLocalRows'
import { HERE, HERE_TITLE } from './words'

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
  const [need, setNeed] = useState<Cap[]>([])
  const [favourites, setFavourites] = useState(false)
  const [byContext, setByContext] = useState(false)
  const [at, setAt] = useState<string | null>(null)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [comparing, setComparing] = useState<Row | null>(null)
  const [keyOf, setKeyOf] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const badKeys = useModelsUi((s) => s.badKeys)
  const versions = useModelsUi((s) => s.versions)
  const defaultFor = useDefaultFor()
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
  const downloading = (r: Row) => !!active(r.runner ? progress[progressKey('model', r.runner.id)] : pulls[r.id])
  const words = query.split(/\s+/).filter(Boolean)
  const shown = rows.filter((r) => {
    if (toGet(r) && r.choice?.place === 'too-big' && !words.length) return false
    if (favourites && !starred.has(r.starKey)) return false
    if (!need.every((c) => r.caps.includes(c))) return false
    const text = `${r.name} ${r.id} ${r.source} ${canDo(r)} ${rowTags(r).map((t) => TAG_LABEL[t]).join(' ')}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })
  const ordered = rowOrder(shown, (r) => (byContext ? -(r.ctx ?? 0) : 0))
  const groups = [
    { id: 'here', name: HERE_TITLE, provider: null, rows: ordered.filter((r) => r.kind !== 'cloud' && !toGet(r)) },
    ...byProvider(ordered).map((g) => ({ ...g, provider: g.rows[0].provider ?? null })),
    { id: 'get', name: 'Ready to download', provider: null, rows: ordered.filter(toGet) }
  ].filter((g) => g.rows.length)
  const current = rows.find((r) => r.key === selected) ?? null
  const currentLocal = current ? localOf(current) : undefined
  const found = current?.choice && toGet(current) && !currentLocal?.dl && !currentLocal?.error ? fromChoice(current.choice, catalog) : null
  const loadable = !found && currentLocal ? currentLocal : null
  const draft = useDraft(loadable, plan?.room ?? null, now)

  const rowOf = (r: Row): Pick<RowView, 'state' | 'tone' | 'percent'> => {
    const l = localOf(r)
    if (toGet(r) && r.choice && !downloading(r)) return foundRow(fromChoice(r.choice, catalog))
    if (l) return localRow(l)
    if (r.provider?.enabled === false) return { state: 'Turned off' }
    return { state: r.ctx ? ctxLabel(r.ctx) : r.caps.includes('image') ? '' : 'Context unknown' }
  }
  const blockedOf = (p: Provider | null): string | null =>
    !p || p.runnerId ? null : p.enabled === false ? `Turn on ${p.name} to use this model` : badKeys[p.id] ? `Change the ${p.name} key to use this model` : p.authType === 'api_key' && !p.hasApiKey && p.builtinProviderId ? `Add a ${p.name} key to use this model` : null
  const jump = (id: string) => {
    const box = list.current
    const to = box?.querySelector<HTMLElement>(`[data-provider="${CSS.escape(id)}"]`)
    setAt(id)
    if (box && to) box.scrollTop = to.offsetTop
  }
  const scrolled = () => {
    const box = list.current
    const here = box && [...box.querySelectorAll<HTMLElement>('[data-provider]')].filter((s) => s.offsetTop <= box.scrollTop + 8).pop()?.dataset.provider
    if (here && here !== at) setAt(here)
  }
  const atNow = groups.some((g) => g.id === at) ? at : groups[0]?.id
  const editing = keyOf ? all.find((p) => p.id === keyOf) : undefined

  const targets = providers.filter((p) => p.enabled)
  const refresh = async () => {
    setRefreshing(true)
    const before = new Map(providers.map((p) => [p.id, new Set(p.models.map((m) => m.id))]))
    const done: string[] = []
    const lines: string[] = []
    for (const p of targets) {
      const next = await api.providers.refreshModels(p.id).catch((err) => {
        const text = err instanceof Error ? err.message : String(err)
        if (/\b40[13]\b|unauthori[sz]ed|invalid.{0,12}key/i.test(text)) useModelsUi.getState().setBadKey(p.id, true)
        useApp.getState().toast(`${p.name}: ${text}`, 'error')
        return null
      })
      if (!next) continue
      useModelsUi.getState().setBadKey(p.id, false)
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
  const lemonadeOff = !!lemStatus?.installed && !isUp(lemStatus) && lemStatus.state !== 'starting' && !favourites
  const filtered = !!query || !!need.length || favourites
  const close = () => setInspecting(false)

  return (
    <div className="flex h-full flex-col">
      <ModelsHeader />
      {nothing ? (
        <div className="min-h-0 flex-1">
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
        </div>
      ) : (
        <>
          <Defaults rows={rows} />
          <div className="flex min-h-0 flex-1">
            <nav aria-label="Jump to a provider" className="w-[200px] shrink-0 overflow-y-auto border-r border-line px-3 py-4 max-[960px]:hidden">
              <h2 className="px-3 pb-2 text-caption font-medium text-muted">Jump to</h2>
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  aria-current={atNow === g.id ? 'true' : undefined}
                  onClick={() => jump(g.id)}
                  className={clsx('flex h-9 w-full items-center gap-2 rounded-lg px-3 text-left text-ui text-fg outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line', atNow === g.id ? 'bg-elev-2' : 'hover:bg-elev')}
                >
                  <span className="min-w-0 flex-1 truncate" title={g.name}>
                    {g.name}
                  </span>
                  {g.provider && badKeys[g.provider.id] && <WarningCircle size={15} className="shrink-0 text-danger-hi" aria-label="Key rejected" />}
                  <span className="shrink-0 text-caption tabular-nums text-muted">{g.rows.length}</span>
                </button>
              ))}
            </nav>
            <div className="@container flex min-w-0 flex-1 flex-col">
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-5 py-3">
          <label className="relative w-[220px] max-w-full mobile:w-full">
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
                <div role="group" aria-label="Show models with" className="flex flex-wrap gap-1.5">
                  {CAN.map((c) => (
                    <Chip key={c.cap} on={need.includes(c.cap)} onClick={() => setNeed((n) => (n.includes(c.cap) ? n.filter((x) => x !== c.cap) : [...n, c.cap]))}>
                      {c.label}
                    </Chip>
                  ))}
                  {(starred.size > 0 || favourites) && (
                    <Chip on={favourites} onClick={() => setFavourites(!favourites)}>
                      Favourites
                    </Chip>
                  )}
                </div>
                <span className="flex-1" />
                <Button variant="ghost" icon={<ArrowsDownUp size={14} aria-hidden="true" />} title="Change the order" onClick={() => setByContext(!byContext)}>
                  {byContext ? 'Largest context' : 'Name'}
                </Button>
                <Button icon={<DownloadSimple size={14} aria-hidden="true" />} onClick={() => useModelsUi.getState().open('find')}>
                  Find models
                </Button>
                <IconButton aria-label="Refresh the model lists" title={times.length ? `Refresh the model lists. Last fetched ${ago(Math.min(...times))}.` : 'Refresh the model lists'} disabled={refreshing || !targets.length} onClick={() => void refresh()}>
                  <ArrowsClockwise size={15} className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} />
                </IconButton>
              </div>
              {lemonadeOff && (
                <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line bg-panel px-5 py-2 text-ui text-muted">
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
              <div ref={list} onScroll={scrolled} className="relative min-h-0 flex-1 overflow-y-auto">
                {groups.map((g) => (
                  <section key={g.id} data-provider={g.id} aria-label={g.name}>
                    <div className="sticky top-0 z-[2] flex h-11 items-center gap-3 border-b border-line bg-elev px-5 text-ui text-muted">
                      <h2 className="truncate text-body font-medium text-fg">{g.name}</h2>
                      <span className="tabular-nums">{g.rows.length}</span>
                      <span className="flex-1" />
                      {g.provider && badKeys[g.provider.id] && <span className="text-danger-hi">Key rejected</span>}
                      {g.provider && (
                        <Button size="sm" variant={badKeys[g.provider.id] ? 'secondary' : 'ghost'} aria-label={`${badKeys[g.provider.id] ? 'Change the key of' : 'Edit the connection of'} ${g.name}`} onClick={() => setKeyOf(g.provider!.id)}>
                          {badKeys[g.provider.id] ? 'Change key' : 'Edit'}
                        </Button>
                      )}
                    </div>
                    {families(g.rows).map((f) => {
                      const row = versionOf(f, versions[f.key], (r) => !!defaultFor(r))
                      return (
                        <FamilyRow
                          key={f.key}
                          family={f}
                          view={rowOf(row)}
                          open={openKey === f.key}
                          blocked={blockedOf(g.provider)}
                          toGet={toGet(row) && !downloading(row)}
                          onToggle={() => setOpenKey(openKey === f.key ? null : f.key)}
                          onCompare={setComparing}
                          onMore={(r) => {
                            select(r.key)
                            setInspecting(true)
                          }}
                        />
                      )
                    })}
                  </section>
                ))}
                {!groups.length && (
                  <div className="grid justify-items-center gap-3 py-14 text-ui text-muted">
                    <p>{favourites && !query ? 'No favourites match. Open a model and star it.' : 'No models match.'}</p>
                    {filtered && (
                      <Button
                        onClick={() => {
                          setQ('')
                          setNeed([])
                          setFavourites(false)
                        }}
                      >
                        Show all models
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
      {comparing && <CompareDialog open row={comparing} rows={rows} onClose={() => setComparing(null)} />}
      {editing && (
        <ConnectionDialog
          key={editing.id}
          open
          provider={editing}
          onClose={() => {
            useModelsUi.getState().setBadKey(editing.id, false)
            setKeyOf(null)
          }}
        />
      )}
      <Inspector open={inspecting && !!current} label={current?.name ?? 'Model'} onClose={close} width={390}>
        {current && (
          <>
            <PanelHead name={current.name} tags={currentLocal ? localTags(currentLocal) : rowTags(current)} starKey={found ? undefined : current.starKey} onClose={close} />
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

function Chip({ on, onClick, children }: { on: boolean; onClick(): void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={clsx('h-8 rounded-lg border px-3 text-ui text-fg outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line', on ? 'border-muted bg-elev-2' : 'border-line-strong hover:bg-elev')}
    >
      {children}
    </button>
  )
}
