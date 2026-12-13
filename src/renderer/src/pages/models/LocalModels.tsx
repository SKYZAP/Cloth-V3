import { useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { CloudArrowDown, Cpu, Play, Stop } from '@phosphor-icons/react'
import type { LemonadeModel, Runner, RunnerStatus } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Spinner } from '@/components/ui'
import { FLAVOUR, engineStatus, shortTag } from '../run/Engine'
import { ProgressBar, active, live, progressKey, stopped, tokens, type Progress } from '../run/shared'
import { ModelsHeader, useUsage } from './ModelsHeader'
import { RunnerInspector } from './RunnerInspector'
import { LemonadeInspector } from './LemonadeInspector'
import { LogDock } from './LogDock'
import { ensureLemonade, isUp, useLemonade } from './lemonade'
import { ensureLocal, useLocal } from './local'
import { useModelsUi } from './ui'

type Filter = 'all' | 'running' | 'disk' | 'catalog'

type Row =
  | { key: string; kind: 'runner'; name: string; runner: Runner; status: RunnerStatus; dl: Progress | null; running: boolean; onDisk: boolean }
  | { key: string; kind: 'lemonade'; name: string; model: LemonadeModel; dl: Progress | null; running: boolean; onDisk: boolean }

const SEGMENT_COLORS = ['bg-crimson', 'bg-series-2', 'bg-series-3', 'bg-series-4', 'bg-series-5', 'bg-series-7']

const pillBase = 'inline-flex items-center rounded-[5px] border px-1.5 py-px text-micro whitespace-nowrap'

function RowStatus({ row }: { row: Row }) {
  if (row.dl)
    return <span className={clsx(pillBase, 'border-crimson-line bg-crimson-soft font-mono tabular-nums text-crimson-text')}>{row.dl.total ? `${Math.floor((row.dl.received / row.dl.total) * 100)}%` : '…'}</span>
  if (row.kind === 'runner') {
    const st = row.status
    if (st.state === 'running' && st.lastTokensPerSecond !== undefined) return <span className={clsx(pillBase, 'border-ok/30 bg-ok/10 font-mono tabular-nums text-ok')}>{st.lastTokensPerSecond.toFixed(1)} tok/s</span>
    if (st.state === 'running') return <span className={clsx(pillBase, 'border-ok/30 bg-ok/10 text-ok')}>Running</span>
    if (st.state === 'starting') return <span className={clsx(pillBase, 'border-warn/35 bg-warn/10 text-warn')}>Starting…</span>
    if (st.state === 'error') return <span className={clsx(pillBase, 'border-danger-line bg-danger-soft text-danger-hi')}>Error</span>
    if (!row.runner.modelPath) return <span className={clsx(pillBase, 'border-crimson-line bg-crimson-soft font-medium text-crimson-text')}>{row.runner.builtin ? 'Download' : 'No file'}</span>
    return <span className={clsx(pillBase, 'border-line bg-card text-dim')}>Stopped</span>
  }
  if (row.model.loaded) return <span className={clsx(pillBase, 'border-ok/30 bg-ok/10 text-ok')}>Loaded</span>
  if (row.model.downloaded) return <span className={clsx(pillBase, 'border-line bg-card text-dim')}>Ready</span>
  return <span className={clsx(pillBase, 'border-line bg-card text-dim')}>{row.model.sizeGB ? `${row.model.sizeGB.toFixed(1)} GB` : 'Catalog'}</span>
}

function rowDot(row: Row): string {
  if (row.dl) return 'bg-info'
  if (row.kind === 'runner') {
    const st = row.status.state
    if (st === 'running') return 'bg-ok'
    if (st === 'starting') return 'bg-warn animate-pulse motion-reduce:animate-none'
    if (st === 'error') return 'bg-danger'
    return row.runner.modelPath ? 'bg-line-strong' : 'bg-warn'
  }
  return row.model.loaded ? 'bg-ok' : row.model.downloaded ? 'bg-line-strong' : 'bg-transparent border border-line-strong'
}

