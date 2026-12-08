import { useEffect, useState } from 'react'
import clsx from 'clsx'
import type { SystemUsage } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp, type Page } from '@/lib/store'
import { Button, Modal, PageTitle } from '@/components/ui'
import { AddModelModal } from '../run/AddModel'
import { BACKEND, FLAVOUR, engineStatus, shortTag } from '../run/Engine'
import { AddProvider } from './AddProvider'
import { EngineDialog } from './EngineDialog'
import { ensureLocal, useLocal } from './local'
import { isOllama } from './rows'
import { useModelsUi } from './ui'

const TABS: { page: Page; label: string; also?: Page[] }[] = [
  { page: 'providers', label: 'Library', also: ['run'] },
  { page: 'arena', label: 'Arena' },
  { page: 'evals', label: 'Evals' }
]

/** What this PC is using, every `every` ms while mounted. */
function useUsage(every: number): SystemUsage | null {
  const [usage, setUsage] = useState<SystemUsage | null>(null)
  useEffect(() => {
    let on = true
    const tick = () => void api.runs.usage().then((u) => on && setUsage(u), () => undefined)
    tick()
    const t = setInterval(tick, every)
    return () => {
      on = false
      clearInterval(t)
    }
  }, [every])
  return usage
}

const GiB = (mib: number) => (mib / 1024).toFixed(mib >= 10240 ? 0 : 1)

function meters(u: SystemUsage | null) {
  const gpuPct = u?.gpu ? Math.round((u.gpu.usedMiB / u.gpu.totalMiB) * 100) : 0
  const ramPct = u ? Math.round((u.ramUsedMiB / u.ramTotalMiB) * 100) : 0
  return [
    {
      label: 'GPU',
      name: u?.gpu ? `GPU memory, ${u.gpu.name}` : 'GPU memory',
      pct: gpuPct,
      detail: u?.gpu ? `about ${GiB(u.gpu.usedMiB)} / ${GiB(u.gpu.totalMiB)} GB` : 'No GPU found',
      color: 'bg-crimson'
    },
    { label: 'CPU', name: u ? `CPU, ${u.cores} threads` : 'CPU', pct: u?.cpuPct ?? 0, detail: `${u?.cpuPct ?? 0}% busy`, color: 'bg-[#8a8aff]' },
    { label: 'RAM', name: 'Memory', pct: ramPct, detail: u ? `${GiB(u.ramUsedMiB)} / ${GiB(u.ramTotalMiB)} GB` : '', color: 'bg-ok' }
  ]
}

/**
 * The Models section's header: one title, the PC meter and the add buttons, then Library, Arena and Evals.
 * It also holds the dialogs those open (and the rail's Manage llama.cpp, and the update notification's See versions).
 */
export function ModelsHeader() {
  const page = useApp((s) => s.page)
  const setPage = useApp((s) => s.setPage)
  const loadProviders = useApp((s) => s.loadProviders)
  const dialog = useModelsUi((s) => s.dialog)
  const fromDisk = useModelsUi((s) => s.addFromDisk)
  const preset = useModelsUi((s) => s.providerPreset)
  const open = useModelsUi((s) => s.open)
  const close = useModelsUi((s) => s.close)
  const select = useModelsUi((s) => s.select)
  const setSource = useModelsUi((s) => s.setSource)
  const hardware = useLocal((s) => s.hardware)
  const engines = useLocal((s) => s.engines)
  const runners = useLocal((s) => s.runners)
  const usage = useUsage(dialog === 'pc' ? 2000 : 5000)
  useEffect(ensureLocal, [])
  const m = meters(usage)

  return (
    <header className="shrink-0 border-b border-line px-6 pt-5 mobile:px-3 mobile:pt-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle>Models</PageTitle>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => open('pc')}
            aria-label={`This PC: GPU ${m[0].pct}%, CPU ${m[1].pct}%, memory ${m[2].pct}%. Show details`}
            className="flex h-[34px] items-center gap-3.5 rounded-[7px] border border-line bg-panel px-3 transition-colors hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line mobile:hidden"
          >
            {m.map((x) => (
              <span key={x.label} aria-hidden="true" className="flex w-[84px] flex-col gap-1">
                <span className="flex justify-between text-[11.5px]">
                  <span className="text-muted">{x.label}</span>
                  <span className="font-mono tabular-nums">{x.pct}%</span>
                </span>
                <span className="h-1 overflow-hidden rounded-sm bg-line">
                  <span className={clsx('block h-full', x.color)} style={{ width: `${x.pct}%` }} />
                </span>
              </span>
            ))}
          </button>
          <Button className="h-[34px]" onClick={() => open('addLocal')}>
            Add local model
          </Button>
          <Button variant="primary" className="h-[34px]" onClick={() => open('addProvider')}>
            Add provider
          </Button>
        </div>
      </div>
      <nav aria-label="Models" className="mt-4 flex gap-5">
        {TABS.map((t) => {
          const on = t.page === page || !!t.also?.includes(page)
          return (
            <button
              key={t.page}
              type="button"
              aria-current={on ? 'page' : undefined}
              onClick={() => !on && setPage(t.page)}
              className={clsx(
                '-mb-px border-b-2 pb-2.5 pt-2 text-ui transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                on ? 'border-crimson font-medium text-fg' : 'border-transparent text-muted hover:text-fg'
              )}
            >
              {t.label}
            </button>
          )
        })}
      </nav>

      <PcDialog open={dialog === 'pc'} usage={usage} onClose={close} />
      <EngineDialog open={dialog === 'engine'} onClose={close} />
      <AddModelModal
        open={dialog === 'addLocal'}
        fromDisk={fromDisk}
        hardware={hardware}
        runners={runners ?? []}
        engines={engines}
        onClose={close}
        onAdded={(r) => {
          close()
          useLocal.getState().add(r)
          if (page !== 'providers' && page !== 'run') setPage('providers')
          setSource({ kind: 'all' })
          select(`r:${r.id}`)
        }}
      />
      <AddProvider
        open={dialog === 'addProvider'}
        preset={preset}
        onClose={close}
        onAdded={async (p) => {
          await loadProviders()
          if (page !== 'providers' && page !== 'run') setPage('providers')
          setSource({ kind: 'provider', id: p.id })
        }}
      />
    </header>
  )
}

