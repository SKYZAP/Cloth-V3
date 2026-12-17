import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { CaretDoubleRight, Check, Copy, Cpu, MagnifyingGlass, SidebarSimple, Star, X } from '@phosphor-icons/react'
import { contextIsGuess } from '@shared/types'
import type { EvalSuiteReport } from '../../../../main/evals'
import { api, useEvent } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { Button, Chip, Dot, Empty, Input, Select } from '@/components/ui'
import { Inspector, InspectorHead } from '@/components/Inspector'
import { useNarrow } from '../run/shared'
import { Details } from './Details'
import { ModelsHeader } from './ModelsHeader'
import { ensureLocal, useLocal } from './local'
import { openSettingsSection } from '../Settings'
import { CAP_LABEL, CAP_TONE, CHIPS, ago, buildRows, ctxLabel, fetchedTimes, isLocalUrl, isRunning, markFetched, matchesChip, matchesSource, priceLabel, type CapFilter, type Row } from './rows'
import { useModelsUi, type SourceFilter } from './ui'

const sameSource = (a: SourceFilter, b: SourceFilter) => a.kind === b.kind && ('id' in a ? a.id : '') === ('id' in b ? b.id : '')

/** Tiles a lane shows before "Show N more". */
const LANE_LIMIT = 11
const COLLAPSED = 'cloth.models.detailsCollapsed'

/** One provider's models: a cloud provider, a server on this PC, or this PC's llama.cpp models. */
interface Lane {
  key: string
  name: string
  initial: string
  local: boolean
  status: string
  live: boolean
  rows: Row[]
}

