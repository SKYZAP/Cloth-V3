import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Cloud, Desktop, Plus } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import type { SystemUsage } from '@shared/types'
import { api } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { preloadPage, preloadPages } from '@/lib/preload'
import { useSyncEffect } from '@/lib/hooks'
import { attempt, useApp, type Page } from '@/lib/store'
import { Button, Modal } from '@/components/ui'
import { SectionHeader } from '@/components/SectionHeader'
import { AddModelModal } from '../run/AddModel'
import { AddProvider } from './AddProvider'
import { ServerSettingsDialog } from './ServerSettingsDialog'
import { ensureLocal, useLocal } from './local'
import { isLemonade, isOllama } from './rows'
import { useModelsUi } from './ui'
import { lemonadeListId } from '@shared/lemonade'
import { estimateLemonadeMemory, formatGiB } from '@shared/run-memory'
import { ensureLemonade, isUp, useLemonade } from './lemonade'
import { installLemonade, switchLemonade } from './localActions'
import { HERE, Here, ON_HERE } from './words'

const TABS: { page: Page; label: string }[] = [
  { page: 'run', label: ON_HERE },
  { page: 'providers', label: 'All models' },
  { page: 'arena', label: 'Test models' }
]

export function useUsage(every: number): SystemUsage | null {
  const [usage, setUsage] = useCachedState<SystemUsage | null>('models:usage', null)
  useSyncEffect(() => {
    let on = true
    const tick = () => void api.runs.usage().then((u) => on && setUsage(u), () => undefined)
    tick()
    const t = setInterval(tick, every)
    return () => {
      on = false
      clearInterval(t)
    }
  }, [every, setUsage])
  return usage
}

const GiB = (mib: number) => formatGiB(mib)

function meters(u: SystemUsage | null, extraGpuMiB = 0, exactGpu = false) {
  const usedGpu = u?.gpu ? Math.min(u.gpu.totalMiB, u.gpu.usedMiB + extraGpuMiB) : 0
  const gpuPct = u?.gpu && u.gpu.totalMiB ? Math.round((usedGpu / u.gpu.totalMiB) * 100) : 0
  const ramPct = u ? Math.round((u.ramUsedMiB / u.ramTotalMiB) * 100) : 0
  return [
    {
      label: 'GPU',
      name: u?.gpu ? `GPU memory, ${u.gpu.name}` : 'GPU memory',
      pct: gpuPct,
      detail: u?.gpu ? `${exactGpu ? '' : 'about '}${GiB(usedGpu)} / ${GiB(u.gpu.totalMiB)} GB` : 'No GPU found',
      color: 'bg-crimson'
    },
    { label: 'CPU', name: u ? `CPU, ${u.cores} threads` : 'CPU', pct: u?.cpuPct ?? 0, detail: `${u?.cpuPct ?? 0}% busy`, color: 'bg-series-7' },
    { label: 'RAM', name: 'Memory', pct: ramPct, detail: u ? `${GiB(u.ramUsedMiB)} / ${GiB(u.ramTotalMiB)} GB` : '', color: 'bg-ok' }
  ]
}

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
  useSyncEffect(() => {
    ensureLocal()
    ensureLemonade()
    return preloadPages(['providers', 'run', 'arena', 'evals'])
  }, [])
  return (
    <header className="shrink-0 border-b border-line bg-bg px-5 py-2 mobile:px-3 mobile:py-2.5">
      <SectionHeader
        title="Models"
        current={page === 'evals' ? 'arena' : (TABS.find((t) => t.page === page)?.page ?? 'run')}
        tabs={TABS.map((t) => ({ id: t.page, label: t.label, open: () => setPage(t.page), onPrefetch: () => preloadPage(t.page) }))}
        actions={
          <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => open('add')}>
            Add model
          </Button>
        }
      />

      <Modal open={dialog === 'add'} onClose={close} title="Add a model" width={520}>
        <div className="grid gap-2.5">
          <AddChoice icon={<Desktop size={20} />} title={`Run one on ${HERE}`} text="Free and works offline. You see the size before anything downloads." onClick={() => open('addLocal')} />
          <AddChoice icon={<Cloud size={20} />} title="Connect an account or server" text="OpenAI, Anthropic, OpenRouter, Ollama and others. The provider may charge you." onClick={() => open('addProvider')} />
        </div>
      </Modal>
      <PcDialog open={dialog === 'pc'} usage={usage} onClose={close} />
      <ServerSettingsDialog open={dialog === 'engine'} onClose={close} />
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
          select(`r:${r.id}`)
          setPage('run')
        }}
        onLemonadeAdded={(name) => {
          close()
          void useLemonade.getState().refresh()
          select(`l:${lemonadeListId(name)}`)
          setPage('run')
        }}
      />
      <AddProvider
        open={dialog === 'addProvider'}
        preset={preset}
        onClose={close}
        onAdded={async (p) => {
          await loadProviders()
          setPage('providers')
          setSource({ kind: 'provider', id: p.id })
        }}
      />
    </header>
  )
}

function AddChoice({ icon, title, text, onClick }: { icon: ReactNode; title: string; text: string; onClick(): void }) {
  return (
    <button type="button" onClick={onClick} className="flex items-start gap-3 rounded-[10px] border border-line bg-card p-4 text-left outline-none transition-colors hover:border-line-strong hover:bg-tint/[0.04] focus-visible:ring-2 focus-visible:ring-crimson-line">
      <span aria-hidden="true" className="mt-0.5 text-muted">
        {icon}
      </span>
      <span>
        <span className="block text-body font-medium text-fg">{title}</span>
        <span className="mt-0.5 block text-ui text-muted">{text}</span>
      </span>
    </button>
  )
}