function rowDetail(row: Row): string {
  if (row.kind === 'runner') {
    const r = row.runner
    if (row.dl) return 'Downloading…'
    return [r.builtin ? 'Cloth preset' : null, r.source?.quant ?? 'GGUF', tokens(r.contextSize)].filter(Boolean).join(' · ')
  }
  const m = row.model
  return [m.sizeGB ? `${m.sizeGB.toFixed(1)} GB` : null, ...m.labels.slice(0, 2)].filter(Boolean).join(' · ') || (m.checkpoint ?? '')
}

/** What is using the GPU now: Cloth's llama.cpp models and Lemonade's loaded GPU models, against its memory. */
function MemoryBar() {
  const usage = useUsage(5000)
  const hardware = useLocal((s) => s.hardware)
  const lemStatus = useLemonade((s) => s.status)
  const lemModels = useLemonade((s) => s.models)

  const gpu = usage?.gpu ?? (hardware?.gpus[0] ? { name: hardware.gpus[0].name, totalMiB: hardware.gpus[0].totalMiB, usedMiB: 0 } : null)
  const capMiB = gpu?.totalMiB ?? usage?.ramTotalMiB ?? 0
  const parts = [
    ...(usage?.loaded ?? []).map((l) => ({ name: l.name, mib: l.aboutMiB })),
    ...(lemStatus?.loadedModels ?? [])
      .filter((l) => !/npu|cpu/i.test(l.device ?? ''))
      .map((l) => ({ name: l.model_name, mib: (lemModels.find((m) => m.id === l.model_name)?.sizeGB ?? 0) * 1024 }))
      .filter((p) => p.mib > 0)
  ]
  const usedMiB = parts.reduce((n, p) => n + p.mib, 0)
  const freeMiB = Math.max(0, capMiB - usedMiB)
  const gb = (mib: number) => (mib / 1024).toFixed(1)
  const where = gpu ? gpu.name : 'system memory'

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-baseline gap-x-2 text-ui">
        <span className="font-semibold tabular-nums text-fg">{!capMiB ? 'Memory' : parts.length ? `About ${gb(usedMiB)} of ${gb(capMiB)} GB` : `${gb(capMiB)} GB free`}</span>
        <span className="text-muted" translate="no">
          {parts.length ? 'used on' : 'on'} {where}
        </span>
      </div>
      <div
        className="flex h-6 overflow-hidden rounded-[7px] border border-line bg-card"
        role="img"
        aria-label={parts.length ? `${where}: ${parts.map((p) => `${p.name} about ${gb(p.mib)} GB`).join(', ')}; ${gb(freeMiB)} GB free` : `${where}: nothing loaded, ${gb(freeMiB)} GB free`}
      >
        {parts.map((p, i) => (
          <span
            key={p.name}
            title={`${p.name}: about ${gb(p.mib)} GB`}
            className={clsx('flex min-w-0 items-center overflow-hidden whitespace-nowrap border-r-2 border-bg px-2 text-micro text-white', SEGMENT_COLORS[i % SEGMENT_COLORS.length])}
            style={{ width: `${capMiB ? Math.min(100, (p.mib / capMiB) * 100) : 0}%` }}
            translate="no"
          >
            <span className="truncate">
              {p.name} · {gb(p.mib)} GB
            </span>
          </span>
        ))}
        <span className="flex min-w-0 flex-1 items-center overflow-hidden whitespace-nowrap px-2 text-micro text-dim [background:repeating-linear-gradient(135deg,transparent_0_6px,rgb(255_255_255/0.03)_6px_12px)]">
          {parts.length ? `${gb(freeMiB)} GB free` : 'Nothing loaded'}
        </span>
      </div>
    </div>
  )
}