/** Models › Library: every model as a tile, in a lane per provider, with the selected one's details in a sidebar. */
export function LibraryPage({ llama }: { llama?: boolean }) {
  const all = useApp((s) => s.providers)
  const loadProviders = useApp((s) => s.loadProviders)
  const setPage = useApp((s) => s.setPage)
  const settings = useApp((s) => s.settings)
  const starredList = settings?.starredModels
  const updateSettings = useApp((s) => s.updateSettings)
  const runners = useLocal((s) => s.runners)
  const statuses = useLocal((s) => s.statuses)
  const source = useModelsUi((s) => s.source)
  const setSource = useModelsUi((s) => s.setSource)
  const selected = useModelsUi((s) => s.selected)
  const select = useModelsUi((s) => s.select)
  const logsFor = useModelsUi((s) => s.logsFor)
  const openDialog = useModelsUi((s) => s.open)
  const narrow = useNarrow()
  const [q, setQ] = useState('')
  const [chip, setChip] = useState<CapFilter>('any')
  const [refreshing, setRefreshing] = useState(false)
  const [fetched, setFetched] = useState(fetchedTimes)
  const [evals, setEvals] = useCachedState<EvalSuiteReport[]>('evals:history', [])
  const [inspecting, setInspecting] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [collapsed, setCollapsedState] = useState(() => localStorage.getItem(COLLAPSED) === '1')
  const setCollapsed = (v: boolean) => {
    setCollapsedState(v)
    localStorage.setItem(COLLAPSED, v ? '1' : '0')
  }

  useEffect(ensureLocal, [])
  // The old Run page's deep link (onboarding's "run a model on this PC") opens on llama.cpp.
  useEffect(() => {
    if (llama) setSource({ kind: 'llama' })
  }, [llama]) // eslint-disable-line react-hooks/exhaustive-deps
  const loadEvals = () => void api.evals.history().then(setEvals, () => undefined)
  useEffect(loadEvals, [])

  const starred = useMemo(() => new Set(starredList ?? []), [starredList])
  // llama.cpp runners get their own lane below; Lemonade Server (also runner-backed) is listed like any local server.
  const providers = useMemo(() => all.filter((p) => !p.runnerId || p.runnerId === 'lemonade'), [all])
  const cloud = providers.filter((p) => !isLocalUrl(p.baseUrl))
  const servers = providers.filter((p) => isLocalUrl(p.baseUrl))
  const rows = useMemo(() => buildRows(all, runners), [all, runners])
  const deferredQ = useDeferredValue(q)
  const query = deferredQ.trim().toLowerCase()
  const shown = useMemo(
    () => rows.filter((r) => matchesSource(r, source, starred) && matchesChip(r, chip) && (!query || `${r.id} ${r.source}`.toLowerCase().includes(query))),
    [rows, source, starred, chip, query]
  )
  const current = rows.find((r) => r.key === selected) ?? shown[0] ?? null

  // A source that's gone (provider removed) goes back to all models.
  useEffect(() => {
    if ((source.kind === 'provider' || source.kind === 'server') && !providers.some((p) => p.id === source.id)) setSource({ kind: 'all' })
  }, [providers, source]) // eslint-disable-line react-hooks/exhaustive-deps

  const runnerCount = runners?.length ?? 0
  const runningCount = runners?.filter((r) => isRunning(statuses[r.id])).length ?? 0

  const lanes = useMemo(() => {
    const out = new Map<string, Lane>()
    for (const r of shown) {
      const key = r.kind === 'runner' ? 'llama' : r.provider!.id
      let lane = out.get(key)
      if (!lane) {
        const p = r.provider
        lane =
          r.kind === 'runner' || !p
            ? { key, name: 'llama.cpp', initial: 'L', local: true, status: `${runnerCount} on this PC${runningCount ? `, ${runningCount} running` : ''}`, live: runningCount > 0, rows: [] }
            : {
                key,
                name: p.name,
                initial: p.name.trim().charAt(0).toUpperCase() || '?',
                local: r.kind === 'server',
                status: `${p.models.length} models${r.kind === 'server' ? ' on this PC' : ''}${p.enabled ? '' : ', turned off'}`,
                live: p.enabled && p.models.length > 0,
                rows: []
              }
        out.set(key, lane)
      }
      lane.rows.push(r)
    }
    return [...out.values()]
  }, [shown, runnerCount, runningCount])

  const toggleStar = (r: Row) => {
    const now = useApp.getState().settings?.starredModels ?? []
    void updateSettings({ starredModels: now.includes(r.starKey) ? now.filter((k) => k !== r.starKey) : [...now, r.starKey] })
  }

  // Refresh: the providers in view (all of them, or the one chosen), and this PC's runners.
  const refreshTargets = source.kind === 'provider' || source.kind === 'server' ? providers.filter((p) => p.id === source.id) : source.kind === 'llama' ? [] : providers.filter((p) => p.enabled)
  const refresh = async () => {
    setRefreshing(true)
    const before = new Map(providers.map((p) => [p.id, new Set(p.models.map((m) => m.id))]))
    const done: string[] = []
    const lines: string[] = []
    for (const p of refreshTargets) {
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
    await useLocal.getState().load().catch(() => undefined)
    setRefreshing(false)
    if (lines.length === 1) useApp.getState().toast(lines[0], 'ok')
    else if (lines.length) useApp.getState().toast(`${lines.length} model lists refreshed.`, 'ok')
  }
  const fetchedLine = (() => {
    const times = refreshTargets.map((p) => fetched[p.id]).filter((t): t is number => !!t)
    if (!refreshTargets.length) return source.kind === 'llama' ? 'Models on this PC' : ''
    if (!times.length) return 'Lists not fetched here yet'
    const oldest = Math.min(...times)
    const name = refreshTargets.length === 1 ? `${refreshTargets[0].name} list` : 'Lists'
    return `${name} fetched ${ago(oldest)}`
  })()

  const sources: { filter: SourceFilter; name: string; count: number }[] = [
    { filter: { kind: 'all' }, name: 'All providers', count: rows.length },
    { filter: { kind: 'favourites' }, name: 'Favourites', count: rows.filter((r) => starred.has(r.starKey)).length },
    ...cloud.map((p) => ({ filter: { kind: 'provider', id: p.id } as SourceFilter, name: p.name, count: p.models.length })),
    { filter: { kind: 'llama' }, name: 'llama.cpp', count: runnerCount },
    ...servers.map((p) => ({ filter: { kind: 'server', id: p.id } as SourceFilter, name: `${p.name}, this PC`, count: p.models.length }))
  ]

  const pick = (r: Row) => {
    select(r.key)
    if (narrow) setInspecting(true)
    else if (collapsed) setCollapsed(false)
  }

  const nothing = !rows.length && runners !== null
  const details = current && <Details key={current.key} row={current} rows={rows} evals={evals} onEvalsChanged={loadEvals} />
  const logRunner = runners?.find((r) => r.id === logsFor) ?? null

  return (
    <div className="flex h-full flex-col">
      <ModelsHeader />
      <div className="flex min-h-0 flex-1">
        <section aria-label="Models" className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-5 py-3">
            <label className="relative mr-1 w-[260px] max-w-full">
              <span className="sr-only">Search models</span>
              <MagnifyingGlass size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
              <Input type="search" className="h-8 w-full pl-7" aria-label="Search models" placeholder={`Search ${rows.length} models…`} value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} autoComplete="off" />
            </label>
            <Select
              pill
              aria-label="Provider"
              className="mr-1 w-auto"
              value={sources.findIndex((s) => sameSource(source, s.filter))}
              onChange={(e) => {
                const s = sources[Number(e.target.value)]
                if (s) setSource(s.filter)
              }}
            >
              {sources.map((s, i) => (
                <option key={i} value={i}>
                  {s.name} ({s.count})
                </option>
              ))}
            </Select>
            {CHIPS.map((c) => (
              <Chip key={c.id} on={chip === c.id} onClick={() => setChip(c.id)} className="text-caption">
                {c.label}
              </Chip>
            ))}
            <span className="flex-1" />
            <span className="text-caption text-dim">{fetchedLine}</span>
            <Button size="sm" variant="outline" loading={refreshing} onClick={() => void refresh()}>
              Refresh
            </Button>
          </div>

          <div className="min-h-0 flex-1 overflow-auto">
            {nothing ? (
              <Empty
                icon={<Cpu size={20} />}
                title="No models yet"
                action={
                  <div className="flex gap-2">
                    <Button onClick={() => openDialog('addLocal')}>Add local model</Button>
                    <Button variant="primary" onClick={() => openDialog('addProvider')}>
                      Add provider
                    </Button>
                  </div>
                }
              >
                Connect OpenAI, Anthropic or a server on this PC, or run a model here with llama.cpp.
              </Empty>
            ) : (
              <div className="mx-auto max-w-5xl space-y-5 px-5 py-5">
                {/* Role defaults strip (Cursor Settings › Models) */}
                <div className="grid grid-cols-1 divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                  {(
                    [
                      ['Default Chat', settings?.defaultModel?.modelId ?? 'Not set'],
                      ['Embeddings', settings?.embeddingModel?.modelId ?? 'BM25 fallback'],
                      ['Images', settings?.imageModel?.modelId ?? 'Auto']
                    ] as const
                  ).map(([label, val]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => openSettingsSection('models')}
                      className="flex flex-col items-start px-4 py-3 text-left transition-colors hover:bg-elev focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
                    >
                      <span className="text-caption text-dim">{label}</span>
                      <span className="mt-0.5 max-w-full truncate font-mono text-ui font-medium text-fg">{val}</span>
                    </button>
                  ))}
                </div>

                {lanes.map((lane) => {
                  const open = expanded.has(lane.key) || !!query
                  const more = lane.rows.length - LANE_LIMIT
                  const visible = open || more <= 1 ? lane.rows : lane.rows.slice(0, LANE_LIMIT)
                  return (
                    <section key={lane.key} aria-label={lane.name} className="overflow-hidden rounded-xl border border-line bg-panel">
                      <div className="flex flex-wrap items-center gap-2.5 border-b border-line bg-bg/45 px-4 py-2.5">
                        <Initial lane={lane} />
                        <h2 className="text-body font-semibold text-fg">{lane.name}</h2>
                        <span className="flex items-center gap-1.5 text-caption text-dim">
                          <Dot tone={lane.live ? 'ok' : 'dim'} />
                          {lane.status}
                        </span>
                        <span className="flex-1" />
                        {lane.key === 'llama' && (
                          <button type="button" onClick={() => setPage('run')} className="rounded text-caption text-crimson-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
                            Manage in Local
                          </button>
                        )}
                      </div>
                      <ul className="divide-y divide-line">
                        {visible.map((r) => (
                          <ModelRow key={r.key} row={r} on={current?.key === r.key} fav={starred.has(r.starKey)} live={!!r.runner && isRunning(statuses[r.runner.id])} onPick={() => pick(r)} onStar={() => toggleStar(r)} />
                        ))}
                      </ul>
                      {more > 1 && (
                        <button
                          type="button"
                          aria-expanded={open}
                          onClick={() => setExpanded((s) => (s.has(lane.key) ? new Set([...s].filter((k) => k !== lane.key)) : new Set(s).add(lane.key)))}
                          className="w-full border-t border-line py-2 text-center text-caption text-muted transition-colors hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
                        >
                          {open ? 'Show fewer' : `Show ${more} more models`}
                        </button>
                      )}
                    </section>
                  )
                })}
                {!shown.length && (
                  <p className="py-8 text-center text-ui text-dim">
                    {source.kind === 'favourites' && !query && chip === 'any'
                      ? 'No favourites yet. Star the models you reach for; they come first in every model picker.'
                      : source.kind === 'llama' && !runnerCount
                        ? 'No local models yet. Add one from Hugging Face or from disk.'
                        : 'No models match.'}
                  </p>
                )}
              </div>
            )}
          </div>
          {logRunner && <LogPanel runnerId={logRunner.id} title={logRunner.alias || logRunner.name} port={logRunner.port} />}
        </section>

        {!narrow &&
          current &&
          (collapsed ? (
            <aside aria-label="Model details" className="flex w-11 shrink-0 flex-col items-center border-l border-line bg-panel py-3">
              <button
                type="button"
                aria-label="Show details"
                title="Show details"
                aria-expanded={false}
                onClick={() => setCollapsed(false)}
                className="grid h-8 w-8 place-items-center rounded-lg text-dim hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
              >
                <SidebarSimple size={16} mirrored />
              </button>
            </aside>
          ) : (
            <aside aria-label="Model details" className="flex w-[360px] shrink-0 flex-col border-l border-line bg-panel">
              <SourceHead row={current} onCollapse={() => setCollapsed(true)} />
              <div className="min-h-0 flex-1 overflow-y-auto">{details}</div>
            </aside>
          ))}
      </div>
      <Inspector open={narrow && inspecting && !!current} label={current?.id ?? 'Model'} onClose={() => setInspecting(false)} width={420}>
        <InspectorHead title={<span className="font-mono">{current?.id}</span>} onClose={() => setInspecting(false)} />
        <div className="min-h-0 flex-1 overflow-y-auto">{details}</div>
      </Inspector>
    </div>
  )
}