function PcDialog({ open, usage, onClose }: { open: boolean; usage: SystemUsage | null; onClose(): void }) {
  const providers = useApp((s) => s.providers)
  const openDialog = useModelsUi((s) => s.open)
  const setSource = useModelsUi((s) => s.setSource)
  const setPage = useApp((s) => s.setPage)
  const lemStatus = useLemonade((s) => s.status)
  const lemModels = useLemonade((s) => s.models)
  const lemConfig = useLemonade((s) => s.config)
  const [unloading, setUnloading] = useState<string | null>(null)
  const [switching, setSwitching] = useState(false)
  useSyncEffect(() => {
    if (open) void useLemonade.getState().refresh().catch(warned('reading the Lemonade state'))
  }, [open])
  const toggleServer = async () => {
    setSwitching(true)
    if (isUp(lemStatus)) await switchLemonade(false)
    else if (lemStatus?.installed) await switchLemonade(true)
    else await installLemonade()
    setSwitching(false)
  }
  const ollama = providers.find((p) => !p.runnerId && isOllama(p))
  const lemonadeProvider = providers.find((p) => isLemonade(p))
  const lemLoaded = (lemStatus?.loadedModels ?? []).map((l) => {
    const m = lemModels.find((x) => x.id === l.model_name)
    return {
      key: `lem:${l.model_name}`,
      kind: 'lemonade' as const,
      id: l.model_name,
      name: l.model_name,
      aboutMiB: m ? estimateLemonadeMemory(m, l.recipe_options, lemConfig?.ctxSize).totalMiB : 0,
      measured: false,
      device: l.device,
      label: l.recipe === 'sd-cpp' ? 'Image · GPU' : l.device ? `Lemonade · ${l.device}` : 'Lemonade'
    }
  })
  const prismLoaded = (usage?.loaded ?? []).map((l) => ({
    key: `r:${l.id}`,
    kind: 'prism' as const,
    id: l.id,
    name: l.name,
    aboutMiB: l.aboutMiB,
    measured: !!l.measured,
    device: undefined,
    label: 'Ternary · PrismML'
  }))
  const allLoaded = [...lemLoaded, ...prismLoaded]
  const lemGpuMiB = lemLoaded.filter((l) => !/npu|cpu/i.test(l.device ?? '')).reduce((n, l) => n + l.aboutMiB, 0)
  const exactGpu = lemGpuMiB === 0 && prismLoaded.length > 0 && prismLoaded.every((l) => l.measured)
  const m = meters(usage, lemGpuMiB, exactGpu)

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={540}
      title={
        <span>
          {Here}
          <span className="mt-0.5 block text-caption font-normal text-dim">What models are using right now.</span>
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
        {usage?.gpu && <p className="-mt-1.5 text-caption text-dim">GPU memory counts the models loaded here.</p>}

        <div className="pt-1 text-caption text-dim">Model servers</div>
        <div className="flex items-center gap-2.5 rounded-card border border-line px-3 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="block text-ui">Lemonade Server</span>
            <span className="mt-0.5 block text-caption text-dim">
              {lemStatus?.state === 'running' || lemStatus?.state === 'external'
                ? `Running at ${lemStatus.url}${lemStatus.loadedModels.length ? `, ${lemStatus.loadedModels.length} loaded` : ''}.`
                : lemStatus?.installed
                  ? `Installed (${lemStatus.version ?? 'local'}), stopped.`
                  : lemonadeProvider
                    ? `Connected at ${lemonadeProvider.baseUrl}.`
                    : `Not installed yet. It runs models on ${HERE}.`}
            </span>
          </span>
          {lemStatus && lemStatus.state !== 'starting' && (
            <Button size="sm" loading={switching} onClick={() => void toggleServer()}>
              {isUp(lemStatus) ? (lemStatus.managed ? 'Turn off' : 'Disconnect') : lemStatus.installed ? 'Turn on' : 'Install'}
            </Button>
          )}
          <Button size="sm" onClick={() => openDialog('engine')}>
            Settings
          </Button>
        </div>
        <div className="flex items-center gap-2.5 rounded-card border border-line px-3 py-2.5">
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
        {allLoaded.length ? (
          allLoaded.map((l) => (
            <div key={l.key} className="flex items-center gap-2.5 rounded-card border border-line px-3 py-2.5">
              <span className="min-w-0 flex-1 truncate font-mono text-caption" translate="no">
                {l.name}
              </span>
              <span className="text-caption text-dim">
                {l.aboutMiB > 0 ? `${l.measured ? '' : 'about '}${GiB(l.aboutMiB)} GB, ` : ''}
                {l.label}
              </span>
              <Button
                size="sm"
                loading={unloading === l.key}
                onClick={async () => {
                  setUnloading(l.key)
                  if (l.kind === 'lemonade') {
                    await attempt(() => api.lemonade.unload(l.id))
                    await useLemonade.getState().refresh()
                  } else {
                    await attempt(() => api.runs.stop(l.id))
                  }
                  setUnloading(null)
                }}
              >
                Unload
              </Button>
            </div>
          ))
        ) : (
          <p className="rounded-card border border-dashed border-line px-3 py-3 text-caption text-dim">No local model is loaded.</p>
        )}
        <p className="text-caption text-dim">Updates every 2 seconds while this window is open.</p>
      </div>
    </Modal>
  )
}
