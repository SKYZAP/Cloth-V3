import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { Check, Copy, Cpu, GearSix, MagnifyingGlass, Star, X } from '@phosphor-icons/react'
import type { EvalSuiteReport } from '../../../../main/evals'
import { api, useEvent } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Empty, Input, Select } from '@/components/ui'
import { Inspector, InspectorHead } from '@/components/Inspector'
import { engineStatus } from '../run/Engine'
import { useNarrow } from '../run/shared'
import { Details } from './Details'
import { ModelsHeader } from './ModelsHeader'
import { ensureLocal, useLocal } from './local'
import { CHIPS, ago, buildRows, capsLabel, ctxLabel, fetchedTimes, isLocalUrl, isOllama, isRunning, markFetched, matchesChip, matchesSource, priceLabel, type Chip, type Row } from './rows'
import { useModelsUi, type SourceFilter } from './ui'

const COLS = 'grid grid-cols-[24px_minmax(170px,1.6fr)_minmax(120px,1fr)_64px_minmax(150px,1.3fr)_110px] items-center gap-x-3'

const sameSource = (a: SourceFilter, b: SourceFilter) => a.kind === b.kind && ('id' in a ? a.id : '') === ('id' in b ? b.id : '')

/** Models › Library: every cloud and local model in one list, filtered from the rail, with the selected one's details. */
export function LibraryPage({ llama }: { llama?: boolean }) {
  const all = useApp((s) => s.providers)
  const loadProviders = useApp((s) => s.loadProviders)
  const starredList = useApp((s) => s.settings?.starredModels)
  const updateSettings = useApp((s) => s.updateSettings)
  const runners = useLocal((s) => s.runners)
  const statuses = useLocal((s) => s.statuses)
  const engines = useLocal((s) => s.engines)
  const source = useModelsUi((s) => s.source)
  const setSource = useModelsUi((s) => s.setSource)
  const selected = useModelsUi((s) => s.selected)
  const select = useModelsUi((s) => s.select)
  const logsFor = useModelsUi((s) => s.logsFor)
  const openDialog = useModelsUi((s) => s.open)
  const narrow = useNarrow()
  const [q, setQ] = useState('')
  const [chip, setChip] = useState<Chip>('any')
  const [refreshing, setRefreshing] = useState(false)
  const [fetched, setFetched] = useState(fetchedTimes)
  const [evals, setEvals] = useState<EvalSuiteReport[]>([])
  const [inspecting, setInspecting] = useState(false)

  useEffect(ensureLocal, [])
  // The old Run page's deep link (onboarding's "run a model on this PC") opens on llama.cpp.
  useEffect(() => {
    if (llama) setSource({ kind: 'llama' })
  }, [llama]) // eslint-disable-line react-hooks/exhaustive-deps
  const loadEvals = () => void api.evals.history().then(setEvals, () => undefined)
  useEffect(loadEvals, [])

  const starred = useMemo(() => new Set(starredList ?? []), [starredList])
  const providers = useMemo(() => all.filter((p) => !p.runnerId), [all])
  const cloud = providers.filter((p) => !isLocalUrl(p.baseUrl))
  const servers = providers.filter((p) => isLocalUrl(p.baseUrl))
  const rows = useMemo(() => buildRows(all, runners), [all, runners])
  const query = q.trim().toLowerCase()
  const shown = rows.filter((r) => matchesSource(r, source, starred) && matchesChip(r, chip) && (!query || `${r.id} ${r.source}`.toLowerCase().includes(query)))
  const current = rows.find((r) => r.key === selected) ?? shown[0] ?? null

  // A source that's gone (provider removed) goes back to all models.
  useEffect(() => {
    if ((source.kind === 'provider' || source.kind === 'server') && !providers.some((p) => p.id === source.id)) setSource({ kind: 'all' })
  }, [providers, source]) // eslint-disable-line react-hooks/exhaustive-deps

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

  const runnerCount = runners?.length ?? 0
  const llamaLive = runners?.some((r) => isRunning(statuses[r.id])) ?? false
  const { update } = engineStatus(engines)
  const ollamaServer = servers.find(isOllama)
  const sources: { label: string; items: { filter: SourceFilter; name: string; count: number; dot: string; onClick?(): void }[] }[] = [
    {
      label: 'Library',
      items: [
        { filter: { kind: 'all' }, name: 'All models', count: rows.length, dot: 'bg-dim' },
        { filter: { kind: 'favourites' }, name: 'Favourites', count: rows.filter((r) => starred.has(r.starKey)).length, dot: 'bg-crimson' }
      ]
    },
    {
      label: 'Cloud',
      items: cloud.map((p) => ({ filter: { kind: 'provider', id: p.id }, name: p.name, count: p.models.length, dot: !p.enabled ? 'bg-line-strong' : p.models.length ? 'bg-ok' : 'bg-warn' }))
    },
    {
      label: 'On this PC',
      items: [
        { filter: { kind: 'llama' }, name: 'llama.cpp', count: runnerCount, dot: llamaLive ? 'bg-ok' : 'bg-line-strong' },
        ...servers.map((p) => ({ filter: { kind: 'server', id: p.id } as SourceFilter, name: p.name, count: p.models.length, dot: p.enabled && p.models.length ? 'bg-ok' : 'bg-line-strong' })),
        ...(ollamaServer ? [] : [{ filter: { kind: 'server', id: '::ollama' } as SourceFilter, name: 'Ollama', count: 0, dot: 'bg-line-strong', onClick: () => openDialog('addProvider', { preset: 'ollama' }) }])
      ]
    }
  ]

  const pick = (r: Row) => {
    select(r.key)
    if (narrow) setInspecting(true)
  }

  const nothing = !rows.length && runners !== null
  const details = current && <Details key={current.key} row={current} rows={rows} evals={evals} onEvalsChanged={loadEvals} />
  const logRunner = runners?.find((r) => r.id === logsFor) ?? null

  return (
    <div className="flex h-full flex-col">
      <ModelsHeader />
      <div className="@container flex min-h-0 flex-1">
        <aside aria-label="Filter by source" className="hidden w-[212px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line px-3 py-4 @[1000px]:flex">
          <label className="relative mb-3">
            <span className="sr-only">Filter models</span>
            <MagnifyingGlass size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
            <Input type="search" className="h-8 w-full pl-7" placeholder="Filter models…" value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} autoComplete="off" />
          </label>
          {sources.map((g) =>
            g.items.length ? (
              <div key={g.label} role="group" aria-label={g.label} className="grid gap-0.5">
                <div className="px-2 pb-1 pt-2.5 text-caption text-dim">{g.label}</div>
                {g.items.map((s) => {
                  const on = sameSource(source, s.filter)
                  return (
                    <button
                      key={s.name + ('id' in s.filter ? s.filter.id : s.filter.kind)}
                      type="button"
                      aria-current={on ? 'true' : undefined}
                      onClick={() => (s.onClick ? s.onClick() : setSource(s.filter))}
                      className={clsx(
                        'flex w-full items-center gap-2 rounded-md px-2 py-[7px] text-left text-ui transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                        on ? 'bg-elev-2 text-fg' : 'text-muted hover:text-fg'
                      )}
                    >
                      <span aria-hidden="true" className={clsx('h-[7px] w-[7px] shrink-0 rounded-full', s.dot)} />
                      <span className="min-w-0 flex-1 truncate">{s.name}</span>
                      <span className="font-mono text-caption tabular-nums text-dim">{s.onClick ? 'Connect' : s.count}</span>
                    </button>
                  )
                })}
              </div>
            ) : null
          )}
          <button
            type="button"
            onClick={() => openDialog('engine')}
            className="mt-2 flex items-center gap-2 rounded-md px-2 py-[7px] text-left text-[12.5px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
          >
            <GearSix size={14} aria-hidden="true" />
            Manage llama.cpp
            {update && <span role="img" aria-label="Update available" className="ml-auto h-[7px] w-[7px] rounded-full bg-warn" />}
          </button>
        </aside>

        <section aria-label="Models" className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-4 py-3">
            <Select
              aria-label="Source"
              className="mr-1 h-7 w-auto text-caption @[1000px]:hidden"
              value={sources.flatMap((g) => g.items).findIndex((s) => sameSource(source, s.filter))}
              onChange={(e) => {
                const s = sources.flatMap((g) => g.items)[Number(e.target.value)]
                if (s) (s.onClick ? s.onClick() : setSource(s.filter))
              }}
            >
              {sources.flatMap((g) => g.items).map((s, i) => (
                <option key={i} value={i}>
                  {s.name}
                  {s.onClick ? ' (connect)' : ` (${s.count})`}
                </option>
              ))}
            </Select>
            {CHIPS.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={chip === c.id}
                onClick={() => setChip(c.id)}
                className={clsx(
                  'h-7 rounded-full border px-[11px] text-caption transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                  chip === c.id ? 'border-crimson-line bg-crimson-soft text-crimson-text' : 'border-line text-muted hover:text-fg'
                )}
              >
                {c.label}
              </button>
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
              <div className="min-w-[600px]">
                <div aria-hidden="true" className={clsx(COLS, 'sticky top-0 z-[1] bg-bg px-4 py-2.5 text-caption text-dim')}>
                  <span />
                  <span>Model</span>
                  <span>Source</span>
                  <span className="text-right">Context</span>
                  <span>Can do</span>
                  <span className="text-right">In / out per 1M</span>
                </div>
                <ul aria-label="Models">
                  {shown.map((r) => {
                    const on = current?.key === r.key
                    const fav = starred.has(r.starKey)
                    const live = r.runner && isRunning(statuses[r.runner.id])
                    return (
                      <li key={r.key} className={clsx(COLS, 'relative border-t border-line/60 px-4 py-[9px] text-ui', on ? 'bg-elev-2' : 'hover:bg-elev')}>
                        <button
                          type="button"
                          aria-pressed={fav}
                          aria-label={`Favourite ${r.id}`}
                          title={fav ? 'Remove from favourites' : 'Add to favourites'}
                          onClick={() => toggleStar(r)}
                          className={clsx('relative z-[1] grid h-6 w-6 place-items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line', fav ? 'text-crimson' : 'text-line-strong hover:text-muted')}
                        >
                          <Star size={14} weight={fav ? 'fill' : 'regular'} />
                        </button>
                        <button
                          type="button"
                          aria-current={on ? 'true' : undefined}
                          onClick={() => pick(r)}
                          className="flex min-w-0 items-center gap-2 text-left font-mono text-[12.5px] after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-crimson-line"
                          translate="no"
                        >
                          <span className="truncate">{r.id}</span>
                          {live && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ok" title="Running" />}
                        </button>
                        <span className="truncate text-muted">{r.source}</span>
                        <span className="text-right font-mono text-caption text-muted">{ctxLabel(r.ctx)}</span>
                        <span className="truncate text-caption text-muted">{capsLabel(r.caps)}</span>
                        <span className="text-right font-mono text-caption text-muted">{priceLabel(r)}</span>
                      </li>
                    )
                  })}
                </ul>
                {!shown.length && (
                  <p className="px-4 py-8 text-center text-ui text-dim">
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

        {!narrow && current && (
          <aside aria-label="Model details" className="w-[288px] shrink-0 overflow-y-auto border-l border-line bg-panel">
            {details}
          </aside>
        )}
      </div>
      <Inspector open={narrow && inspecting && !!current} label={current?.id ?? 'Model'} onClose={() => setInspecting(false)} width={420}>
        <InspectorHead title={<span className="font-mono">{current?.id}</span>} onClose={() => setInspecting(false)} />
        <div className="min-h-0 flex-1 overflow-y-auto">{details}</div>
      </Inspector>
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
    <div role="region" aria-label={`Logs for ${title}`} className="flex h-[236px] shrink-0 flex-col border-t border-line-strong bg-[#09090b]">
      <div className="flex items-center gap-2.5 border-b border-line/60 px-4 py-2">
        <span className="text-[12.5px] font-medium">Logs</span>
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
        className="selectable min-h-0 flex-1 overflow-auto px-4 py-2 font-mono text-[11.5px] leading-[1.7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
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