function Initial({ lane }: { lane: Pick<Lane, 'initial' | 'local'> }) {
  return (
    <span aria-hidden="true" className={clsx('grid h-[22px] w-[22px] shrink-0 place-items-center rounded-md text-micro font-semibold', lane.local ? 'border border-line bg-elev text-warn' : 'bg-fg text-bg')}>
      {lane.initial}
    </span>
  )
}

/** Flat hairlined Cursor-style model row inside its provider section. */
function ModelRow({ row, on, fav, live, onPick, onStar }: { row: Row; on: boolean; fav: boolean; live: boolean; onPick(): void; onStar(): void }) {
  const guess = !!row.model && contextIsGuess(row.model)
  return (
    <li className={clsx('flex items-center gap-3 px-4 py-2.5 transition-colors', on ? 'bg-elev-2' : 'hover:bg-elev/60')}>
      <button
        type="button"
        aria-pressed={fav}
        aria-label={`Favourite ${row.id}`}
        title={fav ? 'Remove from favourites' : 'Add to favourites'}
        onClick={onStar}
        className={clsx('grid h-6 w-6 shrink-0 place-items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line', fav ? 'text-crimson' : 'text-dim hover:text-muted')}
      >
        <Star size={14} weight={fav ? 'fill' : 'regular'} />
      </button>

      <button
        type="button"
        aria-current={on ? 'true' : undefined}
        onClick={onPick}
        className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
        translate="no"
      >
        <span className="min-w-0 flex-1 truncate font-mono text-ui font-medium text-fg">{row.id}</span>

        {live && <span className="shrink-0 rounded bg-ok/15 px-1.5 py-px text-micro font-medium text-ok">Running</span>}

        <span className="hidden shrink-0 items-center gap-1 md:flex">
          {row.caps.map((c) => (
            <span key={c} className={clsx('rounded px-1.5 py-px text-micro', CAP_TONE[c])}>
              {CAP_LABEL[c]}
            </span>
          ))}
        </span>

        <span
          className="w-16 shrink-0 text-right font-mono text-caption tabular-nums text-dim"
          title={guess ? 'The provider does not report this; Cloth assumes it' : 'Context window'}
        >
          {guess ? 'ctx ?' : ctxLabel(row.ctx)}
        </span>

        <span className="w-24 shrink-0 truncate text-right font-mono text-caption tabular-nums text-muted">
          {row.free ? 'Free' : row.price ? priceLabel(row) : 'No price'}
        </span>
      </button>
    </li>
  )
}