/** llama.cpp and Lemonade Server: whether each is ready, and the one action that gets it there. */
function EngineChips() {
  const engines = useLocal((s) => s.engines)
  const openDialog = useModelsUi((s) => s.open)
  const status = useLemonade((s) => s.status)
  const [busy, setBusy] = useState<string | null>(null)
  const { cur, build, update } = engineStatus(engines)
  const up = isUp(status)

  const lem = async (key: 'install' | 'start' | 'stop') => {
    setBusy(key)
    await attempt(() => (key === 'install' ? api.lemonade.install() : key === 'start' ? api.lemonade.start() : api.lemonade.stop()))
    await useLemonade.getState().refresh()
    await useApp.getState().loadProviders().catch(() => undefined)
    setBusy(null)
  }

  const chip = 'inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-line bg-card px-2 text-caption text-muted'
  const lemState =
    status === null
      ? 'Checking…'
      : status.state === 'external'
        ? 'Running (not started by Cloth)'
        : status.state === 'running'
          ? 'Running'
          : status.state === 'starting'
            ? 'Starting…'
            : status.state === 'error'
              ? 'Stopped with an error'
              : status.installed
                ? 'Stopped'
                : 'Not installed'

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" onClick={() => openDialog('engine')} className={clsx(chip, 'hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line')}>
        <span aria-hidden="true" className={clsx('h-[7px] w-[7px] rounded-full', build ? 'bg-ok' : 'bg-warn')} />
        <span className="text-fg">llama.cpp</span>
        {build && cur ? (
          <span className="font-mono text-dim" translate="no">
            {build.tag === 'local' ? FLAVOUR[cur.flavour].name : shortTag(build.tag)}
          </span>
        ) : (
          <span className="text-warn">Install</span>
        )}
        {update && <span className="text-warn">· update</span>}
      </button>

      <span className={chip}>
        <span aria-hidden="true" className={clsx('h-[7px] w-[7px] rounded-full', up ? 'bg-ok' : status?.state === 'starting' ? 'bg-warn animate-pulse motion-reduce:animate-none' : status?.state === 'error' ? 'bg-danger' : 'bg-line-strong')} />
        <span className="text-fg">Lemonade</span>
        {status?.version && (
          <span className="font-mono text-dim" translate="no">
            {status.version}
          </span>
        )}
        <span className="text-dim">· {lemState}</span>
      </span>
      {status && !up && !status.installed && (
        <Button size="sm" variant="outline" icon={<CloudArrowDown size={13} aria-hidden="true" />} loading={busy === 'install'} onClick={() => void lem('install')}>
          Install Lemonade
        </Button>
      )}
      {status?.installed && !up && status.state !== 'starting' && (
        <Button size="sm" variant="outline" icon={<Play size={13} aria-hidden="true" />} loading={busy === 'start'} onClick={() => void lem('start')}>
          Start Lemonade
        </Button>
      )}
      {up && (
        <Button size="sm" variant="ghost" icon={<Stop size={13} aria-hidden="true" />} loading={busy === 'stop'} onClick={() => void lem('stop')}>
          {status?.managed ? 'Stop Lemonade' : 'Disconnect'}
        </Button>
      )}
    </div>
  )
}

