import { warned } from '@shared/failures'
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { CaretDoubleRight, Check, Copy, Cpu, MagnifyingGlass, SidebarSimple, X } from '@phosphor-icons/react'
import type { EvalSuiteReport } from '@shared/evals'
import { api, useEvent } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { Button, Chip, Empty, Input, Select } from '@/components/ui'
import { Inspector, InspectorHead } from '@/components/Inspector'
import { useNarrow } from '../run/shared'
import { Details } from './Details'
import { ModelTable } from './ModelTable'
import { ModelsHeader } from './ModelsHeader'
import { SourceRail, sameSource, type Source } from './SourceRail'
import { ensureLocal, useLocal } from './local'
import { openSettingsSection } from '../Settings'
import { CHIPS, ago, buildRows, fetchedTimes, isLocalUrl, isRunning, markFetched, matchesChip, matchesSource, saveSort, savedSort, type CapFilter, type Row } from './rows'
import { sortRows } from './table'
import { useModelsUi } from './ui'

const COLLAPSED = 'cloth.models.detailsCollapsed'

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
  const [sort, setSort] = useState(savedSort)
  const [collapsed, setCollapsedState] = useState(() => localStorage.getItem(COLLAPSED) === '1')
  const setCollapsed = (v: boolean) => {
    setCollapsedState(v)
    localStorage.setItem(COLLAPSED, v ? '1' : '0')
  }

  useEffect(ensureLocal, [])
  useEffect(() => {
    if (llama) setSource({ kind: 'llama' })
  }, [llama])
  const loadEvals = () => void api.evals.history().then(setEvals, () => undefined)
  useEffect(loadEvals, [])

  const starred = useMemo(() => new Set(starredList ?? []), [starredList])
  const providers = useMemo(() => all.filter((p) => !p.runnerId || p.runnerId === 'lemonade'), [all])
  const cloud = providers.filter((p) => !isLocalUrl(p.baseUrl))
  const servers = providers.filter((p) => isLocalUrl(p.baseUrl))
  const rows = useMemo(() => buildRows(all, runners), [all, runners])
  const deferredQ = useDeferredValue(q)
  const query = deferredQ.trim().toLowerCase()
  const matching = useMemo(() => rows.filter((r) => matchesChip(r, chip) && (!query || `${r.id} ${r.source}`.toLowerCase().includes(query))), [rows, chip, query])
  const shown = useMemo(() => sortRows(matching.filter((r) => matchesSource(r, source, starred)), sort), [matching, source, starred, sort])
  const current = rows.find((r) => r.key === selected) ?? shown[0] ?? null

  useEffect(() => {
    if ((source.kind === 'provider' || source.kind === 'server') && !providers.some((p) => p.id === source.id)) setSource({ kind: 'all' })
  }, [providers, source])

  const runnerCount = runners?.length ?? 0

  const toggleStar = (r: Row) => {
    const now = useApp.getState().settings?.starredModels ?? []
    void updateSettings({ starredModels: now.includes(r.starKey) ? now.filter((k) => k !== r.starKey) : [...now, r.starKey] })
  }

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
    await useLocal.getState().load().catch(warned('loading local models'))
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

  const group = (name: string, kind: Source['group'], filter: Source['filter'], off = false): Source => ({ filter, name, group: kind, off, count: matching.filter((r) => matchesSource(r, filter, starred)).length })
  const sources: Source[] = [
    group('All models', 'Show', { kind: 'all' }),
    group('Favourites', 'Show', { kind: 'favourites' }),
    ...cloud.map((p) => group(p.name, 'Cloud', { kind: 'provider', id: p.id }, !p.enabled)),
    group('llama.cpp', 'On this PC', { kind: 'llama' }),
    ...servers.map((p) => group(p.name, 'On this PC', { kind: 'server', id: p.id }, !p.enabled))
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
      <div className="@container flex min-h-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-5 py-3 mobile:px-3">
          <label className="relative mr-1 w-[260px] max-w-full">
            <span className="sr-only">Search models</span>
            <MagnifyingGlass size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
            <Input type="search" className="h-8 w-full pl-7" aria-label="Search models" placeholder={`Search ${rows.length} models…`} value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} autoComplete="off" />
          </label>
          <Select
            pill
            aria-label="Provider"
            className="mr-1 w-auto @min-[1280px]:hidden"
            value={sources.findIndex((s) => sameSource(source, s.filter))}
            onChange={(e) => {
              const s = sources[Number(e.target.value)]
              if (s) setSource(s.filter)
            }}
          >
            {sources.map((s, i) => (
              <option key={i} value={i}>
                {s.group === 'On this PC' ? `${s.name}, this PC` : s.name} ({s.count})
              </option>
            ))}
          </Select>
          {CHIPS.map((c) => (
            <Chip key={c.id} on={chip === c.id} onClick={() => setChip(c.id)} className="text-caption">
              {c.label}
            </Chip>
          ))}
          <Defaults />
          <span className="text-caption text-dim">{fetchedLine}</span>
          <Button size="sm" variant="outline" loading={refreshing} onClick={() => void refresh()}>
            Refresh
          </Button>
        </div>
        <div className="flex min-h-0 flex-1">
          {!nothing && <SourceRail sources={sources} source={source} onPick={setSource} onManage={() => setPage('run')} />}
          <section aria-label="Models" className="flex min-w-0 flex-1 flex-col">
            <div className="@container min-h-0 flex-1 overflow-y-auto">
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
                <>
                  {shown.length > 0 && (
                    <ModelTable
                      rows={shown}
                      currentKey={current?.key ?? null}
                      starred={starred}
                      live={(r) => !!r.runner && isRunning(statuses[r.runner.id])}
                      sort={sort}
                      onSort={(next) => {
                        setSort(next)
                        saveSort(next)
                      }}
                      onPick={pick}
                      onStar={toggleStar}
                    />
                  )}
                  {!shown.length && (
                    <p className="py-8 text-center text-ui text-dim">
                      {source.kind === 'favourites' && !query && chip === 'any'
                        ? 'No favourites yet. Star the models you reach for; they come first in every model picker.'
                        : source.kind === 'llama' && !runnerCount
                          ? 'No local models yet. Add one from Hugging Face or from disk.'
                          : 'No models match.'}
                    </p>
                  )}
                </>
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
      </div>
      <Inspector open={narrow && inspecting && !!current} label={current?.id ?? 'Model'} onClose={() => setInspecting(false)} width={420}>
        <InspectorHead title={<span className="font-mono">{current?.id}</span>} onClose={() => setInspecting(false)} />
        <div className="min-h-0 flex-1 overflow-y-auto">{details}</div>
      </Inspector>
    </div>
  )
}