/** This PC: fuller bars, the engines, and the local models loaded now. */
function PcDialog({ open, usage, onClose }: { open: boolean; usage: SystemUsage | null; onClose(): void }) {
  const engines = useLocal((s) => s.engines)
  const providers = useApp((s) => s.providers)
  const openDialog = useModelsUi((s) => s.open)
  const setSource = useModelsUi((s) => s.setSource)
  const setPage = useApp((s) => s.setPage)
  const [unloading, setUnloading] = useState<string | null>(null)
  const { cur, build, update } = engineStatus(engines)
  const ollama = providers.find((p) => !p.runnerId && isOllama(p))
  const m = meters(usage)
  return (
    <Modal
      open={open}
      onClose={onClose}
      width={540}
      title={
        <span>
          This PC
          <span className="mt-0.5 block text-caption font-normal text-dim">What local models are using right now.</span>
        </span>
      }
    >
      <div className="grid gap-3.5">
        {m.map((x) => (
          <div key={x.label} className="grid gap-1.5">
            <div className="flex justify-between gap-3 text-ui">
              <span>{x.name}</span>
              <span className="font-mono text-caption tabular-nums text-muted">{x.detail}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-line" role="meter" aria-label={x.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={x.pct}>
              <div className={clsx('h-full', x.color)} style={{ width: `${x.pct}%` }} />
            </div>
          </div>
        ))}
        {usage?.gpu && <p className="-mt-1.5 text-caption text-dim">GPU memory counts Cloth's own local models, worked out from their files and context.</p>}

        <div className="pt-1 text-caption text-dim">Engines</div>
        <div className="flex items-center gap-2.5 rounded-[10px] border border-line px-3 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="block text-ui">llama.cpp</span>
            <span className="mt-0.5 block text-caption text-dim">
              {build && cur ? (
                <>
                  {build.tag === 'local' ? 'Your own build' : shortTag(build.tag)}, {BACKEND[cur.backend]} ({FLAVOUR[cur.flavour].name}).{' '}
                  {update && <span className="text-warn">Update available</span>}
                </>
              ) : (
                'Not installed yet.'
              )}
            </span>
          </span>
          <Button size="sm" onClick={() => openDialog('engine')}>
            Manage
          </Button>
        </div>
        <div className="flex items-center gap-2.5 rounded-[10px] border border-line px-3 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="block text-ui">Ollama</span>
            <span className="mt-0.5 block text-caption text-dim">
              {ollama ? `Connected at ${ollama.baseUrl}, ${ollama.models.length} ${ollama.models.length === 1 ? 'model' : 'models'}.` : 'Not connected.'} Installed and updated outside Cloth.
            </span>
          </span>
          {ollama ? (
            <Button
              size="sm"
              onClick={() => {
                onClose()
                setPage('providers')
                setSource({ kind: 'server', id: ollama.id })
              }}
            >
              Show models
            </Button>
          ) : (
            <Button size="sm" onClick={() => openDialog('addProvider', { preset: 'ollama' })}>
              Connect
            </Button>
          )}
        </div>

        <div className="pt-1 text-caption text-dim">Loaded now</div>
        {usage?.loaded.length ? (
          usage.loaded.map((l) => (
            <div key={l.id} className="flex items-center gap-2.5 rounded-[10px] border border-line px-3 py-2.5">
              <span className="min-w-0 flex-1 truncate font-mono text-caption" translate="no">
                {l.name}
              </span>
              <span className="text-caption text-dim">about {GiB(l.aboutMiB)} GB, llama.cpp</span>
              <Button
                size="sm"
                loading={unloading === l.id}
                onClick={async () => {
                  setUnloading(l.id)
                  await attempt(() => api.runs.stop(l.id))
                  setUnloading(null)
                }}
              >
                Unload
              </Button>
            </div>
          ))
        ) : (
          <p className="rounded-[10px] border border-dashed border-line px-3 py-3 text-caption text-dim">No local model is loaded.</p>
        )}
        <p className="text-caption text-dim">Updates every 2 seconds while this window is open.</p>
      </div>
    </Modal>
  )
}