/** Download a Hugging Face GGUF into Lemonade under a name you choose. */
function PullForm() {
  const [name, setName] = useState('')
  const [checkpoint, setCheckpoint] = useState('')
  const [recipe, setRecipe] = useState('llamacpp')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    const modelName = name.trim()
    if (!modelName) return
    setBusy(true)
    await attempt(() => api.lemonade.pull({ modelName, ...(checkpoint.trim() ? { checkpoint: checkpoint.trim() } : {}), recipe: recipe.trim() || 'llamacpp' }), `Downloading ${modelName}`)
    setBusy(false)
    setName('')
    setCheckpoint('')
    void useLemonade.getState().loadModels()
  }
  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_110px_auto] items-end gap-2 border-b border-line bg-card px-3 py-2.5 max-[800px]:grid-cols-1"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <label className="grid gap-1">
        <span className="text-micro text-muted">Name in Lemonade</span>
        <Input name="lemonade-name" autoComplete="off" spellCheck={false} placeholder="user.Qwen3-8B…" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="grid gap-1">
        <span className="text-micro text-muted">Hugging Face checkpoint (repo:quant)</span>
        <Input name="lemonade-checkpoint" autoComplete="off" spellCheck={false} className="font-mono" placeholder="unsloth/Qwen3-8B-GGUF:Q4_K_M…" value={checkpoint} onChange={(e) => setCheckpoint(e.target.value)} />
      </label>
      <label className="grid gap-1">
        <span className="text-micro text-muted">Recipe</span>
        <Input name="lemonade-recipe" autoComplete="off" spellCheck={false} className="font-mono" value={recipe} onChange={(e) => setRecipe(e.target.value)} />
      </label>
      <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!name.trim()}>
        Download
      </Button>
    </form>
  )
}

const wide = () => window.matchMedia('(min-width: 1100px)').matches

/**
 * Models › Local: every local model in one table, whichever engine runs it (Cloth's llama.cpp runners and
 * Lemonade Server), the selected model's full settings beside it, and its log docked underneath.
 */