function Defaults() {
  const settings = useApp((s) => s.settings)
  const items = [
    ['Chat', settings?.defaultModel?.modelId ?? 'Not set'],
    ['Embeddings', settings?.embeddingModel?.modelId ?? 'Keywords only'],
    ['Images', settings?.imageModel?.modelId ?? 'Auto']
  ]
  return (
    <button
      type="button"
      title="Default models. Change them in Settings."
      onClick={() => openSettingsSection('models')}
      className="ml-auto mr-2 flex min-w-0 max-w-full flex-wrap gap-x-3 rounded px-1.5 py-1 text-left text-caption text-dim transition-colors hover:bg-elev focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
    >
      {items.map(([label, value]) => (
        <span key={label} className="flex min-w-0 gap-1">
          {label}
          <span className="max-w-[180px] truncate font-medium text-fg" translate="no">
            {value}
          </span>
        </span>
      ))}
    </button>
  )
}

function SourceHead({ row, onCollapse }: { row: Row; onCollapse(): void }) {
  const p = row.provider
  const local = row.kind !== 'cloud'
  const name = row.kind === 'runner' || !p ? 'llama.cpp' : p.name
  const line = row.kind === 'runner' || !p ? 'This PC' : `${p.baseUrl.replace(/^https?:\/\//, '')}${row.kind === 'cloud' ? (p.hasApiKey ? ', key saved' : ', no key') : ''}`
  return (
    <div className="flex items-center gap-2.5 border-b border-line bg-elev px-4 py-3">
      <span aria-hidden="true" className={clsx('grid h-[22px] w-[22px] shrink-0 place-items-center rounded-md text-micro font-semibold', local ? 'border border-line bg-elev text-warn' : 'bg-fg text-bg')}>
        {name.charAt(0).toUpperCase()}
      </span>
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