/** The top of the details sidebar: where the model comes from, and the collapse button. */
function SourceHead({ row, onCollapse }: { row: Row; onCollapse(): void }) {
  const p = row.provider
  const local = row.kind !== 'cloud'
  const name = row.kind === 'runner' || !p ? 'llama.cpp' : p.name
  const line = row.kind === 'runner' || !p ? 'This PC' : `${p.baseUrl.replace(/^https?:\/\//, '')}${row.kind === 'cloud' ? (p.hasApiKey ? ', key saved' : ', no key') : ''}`
  return (
    <div className="flex items-center gap-2.5 border-b border-line bg-elev px-4 py-3">
      <Initial lane={{ initial: name.charAt(0).toUpperCase(), local }} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-ui">{name}</div>
        <div className="truncate font-mono text-micro text-dim" translate="no">
          {line}
        </div>
      </div>
      <button
        type="button"
        aria-label="Hide details"
        title="Hide details"
        aria-expanded={true}
        onClick={onCollapse}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-dim hover:bg-elev-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
      >
        <CaretDoubleRight size={14} />
      </button>
    </div>
  )
}


const MAX_LINES = 2000

/** llama-server's output for one model, under the list. */
function LogPanel({ runnerId, title, port }: { runnerId: string; title: string; port: number }) {
  const setLogsFor = useModelsUi((s) => s.setLogsFor)
  const [lines, setLines] = useState<string[]>([])
  const [copied, setCopied] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  useEffect(() => {
    let on = true
    setLines([])
    stick.current = true
    api.runs.logs(runnerId).then(
      (l) => on && setLines(l.slice(-MAX_LINES)),
      () => undefined
    )
    return () => {
      on = false
    }
  }, [runnerId])
  useEvent('runs', (e) => {
    if (e.type === 'log' && e.id === runnerId) setLines((l) => l.concat(e.lines).slice(-MAX_LINES))
  })
  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [lines])
  const copy = () => {
    void navigator.clipboard.writeText(lines.join('\n'))
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }
  const tone = (l: string) => (/error|failed/i.test(l) ? 'text-danger-hi' : /listening on|server is listening/i.test(l) ? 'text-ok' : /print_timing|launch_slot|processing/i.test(l) ? 'text-muted' : 'text-dim')
  return (
    <div role="region" aria-label={`Logs for ${title}`} className="flex h-[236px] shrink-0 flex-col border-t border-line-strong bg-bg">
      <div className="flex items-center gap-2.5 border-b border-line/60 px-4 py-2">
        <span className="text-ui font-medium">Logs</span>
        <span className="min-w-0 flex-1 truncate font-mono text-caption text-muted" translate="no">
          {title}, llama-server on port {port}
        </span>
        <Button size="sm" variant="outline" icon={copied ? <Check size={12} className="text-ok" /> : <Copy size={12} />} disabled={!lines.length} onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button size="sm" variant="outline" onClick={() => void attempt(() => api.runs.saveLog(runnerId)).then((p) => { if (p) void api.app.openPath(p) })}>
          Open log file
        </Button>
        <button type="button" aria-label="Close logs" onClick={() => setLogsFor(null)} className="grid h-[26px] w-[26px] place-items-center rounded text-dim hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
          <X size={12} />
        </button>
      </div>
      <div
        ref={box}
        role="log"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
        }}
        className="selectable min-h-0 flex-1 overflow-auto px-4 py-2 font-mono text-micro leading-[1.7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
        translate="no"
      >
        {lines.map((l, i) => (
          <div key={i} className={clsx('whitespace-pre', tone(l))}>
            {l || ' '}
          </div>
        ))}
        {!lines.length && <p className="font-sans text-caption text-dim">Nothing yet. llama-server's output shows here once it starts.</p>}
      </div>
    </div>
  )
}