export function LocalPage() {
  const runners = useLocal((s) => s.runners)
  const statuses = useLocal((s) => s.statuses)
  const progress = useLocal((s) => s.progress)
  const lemStatus = useLemonade((s) => s.status)
  const lemModels = useLemonade((s) => s.models)
  const pulls = useLemonade((s) => s.pulls)
  const installProgress = useLemonade((s) => s.installProgress)
  const selectedKey = useModelsUi((s) => s.selected)
  const select = useModelsUi((s) => s.select)
  const openDialog = useModelsUi((s) => s.open)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const inspectorRef = useRef<HTMLDivElement>(null)
  const up = isUp(lemStatus)

  useEffect(ensureLocal, [])
  useEffect(ensureLemonade, [])
  // The catalog needs Lemonade: leave it when Lemonade stops.
  useEffect(() => {
    if (!up && filter === 'catalog') setFilter('all')
  }, [up, filter])

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = []
    for (const r of runners ?? []) {
      const status = statuses[r.id] ?? stopped(r.id)
      out.push({ key: `r:${r.id}`, kind: 'runner', name: r.name, runner: r, status, dl: active(progress[progressKey('model', r.id)]), running: live(status), onDisk: true })
    }
    for (const m of lemModels) {
      const dl = active(pulls[m.id])
      out.push({ key: `l:${m.id}`, kind: 'lemonade', name: m.id, model: m, dl, running: m.loaded, onDisk: m.downloaded || m.loaded || !!dl })
    }
    return out
  }, [runners, statuses, progress, lemModels, pulls])

  const q = query.trim().toLowerCase()
  const matches = (r: Row) =>
    !q ||
    (r.kind === 'runner'
      ? `${r.name} ${r.runner.source?.repo ?? ''} ${r.runner.source?.quant ?? ''}`
      : `${r.name} ${r.model.checkpoint ?? ''} ${r.model.recipe ?? ''} ${r.model.labels.join(' ')}`
    )
      .toLowerCase()
      .includes(q)

  const runningRows = rows.filter((r) => r.running && r.onDisk && matches(r))
  const diskRows = rows.filter((r) => !r.running && r.onDisk && matches(r))
  const catalogRows = rows.filter((r) => !r.onDisk && matches(r))
  const groups: { title: string; rows: Row[] }[] =
    filter === 'catalog'
      ? [{ title: 'Lemonade catalog', rows: catalogRows }]
      : [
          ...(filter !== 'disk' ? [{ title: 'Running', rows: runningRows }] : []),
          ...(filter !== 'running' ? [{ title: 'On this PC', rows: diskRows }] : [])
        ].filter((g) => g.rows.length > 0)
  const visible = groups.flatMap((g) => g.rows)

  const selected = rows.find((r) => r.key === selectedKey) ?? visible[0] ?? rows.find((r) => r.onDisk) ?? null
  const selectedRunner = selected?.kind === 'runner' ? selected.runner : null
  // The log keeps showing the last llama.cpp model you looked at while a Lemonade model is selected.
  const lastRunner = useRef<Runner | null>(null)
  if (selectedRunner) lastRunner.current = selectedRunner
  const logRunner = selectedRunner ?? (lastRunner.current && runners?.some((r) => r.id === lastRunner.current?.id) ? lastRunner.current : (runners?.[0] ?? null))

  const pick = (key: string) => {
    select(key)
    if (!wide()) requestAnimationFrame(() => inspectorRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }

  const counts = { all: runningRows.length + diskRows.length, running: runningRows.length, disk: diskRows.length, catalog: catalogRows.length }
  const filters: { id: Filter; label: string }[] = [
    { id: 'all', label: `All ${counts.all}` },
    { id: 'running', label: `Running ${counts.running}` },
    { id: 'disk', label: `On disk ${counts.disk}` },
    ...(up ? [{ id: 'catalog' as const, label: `Lemonade catalog ${counts.catalog}` }] : [])
  ]

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ModelsHeader />

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4 mobile:px-3 mobile:py-3">
        <div className="mx-auto flex max-w-[1680px] flex-col gap-3 min-[1100px]:h-full min-[1100px]:min-h-[640px]">
          <section aria-label="Engines and memory" className="grid gap-3 rounded-[12px] border border-line bg-panel px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-[240px] flex-1">
                <MemoryBar />
              </div>
              <EngineChips />
            </div>
            {installProgress && <ProgressBar p={installProgress} label="Installing Lemonade Server" onCancel={() => void api.lemonade.cancelInstall()} />}
            {lemStatus?.error && (
              <p role="alert" className="rounded-[8px] border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
                Lemonade: {lemStatus.error}
              </p>
            )}
          </section>

          <div className="grid gap-3 min-[1100px]:min-h-0 min-[1100px]:flex-1 min-[1100px]:grid-cols-[minmax(0,1fr)_minmax(420px,480px)]">
            <section aria-label="Local models" className="flex min-w-0 flex-col overflow-hidden rounded-[12px] border border-line bg-panel min-[1100px]:min-h-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
                <div className="inline-flex max-w-full flex-wrap rounded-[8px] border border-line bg-card p-0.5" role="group" aria-label="Show">
                  {filters.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={filter === f.id}
                      onClick={() => setFilter(f.id)}
                      className={clsx(
                        'h-7 whitespace-nowrap rounded-[6px] px-2.5 text-caption font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                        filter === f.id ? 'bg-elev-2 text-fg' : 'text-muted hover:text-fg'
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <Input type="search" name="local-filter" aria-label="Filter models" autoComplete="off" spellCheck={false} className="h-7 w-full min-w-[180px] flex-1 basis-[180px] min-[700px]:max-w-[240px]" placeholder="Filter by name or label…" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>

              {filter === 'catalog' && <PullForm />}

              <div className="min-h-0 flex-1 overflow-y-auto">
                {runners === null ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-caption text-dim">
                    <Spinner size={14} /> Loading local models…
                  </div>
                ) : visible.length === 0 ? (
                  <div className="grid justify-items-center gap-3 px-6 py-10 text-center">
                    <p className="max-w-[44ch] text-ui text-muted">
                      {q
                        ? 'No models match that filter.'
                        : filter === 'catalog'
                          ? 'Lemonade’s catalog is empty. Download a Hugging Face GGUF above.'
                          : filter === 'running'
                            ? 'Nothing is running. Select a model and start or load it.'
                            : 'No local models yet. Add a Cloth preset or a Hugging Face GGUF, or install Lemonade to run models on your GPU, NPU or CPU.'}
                    </p>
                    {!q && filter !== 'running' && filter !== 'catalog' && (
                      <div className="flex flex-wrap justify-center gap-2">
                        <Button size="sm" variant="primary" onClick={() => openDialog('addLocal')}>
                          Add model
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => openDialog('addLocal', { fromDisk: true })}>
                          Import from disk
                        </Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <table className="w-full border-collapse text-ui">
                    <thead className="sticky top-0 z-[1] bg-panel">
                      <tr className="border-b border-line text-left text-caption text-dim">
                        <th scope="col" className="px-3 py-2 font-medium">
                          Model
                        </th>
                        <th scope="col" className="px-3 py-2 font-medium max-[700px]:hidden">
                          Engine
                        </th>
                        <th scope="col" className="w-[1%] px-3 py-2 text-right font-medium">
                          Status
                        </th>
                      </tr>
                    </thead>
                    {groups.map((g) => (
                      <tbody key={g.title}>
                        <tr>
                          <th scope="colgroup" colSpan={3} className="border-b border-line bg-card px-3 py-1.5 text-left text-caption font-medium text-dim">
                            {g.title}
                          </th>
                        </tr>
                        {g.rows.map((row) => {
                          const isSel = selected?.key === row.key
                          return (
                            <tr
                              key={row.key}
                              onClick={() => pick(row.key)}
                              className={clsx('cursor-default border-b border-line last:border-b-0', isSel ? 'bg-elev-2 [&>td:first-child]:shadow-[inset_2px_0_0_var(--color-crimson)]' : 'hover:bg-elev')}
                            >
                              <td className="min-w-0 px-3 py-2">
                                <button
                                  type="button"
                                  aria-current={isSel ? 'true' : undefined}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    pick(row.key)
                                  }}
                                  className="grid w-full min-w-0 gap-0.5 rounded-[6px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
                                >
                                  <span className="flex min-w-0 items-center gap-2">
                                    <span aria-hidden="true" className={clsx('h-[7px] w-[7px] shrink-0 rounded-full', rowDot(row))} />
                                    <span className={clsx('min-w-0 truncate font-semibold text-fg', row.kind === 'lemonade' && 'font-mono text-caption')} translate="no">
                                      {row.name}
                                    </span>
                                  </span>
                                  <span className="truncate pl-[15px] text-caption text-dim">{rowDetail(row)}</span>
                                </button>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 text-caption text-muted max-[700px]:hidden">
                                {row.kind === 'runner' ? (
                                  'llama.cpp'
                                ) : (
                                  <>
                                    Lemonade{' '}
                                    {row.model.recipe && (
                                      <span className="font-mono text-dim" translate="no">
                                        · {row.model.recipe}
                                      </span>
                                    )}
                                  </>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right">
                                <RowStatus row={row} />
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    ))}
                  </table>
                )}
              </div>
            </section>

            <div ref={inspectorRef} className="flex min-w-0 scroll-mt-3 flex-col min-[1100px]:min-h-0">
              {selected?.kind === 'runner' ? (
                <RunnerInspector key={selected.key} runner={selected.runner} status={selected.status} download={selected.dl} />
              ) : selected?.kind === 'lemonade' ? (
                <LemonadeInspector key={selected.key} model={selected.model} />
              ) : (
                <div className="grid flex-1 place-content-center justify-items-center gap-2 rounded-[12px] border border-line bg-panel p-8 text-center">
                  <Cpu size={22} className="text-dim" aria-hidden="true" />
                  <p className="max-w-[36ch] text-ui text-muted">Select a model to see and change its settings.</p>
                </div>
              )}
            </div>
          </div>

          <LogDock runner={logRunner ? { id: logRunner.id, name: logRunner.name } : null} prefer={selected?.kind === 'lemonade' ? 'lemonade' : 'runner'} lemonade={!!lemStatus?.installed || up} lemonadeExternal={lemStatus?.state === 'external'} />
        </div>
      </div>
    </div>
  )
}
