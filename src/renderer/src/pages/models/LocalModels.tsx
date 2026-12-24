import { useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { CaretLeft, CaretRight, DownloadSimple } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { memoryRoom, type LocalChoice, type LocalPlan } from '@shared/local-plan'
import { estimateLemonadeMemory, formatGiB } from '@shared/run-memory'
import type { SystemUsage } from '@shared/types'
import { plural } from '@shared/text'
import { api, useAsync } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { Button, Input, Spinner } from '@/components/ui'
import { ProgressBar, live, stopped } from '../run/shared'
import { ModelsHeader, useUsage } from './ModelsHeader'
import { LocalModelInspector, type LocalInspectorTarget } from './LocalModelInspector'
import { LocalDetails } from './LocalDetails'
import { LogDock } from './LogDock'
import { ensureLemonade, isUp, useLemonade } from './lemonade'
import { ensureLocal, useLocal } from './local'
import { downloadChoice, installLemonade, switchLemonade } from './localActions'
import { groupRows, isLive, localRows, rowLine, rowState, type LocalRow } from './localRows'
import { runtimeNote, useLocalPlan } from './plan'
import { useModelsUi } from './ui'
import { HERE, gb } from './words'

const SEARCH_FROM = 9
const SUGGESTIONS = 3

function MemoryCard({ usage }: { usage: SystemUsage | null }) {
  const hardware = useLocal((s) => s.hardware)
  const status = useLemonade((s) => s.status)
  const models = useLemonade((s) => s.models)
  const config = useLemonade((s) => s.config)
  const installing = useLemonade((s) => s.installProgress)
  const openDialog = useModelsUi((s) => s.open)
  const [busy, setBusy] = useState(false)
  const room = hardware ? memoryRoom(hardware) : null
  const onCard = !!room && room.gpuGB > 0 && !room.shared
  const parts = [
    ...(usage?.loaded ?? []).filter((l) => !onCard || l.onGpu !== false).map((l) => ({ name: l.name, mib: l.aboutMiB })),
    ...(status?.loadedModels ?? [])
      .filter((l) => !onCard || !/npu|cpu/i.test(l.device ?? ''))
      .flatMap((l) => {
        const m = models.find((x) => x.id === l.model_name)
        const mib = m ? estimateLemonadeMemory(m, l.recipe_options, config?.ctxSize).totalMiB : 0
        return mib ? [{ name: l.model_name, mib }] : []
      })
  ]
  const byModels = parts.reduce((n, p) => n + p.mib, 0)
  const total = onCard ? (hardware?.gpus[0]?.totalMiB ?? 0) : (usage?.ramTotalMiB ?? hardware?.ramMiB ?? 0)
  const used = onCard ? byModels : Math.max(usage?.ramUsedMiB ?? 0, 0)
  const free = Math.max(0, total - used)
  const ofModels = Math.min(byModels, total)
  const rest = Math.max(0, Math.min(total, used) - ofModels)
  const uses = parts.map((p) => `${p.name} uses about ${formatGiB(p.mib)} GB`).join('. ')
  const pct = (mib: number) => `${total ? (mib / total) * 100 : 0}%`
  const up = isUp(status)
  const word = !status ? 'Checking the model server…' : up ? 'Lemonade is running' : status.state === 'starting' ? 'Lemonade is starting' : status.installed ? 'Lemonade is off' : 'Lemonade is not installed'
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    await fn()
    setBusy(false)
  }
  return (
    <section aria-label="Memory and model server" className="grid gap-3 rounded-[12px] border border-line bg-panel px-5 py-4 mobile:px-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="min-w-[220px] flex-1 text-ui text-muted">
          {total > 0 ? (
            <>
              <strong className="font-semibold text-fg">
                {onCard ? 'About ' : ''}
                {formatGiB(free)} GB free
              </strong>{' '}
              of {gb(total / 1024)}
              {room?.machine ? ` on ${room.machine}` : ''}.{uses ? ` ${uses}.` : ' No model is loaded.'}
            </>
          ) : (
            'Reading the memory…'
          )}
        </p>
        <span className="flex items-center gap-2 text-ui text-muted">
          <span aria-hidden="true" className={clsx('h-2 w-2 rounded-full', up ? 'bg-ok' : status?.state === 'error' ? 'bg-danger' : 'bg-line-strong')} />
          {word}
        </span>
        {status && !up && status.state !== 'starting' && !installing && (
          <Button size="sm" loading={busy} onClick={() => void run(() => (status.installed ? switchLemonade(true) : installLemonade()))}>
            {status.installed ? 'Turn on' : 'Install'}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => openDialog('pc')}>
          Manage
        </Button>
      </div>
      {total > 0 && (
        <div role="img" aria-label={`${formatGiB(free)} GB free of ${gb(total / 1024)}${uses ? `. ${uses}` : ''}`} className="flex h-2 overflow-hidden rounded-full bg-elev-2">
          <span className="bg-dim" style={{ width: pct(rest) }} />
          <span className="bg-ok" style={{ width: pct(ofModels) }} />
        </div>
      )}
      {installing && <ProgressBar p={installing} label="Installing Lemonade Server" onCancel={() => void api.lemonade.cancelInstall()} />}
      {status?.error && (
        <p role="alert" className="break-words text-caption text-danger-hi">
          Lemonade: {status.error}
        </p>
      )}
    </section>
  )
}

function ModelRows({ rows, selected, onPick }: { rows: LocalRow[]; selected: string | null; onPick(key: string): void }) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => {
        const on = r.key === selected
        return (
          <li key={r.key}>
            <button
              type="button"
              aria-current={on ? 'true' : undefined}
              onClick={() => onPick(r.key)}
              className={clsx('flex w-full items-center gap-3 px-4 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:min-h-14', on ? 'bg-tint/[0.08]' : 'hover:bg-tint/[0.04]')}
            >
              <span aria-hidden="true" className={clsx('h-2 w-2 shrink-0 rounded-full', r.loaded ? 'bg-ok' : r.starting ? 'bg-warn' : r.dl ? 'bg-info' : r.error ? 'bg-danger' : 'bg-line-strong')} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium text-fg" translate="no" title={r.name}>
                  {r.name}
                </span>
                <span className="block truncate text-caption text-dim">{rowLine(r)}</span>
              </span>
              <span className={clsx('shrink-0 text-caption tabular-nums', r.loaded ? 'text-ok' : r.error ? 'text-danger-hi' : 'text-muted')}>{rowState(r)}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function FitsCard({ plan }: { plan: LocalPlan | null }) {
  const openDialog = useModelsUi((s) => s.open)
  const select = useModelsUi((s) => s.select)
  const engines = useLocal((s) => s.engines)
  const progress = useLocal((s) => s.progress)
  const pulls = useLemonade((s) => s.pulls)
  const status = useLemonade((s) => s.status)
  const [busy, setBusy] = useState<string | null>(null)
  const downloading = (c: LocalChoice) => (c.source === 'runner' ? progress[`model:${c.id}`]?.state === 'downloading' : pulls[c.id]?.state === 'downloading')
  const offers = (plan?.choices ?? []).filter((c) => !c.installed && !downloading(c) && (c.source !== 'hub' || status?.installed || isUp(status))).slice(0, SUGGESTIONS)
  if (!plan) return null
  const start = async (c: LocalChoice) => {
    setBusy(c.key)
    const started = await downloadChoice(c)
    setBusy(null)
    if (started) select(c.source === 'runner' ? `r:${c.id}` : `l:${started.ref.modelId}`)
  }
  return (
    <section aria-label={`Fits ${HERE}`} className="rounded-[12px] border border-line bg-panel">
      <div className="flex items-center gap-2 px-4 py-3">
        <h2 className="flex-1 text-ui font-semibold text-fg">Fits {HERE}</h2>
        <Button size="sm" variant="ghost" onClick={() => openDialog('addLocal')}>
          See all
        </Button>
      </div>
      {offers.length ? (
        <ul className="divide-y divide-line border-t border-line">
          {offers.map((c) => (
            <li key={c.key} className="flex items-center gap-3 px-4 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium text-fg" translate="no" title={c.name}>
                  {c.name}
                </span>
                <span className="block text-caption text-dim">
                  {[`Uses about ${gb(c.needGB)} of memory`, c.vision && 'reads images', c.place === 'ram' && 'slow: runs outside the graphics card'].filter(Boolean).join(', ')}. {runtimeNote(engines, c)}
                </span>
              </span>
              <Button size="sm" aria-label={`Download ${c.name}, ${gb(c.downloadGB ?? 0)}`} icon={<DownloadSimple size={13} />} loading={busy === c.key} onClick={() => void start(c)}>
                {gb(c.downloadGB ?? 0)}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-line px-4 py-3 text-caption text-dim">{isUp(status) ? 'Nothing new to suggest. See all models to search for more.' : 'Turn on Lemonade to see more models.'}</p>
      )}
    </section>
  )
}

export function LocalPage() {
  const usage = useUsage(5000)
  const runners = useLocal((s) => s.runners)
  const statuses = useLocal((s) => s.statuses)
  const progress = useLocal((s) => s.progress)
  const lemStatus = useLemonade((s) => s.status)
  const lemModels = useLemonade((s) => s.models)
  const pulls = useLemonade((s) => s.pulls)
  const selectedKey = useModelsUi((s) => s.selected)
  const select = useModelsUi((s) => s.select)
  const openDialog = useModelsUi((s) => s.open)
  const plan = useLocalPlan()
  const { data: featured } = useAsync(() => api.runs.featured(), [], 'models:featured')
  const { data: moved, setData: setMoved } = useAsync(() => api.runs.migratedNotice(), [isUp(lemStatus), lemModels.length])
  const [query, setQuery] = useState('')
  const [unfolded, setUnfolded] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const details = useRef<HTMLDivElement>(null)
  useSyncEffect(() => {
    ensureLocal()
    ensureLemonade()
  }, [])

  const rows = useMemo(() => localRows({ runners: runners ?? [], statuses, progress, models: lemModels, pulls, usage, featured: featured ?? [] }), [runners, statuses, progress, lemModels, pulls, usage, featured])
  const { ready, other } = useMemo(() => groupRows(rows), [rows])
  const words = query.trim().toLowerCase()
  const matching = (list: LocalRow[]) => (words ? list.filter((r) => `${r.name} ${rowLine(r)}`.toLowerCase().includes(words)) : list)
  const shown = matching(ready)
  const others = matching(other)
  const selected = rows.find((r) => r.key === selectedKey) ?? shown[0] ?? ready[0] ?? other[0] ?? null
  const openOther = unfolded || !!words || (!!selected && other.includes(selected))

  const pick = (key: string) => {
    select(key)
    setAdvanced(false)
    if (!window.matchMedia('(min-width: 1000px)').matches) requestAnimationFrame(() => details.current?.scrollIntoView({ block: 'start' }))
  }
  const target: LocalInspectorTarget | null = !selected ? null : selected.kind === 'lemonade' ? { kind: 'lemonade', model: selected.model } : { kind: 'prism', runner: selected.runner, status: selected.status, download: selected.dl }
  const running = (runners ?? []).find((r) => live(statuses[r.id] ?? stopped(r.id))) ?? null
  const logRunner = selected?.kind === 'runner' ? selected.runner : running

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ModelsHeader />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 mobile:px-3 mobile:py-3">
        <div className="grid gap-4">
          <MemoryCard usage={usage} />
          {!!moved?.length && (
            <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line bg-panel px-4 py-2.5 text-ui text-muted">
              <span className="min-w-0 flex-1">{moved.length === 1 ? `${moved[0].runnerName} now runs in Lemonade.` : `${plural(moved.length, 'model')} now run in Lemonade.`} No files were copied.</span>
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
          <div className="grid items-start gap-4 min-[1000px]:grid-cols-[minmax(0,1fr)_minmax(360px,420px)]">
            <div className="grid min-w-0 gap-4">
              <section aria-label="Local models" className="overflow-hidden rounded-[12px] border border-line bg-panel">
                <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <h2 className="flex-1 text-ui font-semibold text-fg">
                    Ready to use <span className="ml-1 font-normal tabular-nums text-dim">{ready.length}</span>
                  </h2>
                  {rows.length >= SEARCH_FROM && <Input type="search" aria-label="Search models" placeholder="Search" className="h-7 w-[180px]" value={query} onChange={(e) => setQuery(e.target.value)} />}
                </div>
                <div className="border-t border-line">
                  {runners === null || (lemStatus === null && !shown.length) ? (
                    <p role="status" className="flex items-center justify-center gap-2 py-8 text-caption text-dim">
                      <Spinner size={14} /> Finding your models…
                    </p>
                  ) : shown.length ? (
                    <ModelRows rows={shown} selected={selected?.key ?? null} onPick={pick} />
                  ) : words ? (
                    <p className="px-4 py-8 text-center text-ui text-dim">No models match.</p>
                  ) : (
                    <div className="grid justify-items-center gap-3 px-6 py-8 text-center">
                      <p className="text-ui text-muted">There are no models on {HERE} yet.</p>
                      <div className="flex flex-wrap justify-center gap-2">
                        <Button size="sm" variant="primary" onClick={() => openDialog('addLocal')}>
                          Find a model
                        </Button>
                        <Button size="sm" onClick={() => openDialog('addLocal', { fromDisk: true })}>
                          Use a file I have
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
                {others.length > 0 && (
                  <div className="border-t border-line">
                    <button
                      type="button"
                      aria-expanded={openOther}
                      onClick={() => setUnfolded(!openOther)}
                      className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-ui text-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:min-h-11"
                    >
                      <CaretRight size={12} aria-hidden="true" className={clsx('transition-transform motion-reduce:transition-none', openOther && 'rotate-90')} />
                      {plural(others.length, 'model')} Cloth can’t chat with
                    </button>
                    {openOther && <ModelRows rows={others} selected={selected?.key ?? null} onPick={pick} />}
                  </div>
                )}
              </section>
              <FitsCard plan={plan} />
            </div>
            <div ref={details} className="min-w-0 scroll-mt-3">
              {selected && target && advanced ? (
                <div className="grid gap-2">
                  <Button size="sm" variant="ghost" className="justify-self-start" icon={<CaretLeft size={13} />} onClick={() => setAdvanced(false)}>
                    Back
                  </Button>
                  <LocalModelInspector key={selected.key} target={target} usage={usage} />
                </div>
              ) : (
                selected && (
                  <LocalDetails
                    key={selected.key}
                    row={selected}
                    featured={selected.kind === 'runner' ? (featured?.find((f) => f.id === selected.runner.builtin) ?? null) : null}
                    room={plan?.room ?? null}
                    onAdvanced={() => setAdvanced(true)}
                    logOpen={logOpen}
                    onLog={() => setLogOpen(!logOpen)}
                  />
                )
              )}
            </div>
          </div>
          {logOpen && (
            <LogDock
              runner={logRunner ? { id: logRunner.id, name: logRunner.name } : null}
              prefer={selected?.kind === 'runner' && isLive(selected) ? 'runner' : 'lemonade'}
              lemonade={isUp(lemStatus) || !!lemStatus?.installed}
              lemonadeExternal={lemStatus?.state === 'external'}
            />
          )}
        </div>
      </div>
    </div>
  )
}
