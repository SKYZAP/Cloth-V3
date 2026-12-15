import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { ArrowLeft, ArrowSquareOut, Brain, CloudArrowDown, DownloadSimple, FolderOpen, Heart, Lock, MagnifyingGlass, Monitor, Play, Sparkle, UploadSimple } from '@phosphor-icons/react'
import type { EnginesState, FeaturedLocalModel, Hardware, HubFileGroup, HubFiles, HubFit, HubModel, LocalModelFile, Runner } from '@shared/types'
import { diffusionKit, IMAGE_MODEL_HINT } from '@shared/diffusion'
import { isPrismTernaryRef } from '@shared/lemonade'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { isMobile } from '@/lib/platform'
import { Button, Input, Modal, Segmented, Spinner } from '@/components/ui'
import { FitPill, GB, MiB, active, compact, fileSize, message, paramCount, progressKey, tokens, useNarrow } from './shared'
import { ensureLemonade, isUp, useLemonade } from '../models/lemonade'
import { useLocal } from '../models/local'
import { LemonadeCatalogDetail, LemonadeCatalogList, LemonadePullForm } from '../models/LemonadeCatalog'

type Source = 'featured' | 'catalog' | 'hub'

/** Where a model of this download size fits on this PC (with ~15% cache headroom). */
function sizeFit(gb: number | undefined, hw: Hardware | null): HubFit | null {
  if (!gb || !hw) return null
  const need = gb * 1.15
  const vram = (hw.gpus[0]?.totalMiB ?? 0) / 1024
  if (vram && need <= vram) return 'gpu'
  if (hw.gpus[0]?.vendor === 'apple') return 'too-big'
  return need <= vram + (hw.ramMiB / 1024) * 0.6 ? 'ram' : 'too-big'
}

/** Says whether the chosen size fits this PC's GPU and, if it doesn't, which size does. */
function FitSummary({ group, groups, hardware }: { group: HubFileGroup; groups: HubFileGroup[]; hardware: Hardware | null }) {
  const gpu = hardware?.gpus[0]
  // "your Apple M2 Pro GPU (11 GB)": say GPU once, whether or not the name has it.
  const yourGpu = gpu ? `your ${/gpu/i.test(gpu.name) ? gpu.name : `${gpu.name} GPU`} (${Math.round(gpu.totalMiB / 1024)} GB)` : 'your GPU'
  const biggestOnGpu = groups.filter((g) => g.fit === 'gpu' && g.quant !== group.quant).sort((a, b) => b.size - a.size)[0]
  const alt = biggestOnGpu ? ` ${biggestOnGpu.quant} fits on the GPU.` : ''
  const tone: Record<HubFit, string> = { gpu: 'border-ok/30 bg-ok/10 text-ok', ram: 'border-warn/30 bg-warn/10 text-warn', 'too-big': 'border-danger-line bg-danger-soft text-danger-hi' }
  const text =
    group.fit === 'gpu'
      ? `${group.quant} fits on ${yourGpu}, with room for a 32K context.`
      : group.fit === 'ram'
        ? `${group.quant} doesn’t fit on ${yourGpu}: part of it runs from system memory, which is slower.${alt}`
        : `${group.quant} is too big for ${gpu ? yourGpu : 'this PC'}: it needs about ${group.needGB} GB.${alt || ' Try a smaller model.'}`
  return (
    <p role="status" className={clsx('mb-3 rounded-[10px] border px-3 py-2 text-ui', tone[group.fit])}>
      {text}
    </p>
  )
}

export function hardwareLine(hw: Hardware): string {
  const gpu = hw.gpus[0]
  const ram = `${Math.round(hw.ramMiB / 1024)} GB system memory`
  return gpu ? `${gpu.name}, ${Math.round(gpu.totalMiB / 1024)} GB · ${ram}` : `No GPU found · ${ram}`
}

/** Inline Lemonade install/start prompt when a Lemonade action needs the server ready. */
function LemonadeSetupPrompt({ compact: isCompact = false }: { compact?: boolean }) {
  const status = useLemonade((s) => s.status)
  const [busy, setBusy] = useState<'install' | 'start' | null>(null)
  const run = async (kind: 'install' | 'start') => {
    setBusy(kind)
    await attempt(() => (kind === 'install' ? api.lemonade.install() : api.lemonade.start()))
    await useLemonade.getState().refresh()
    await useApp.getState().loadProviders().catch(() => undefined)
    setBusy(null)
  }
  const installed = !!status?.installed
  return (
    <div className={clsx('flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-line bg-card', isCompact ? 'px-3 py-2' : 'p-4')}>
      <div className="min-w-0 flex-1">
        <div className="text-ui font-medium text-fg">{installed ? 'Lemonade Server is stopped' : 'Install Lemonade Server'}</div>
        <p className="mt-0.5 text-caption text-dim">
          {installed
            ? 'Start Lemonade to browse its catalog and download Hugging Face or local GGUF models into it.'
            : 'Cloth uses Lemonade Server to run local chat, vision, embedding, and image models on your GPU, NPU, or CPU.'}
        </p>
      </div>
      {installed ? (
        <Button size="sm" variant="primary" icon={<Play size={13} />} loading={busy === 'start'} onClick={() => void run('start')}>
          Start Lemonade
        </Button>
      ) : (
        <Button size="sm" variant="primary" icon={<CloudArrowDown size={13} />} loading={busy === 'install'} onClick={() => void run('install')}>
          Install Lemonade
        </Button>
      )}
    </div>
  )
}

/**
 * Unified "Add local model" modal:
 * - Featured: PrismML Bonsai 2.5 & Bonsai 2 (managed PrismML runtime), Qwen 4 35B (Lemonade), and Lemonade picks
 * - Catalog: Full Lemonade catalog (Chat / Images / Embeddings / Other)
 * - Hugging Face: Search any GGUF, check hardware fit, and pull straight into Lemonade (or PrismML for ternary)
 * - From disk: Auto-routes standard & image GGUFs to Lemonade (`local_path`) and ternary GGUFs to PrismML
 */
export function AddModelModal({
  open,
  hardware,
  onClose,
  onAdded,
  onLemonadeAdded,
  fromDisk = false,
  runners = [],
  engines: _engines = null
}: {
  open: boolean
  hardware: Hardware | null
  onClose(): void
  onAdded(r: Runner): void
  /** A model went to Lemonade: its Lemonade name. */
  onLemonadeAdded?(name: string): void
  fromDisk?: boolean
  runners?: Runner[]
  engines?: EnginesState | null
}) {
  const narrow = useNarrow()
  const [disk, setDisk] = useState(fromDisk)
  useEffect(() => {
    if (open) setDisk(fromDisk)
  }, [open, fromDisk])
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<HubModel[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<HubModel | null>(null)
  const [source, setSource] = useState<Source>('featured')
  const [lemQuery, setLemQuery] = useState('')
  const [lemPicked, setLemPicked] = useState<string | null>(null)
  const [lemCustom, setLemCustom] = useState(false)
  const lemonadeUp = useLemonade((s) => isUp(s.status))
  const seq = useRef(0)

  useEffect(() => {
    if (!open || source !== 'hub') return
    const n = ++seq.current
    setSearching(true)
    const t = setTimeout(
      () =>
        void api.runs.searchModels(query).then(
          (r) => {
            if (n !== seq.current) return
            setResults(r)
            setError(null)
            setSearching(false)
          },
          (err) => {
            if (n !== seq.current) return
            setError(message(err))
            setSearching(false)
          }
        ),
      query ? 350 : 0
    )
    return () => clearTimeout(t)
  }, [query, open, source])

  useEffect(() => {
    if (open) return
    setPicked(null)
    setLemPicked(null)
    setLemCustom(false)
  }, [open])
  useEffect(() => {
    if (open) ensureLemonade()
  }, [open])
  useEffect(() => {
    if (open && lemonadeUp) void useLemonade.getState().loadModels()
  }, [open, lemonadeUp])

  const shown = results ?? []
  const isCatalog = !disk && source === 'catalog'
  const isHub = !disk && source === 'hub'
  const isFeatured = !disk && source === 'featured'

  const list = (
    <div className="flex min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-busy={searching}>
        <p className="sr-only" role="status" aria-live="polite">
          {results && !searching ? `${shown.length} models` : ''}
        </p>
        {error ? (
          <p className="px-1 py-6 text-ui text-danger-hi">
            {error}. Check the connection and type again to retry.
          </p>
        ) : results && !shown.length ? (
          <p className="px-1 py-6 text-ui text-dim">
            No GGUF models match “{query}”.
          </p>
        ) : (
          <ul className="grid gap-0.5" aria-label="Models">
            {shown.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => {
                    setPicked(m)
                    setDisk(false)
                  }}
                  aria-current={!disk && picked?.id === m.id ? 'true' : undefined}
                  className={clsx(
                    'grid w-full gap-1 rounded-[10px] px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                    !disk && picked?.id === m.id ? 'bg-elev-2' : 'hover:bg-elev'
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-ui font-semibold" translate="no">
                      {m.name}
                    </span>
                    {isPrismTernaryRef(m.id) && <span className="rounded-[5px] border border-crimson-line bg-crimson-soft px-1.5 py-px text-micro text-crimson-text">Ternary</span>}
                  </span>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-caption text-dim">
                    <span className="truncate" translate="no">
                      {m.author}
                    </span>
                    {paramCount(m.params) && <span className="tabular-nums">{paramCount(m.params)}</span>}
                    {m.reasoning && (
                      <span className="flex items-center gap-1">
                        <Brain size={12} aria-hidden="true" /> Reasons
                      </span>
                    )}
                    <span className="flex items-center gap-1 tabular-nums" title={`${m.downloads.toLocaleString()} downloads`}>
                      <DownloadSimple size={12} aria-hidden="true" />
                      {compact(m.downloads)}
                    </span>
                    {m.likes > 0 && (
                      <span className="flex items-center gap-1 tabular-nums">
                        <Heart size={12} aria-hidden="true" />
                        {compact(m.likes)}
                      </span>
                    )}
                    {m.gated && (
                      <span className="flex items-center gap-1">
                        <Lock size={12} aria-hidden="true" /> Licence required
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
            {!results && !error && (
              <li className="flex items-center gap-2 px-3 py-6 text-ui text-dim">
                <Spinner size={13} /> Loading popular models…
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  )

  const lemList = (
    <LemonadeCatalogList
      query={lemQuery}
      picked={disk ? null : lemPicked}
      onPick={(id) => {
        setLemPicked(id)
        setDisk(false)
      }}
    />
  )

  return (
    <Modal open={open} onClose={onClose} title="Add local model" width={Math.min(1240, Math.round(window.innerWidth * 0.86))}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Segmented
            value={disk ? 'featured' : source}
            onChange={(v) => {
              setSource(v)
              setDisk(false)
            }}
            items={[
              { value: 'featured', label: 'Featured' },
              { value: 'catalog', label: 'Lemonade catalog' },
              { value: 'hub', label: 'Hugging Face' }
            ]}
          />
          <Button icon={<FolderOpen size={14} />} aria-pressed={disk} className={clsx(disk && '!border-crimson-line !bg-crimson-soft')} onClick={() => setDisk(true)}>
            From disk
          </Button>
          {(isCatalog || isHub) && (
            <label className="relative min-w-[220px] flex-1">
              <span className="sr-only">{isCatalog ? 'Search Lemonade’s catalog' : 'Search Hugging Face'}</span>
              <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
              <Input
                autoFocus={!isMobile}
                type="search"
                name="model-search"
                spellCheck={false}
                autoComplete="off"
                placeholder={isCatalog ? 'Search Lemonade’s catalog, e.g. qwen, image, whisper…' : 'Search GGUFs on Hugging Face, e.g. qwen3, gemma, llama…'}
                value={isCatalog ? lemQuery : query}
                onChange={(e) => (isCatalog ? setLemQuery : setQuery)(e.target.value)}
                className="w-full pl-8 pr-8"
              />
              {isHub && searching && <Spinner size={13} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-dim" />}
            </label>
          )}
          {hardware && (
            <span className="ml-auto flex min-w-0 items-center gap-1.5 text-caption text-muted">
              <Monitor size={14} className="shrink-0 text-dim" aria-hidden="true" />
              <span className="truncate">This PC: {hardwareLine(hardware)}</span>
            </span>
          )}
        </div>

        {disk ? (
          <div className="flex h-[min(680px,64vh)] min-h-0 flex-col rounded-[12px] border border-line bg-elev">
            <DiskPane hardware={hardware} onBack={narrow ? () => setDisk(false) : undefined} onAdded={onAdded} onLemonadeAdded={onLemonadeAdded} />
          </div>
        ) : isFeatured ? (
          <div className="h-[min(700px,66vh)] min-h-0 overflow-y-auto overscroll-contain pr-1">
            <FeaturedPane hardware={hardware} runners={runners} onAdded={onAdded} onLemonadeAdded={onLemonadeAdded} />
          </div>
        ) : isCatalog && !lemonadeUp ? (
          <div className="grid h-[min(420px,54vh)] place-content-center px-4">
            <div className="max-w-[520px]">
              <LemonadeSetupPrompt />
            </div>
          </div>
        ) : narrow ? (
          <div className="flex h-[60vh] min-h-0 flex-col">
            {isCatalog ? (
              lemPicked ? (
                <LemonadeCatalogDetail key={lemPicked} id={lemPicked} hardware={hardware} onBack={() => setLemPicked(null)} onStarted={(n) => onLemonadeAdded?.(n)} />
              ) : lemCustom ? (
                <LemonadePullForm onBack={() => setLemCustom(false)} onStarted={(n) => onLemonadeAdded?.(n)} />
              ) : (
                <LemonadeCatalogList query={lemQuery} picked={null} onPick={setLemPicked} onCustom={() => setLemCustom(true)} />
              )
            ) : picked ? (
              <ModelDetail key={picked.id} model={picked} hardware={hardware} onBack={() => setPicked(null)} onAdded={onAdded} onLemonadeAdded={onLemonadeAdded} />
            ) : (
              list
            )}
          </div>
        ) : (
          <div className="grid h-[min(760px,68vh)] min-h-0 grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-4">
            {isCatalog ? lemList : list}
            <div className="flex min-h-0 flex-col rounded-[12px] border border-line bg-elev">
              {isCatalog ? (
                lemPicked ? (
                  <LemonadeCatalogDetail key={lemPicked} id={lemPicked} hardware={hardware} onStarted={(n) => onLemonadeAdded?.(n)} />
                ) : (
                  <LemonadePullForm onStarted={(n) => onLemonadeAdded?.(n)} />
                )
              ) : picked ? (
                <ModelDetail key={picked.id} model={picked} hardware={hardware} onAdded={onAdded} onLemonadeAdded={onLemonadeAdded} />
              ) : (
                <p className="m-auto max-w-[280px] text-center text-ui text-dim">Choose a Hugging Face GGUF to check how each size fits this PC and download it into Lemonade.</p>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

/** Curated local models: PrismML Bonsai 2.5 & Bonsai 2 (managed PrismML runtime), Qwen 4 35B (Lemonade), and Lemonade picks. */
function FeaturedPane({
  hardware,
  runners,
  onAdded,
  onLemonadeAdded
}: {
  hardware: Hardware | null
  runners: Runner[]
  onAdded(r: Runner): void
  onLemonadeAdded?(name: string): void
}) {
  const [featured, setFeatured] = useState<FeaturedLocalModel[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const progress = useLocal((s) => s.progress)
  const lemStatus = useLemonade((s) => s.status)
  const lemModels = useLemonade((s) => s.models)
  const pulls = useLemonade((s) => s.pulls)
  const lemonadeUp = isUp(lemStatus)
  const lemonadeReady = lemonadeUp || !!lemStatus?.installed

  useEffect(() => {
    void api.runs.featured().then(setFeatured, () => undefined)
  }, [])

  const prismModels = featured.filter((f) => f.backend === 'prism')
  const lemonadeFeatured = featured.filter((f) => f.backend === 'lemonade')
  const suggested = lemModels.filter((m) => m.suggested && !m.downloaded && !m.loaded).slice(0, 6)

  const startPrismDownload = async (item: FeaturedLocalModel) => {
    const runner = runners.find((r) => r.builtin === item.id)
    if (!runner) {
      useApp.getState().toast(`Couldn't find ${item.name} preset`, 'error')
      return
    }
    if (runner.modelPath) {
      onAdded(runner)
      return
    }
    setBusyId(item.id)
    void api.runs
      .downloadModel(runner.id)
      .then((updated) => {
        useLocal.getState().replace(updated)
        useApp.getState().toast(`${updated.name} downloaded and ready`, 'ok')
      })
      .catch((err) => {
        if (!/cancel|abort/i.test(message(err))) useApp.getState().toast(message(err), 'error')
      })
    useApp.getState().toast(`Downloading ${item.name}…`, 'ok')
    setBusyId(null)
    onAdded(runner)
  }

  const startLemonadeFeatured = async (item: FeaturedLocalModel) => {
    setBusyId(item.id)
    const name = await attempt(() =>
      api.lemonade.addHubModel({
        repo: item.repo,
        quant: item.quant,
        file: item.modelFile,
        projector: item.mmprojFile,
        name: item.name,
        reasoning: true,
        recipeOptions: {
          ctx_size: item.contextSize,
          ...(item.llamacppArgs ? { llamacpp_args: item.llamacppArgs } : {})
        }
      })
    )
    setBusyId(null)
    if (name) {
      useApp.getState().toast(`Downloading ${item.name} into Lemonade`, 'ok')
      onLemonadeAdded?.(name)
    }
  }

  const startSuggested = (id: string) => {
    void attempt(() => api.lemonade.pull({ modelName: id })).then(() => useLemonade.getState().loadModels())
    useApp.getState().toast(`Downloading ${id}`, 'ok')
    onLemonadeAdded?.(id)
  }

  return (
    <div className="grid gap-5 py-1">
      {/* Section 1: PrismML Ternary Models (Bonsai 2.5 & Bonsai 2) */}
      <div className="grid gap-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-ui font-semibold text-fg">
            <Sparkle size={14} className="text-crimson-text" aria-hidden="true" />
            PrismML Ternary Models (1-bit)
          </h3>
          <span className="text-caption text-dim">Pinned in Models › Local · managed PrismML runtime auto-configured</span>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {prismModels.map((item) => {
            const runner = runners.find((r) => r.builtin === item.id)
            const dl = runner ? active(progress[progressKey('model', runner.id)]) : null
            const downloaded = !!runner?.modelPath
            const fit = sizeFit(item.weightsGB + item.visionGB + item.kvPer32K * 0.52, hardware)
            return (
              <div key={item.id} className="flex flex-col justify-between gap-3 rounded-[12px] border border-line bg-elev p-4">
                <div className="grid gap-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-body font-semibold text-fg" translate="no">
                      {item.name}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {downloaded && <span className="rounded-[5px] border border-ok/30 bg-ok/10 px-1.5 py-px text-micro font-medium text-ok">On disk</span>}
                      {fit && <FitPill fit={fit} />}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-caption text-dim" translate="no">
                    <span>{item.quant}</span>
                    <span>·</span>
                    <span>
                      {item.weightsGB.toFixed(1)} GB{item.visionGB ? ` + ${item.visionGB.toFixed(1)} GB vision` : ''}
                    </span>
                    <span>·</span>
                    <span>{item.estSpeed}</span>
                  </div>
                  <p className="text-caption text-muted">{item.note}</p>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="truncate font-mono text-micro text-dim" translate="no">
                    {item.repo}
                  </span>
                  {downloaded ? (
                    <Button size="sm" variant="outline" onClick={() => runner && onAdded(runner)}>
                      Open in Local
                    </Button>
                  ) : dl ? (
                    <Button size="sm" variant="outline" onClick={() => runner && onAdded(runner)}>
                      Downloading {dl.total ? `${Math.floor((dl.received / dl.total) * 100)}%` : '…'}
                    </Button>
                  ) : (
                    <Button size="sm" variant="primary" icon={<DownloadSimple size={13} />} loading={busyId === item.id} onClick={() => void startPrismDownload(item)}>
                      Download {item.name.replace(' 27B', '')}
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Section 2: Featured Lemonade Presets (Qwen 4 35B + Lemonade Suggested) */}
      <div className="grid gap-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-ui font-semibold text-fg">Featured Lemonade Models</h3>
          <span className="text-caption text-dim">Pulled &amp; managed directly by Lemonade Server</span>
        </div>
        {!lemonadeReady && <LemonadeSetupPrompt compact />}
        <div className="grid gap-3 md:grid-cols-2">
          {lemonadeFeatured.map((item) => {
            const fit = sizeFit(item.weightsGB + item.visionGB, hardware)
            const existing = lemModels.find((m) => m.id.toLowerCase().includes('qwen4-35b') || m.checkpoint?.includes(item.repo))
            const dl = existing ? active(pulls[existing.id]) : null
            return (
              <div key={item.id} className="flex flex-col justify-between gap-3 rounded-[12px] border border-line bg-elev p-4">
                <div className="grid gap-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-body font-semibold text-fg" translate="no">
                      {item.name}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {existing?.downloaded && <span className="rounded-[5px] border border-ok/30 bg-ok/10 px-1.5 py-px text-micro font-medium text-ok">On disk</span>}
                      {fit && <FitPill fit={fit} />}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-caption text-dim" translate="no">
                    <span>{item.quant}</span>
                    <span>·</span>
                    <span>{item.weightsGB.toFixed(1)} GB</span>
                    <span>·</span>
                    <span>{item.estSpeed}</span>
                  </div>
                  <p className="text-caption text-muted">{item.note}</p>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="truncate font-mono text-micro text-dim" translate="no">
                    {item.repo}
                  </span>
                  {existing?.downloaded ? (
                    <Button size="sm" variant="outline" onClick={() => onLemonadeAdded?.(existing.id)}>
                      Open in Local
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<DownloadSimple size={13} />}
                      loading={busyId === item.id}
                      disabled={!lemonadeReady || !!dl}
                      title={!lemonadeReady ? 'Install Lemonade Server above first' : undefined}
                      onClick={() => void startLemonadeFeatured(item)}
                    >
                      {dl ? 'Downloading…' : 'Download to Lemonade'}
                    </Button>
                  )}
                </div>
              </div>
            )
          })}

          {suggested.map((m) => {
            const fit = sizeFit(m.sizeGB, hardware)
            const dl = active(pulls[m.id])
            return (
              <div key={m.id} className="flex flex-col justify-between gap-3 rounded-[12px] border border-line bg-elev p-4">
                <div className="grid gap-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="truncate font-mono text-ui font-semibold text-fg" translate="no">
                      {m.id}
                    </span>
                    {fit && <FitPill fit={fit} />}
                  </div>
                  <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-caption text-dim">
                    {m.sizeGB ? <span className="tabular-nums">{m.sizeGB.toFixed(1)} GB</span> : null}
                    {m.recipe && (
                      <span className="font-mono" translate="no">
                        {m.recipe}
                      </span>
                    )}
                    {m.labels.length > 0 && <span className="truncate">{m.labels.slice(0, 3).join(' · ')}</span>}
                  </div>
                </div>
                <div className="flex items-center justify-end pt-1">
                  <Button size="sm" variant="outline" icon={<DownloadSimple size={13} />} disabled={!!dl} onClick={() => startSuggested(m.id)}>
                    {dl ? 'Downloading…' : 'Download'}
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function ModelDetail({
  model,
  hardware,
  onBack,
  onAdded,
  onLemonadeAdded
}: {
  model: HubModel
  hardware: Hardware | null
  onBack?(): void
  onAdded(r: Runner): void
  onLemonadeAdded?(name: string): void
}) {
  const kit = model.image ? diffusionKit(model.id) : null
  const lemStatus = useLemonade((s) => s.status)
  const lemonadeReady = isUp(lemStatus) || !!lemStatus?.installed
  const [files, setFiles] = useState<HubFiles | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [quant, setQuant] = useState<string | null>(null)
  const [projector, setProjector] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const load = () => {
    setError(null)
    api.runs.hubFiles(model.id, model.params).then(
      (f) => {
        setFiles(f)
        setQuant((f.groups.find((g) => g.recommended) ?? f.groups.find((g) => g.fit !== 'too-big') ?? f.groups[0])?.quant ?? null)
        // The smallest vision file is as good as the larger ones for most uses.
        setProjector([...f.projectors].sort((a, b) => a.size - b.size)[0]?.path ?? null)
      },
      (err) => setError(message(err))
    )
  }
  useEffect(load, [model.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const group = files?.groups.find((g) => g.quant === quant)
  const proj = files?.projectors.find((p) => p.path === projector)
  const need = group ? group.needGB * GB + (proj?.size ?? 0) : 0
  const isTernary = isPrismTernaryRef(model.id) || isPrismTernaryRef(group?.quant)

  const add = async () => {
    if (!group) return
    if (model.image) {
      setAdding(true)
      const name = await attempt(() => api.lemonade.addImageModel({ repo: model.id, file: group.files[0].path }))
      setAdding(false)
      if (name) onLemonadeAdded?.(name)
      return
    }
    if (isTernary) {
      setAdding(true)
      const r = await attempt(() => api.runs.addHubModel({ repo: model.id, quant: group.quant, projector, name: model.name, params: model.params }))
      setAdding(false)
      if (r) onAdded(r)
      return
    }
    // All standard GGUFs route straight into Lemonade Server.
    setAdding(true)
    const name = await attempt(() =>
      api.lemonade.addHubModel({
        repo: model.id,
        quant: group.quant,
        file: group.files[0].path,
        projector,
        name: model.name,
        reasoning: !!model.reasoning,
        embedding: /embed|bge-|e5-|nomic-embed/i.test(model.id),
        reranking: /rerank/i.test(model.id)
      })
    )
    setAdding(false)
    if (name) {
      useApp.getState().toast(`Downloading ${model.name} into Lemonade`, 'ok')
      onLemonadeAdded?.(name)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-start gap-2 border-b border-line px-4 py-3">
        {onBack && (
          <Button size="sm" variant="ghost" icon={<ArrowLeft size={13} />} onClick={onBack} aria-label="Back to results" />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-body font-semibold" translate="no">
            {model.name}
          </div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-caption text-dim">
            {paramCount(model.params) && <span>{paramCount(model.params)} parameters</span>}
            {model.contextLength && <span>{tokens(model.contextLength)} context</span>}
            {model.reasoning && <span>{model.reasoning === 'levels' ? 'Reasoning levels' : 'Thinking on or off'}</span>}
          </div>
        </div>
        <Button size="sm" variant="ghost" icon={<ArrowSquareOut size={13} />} onClick={() => void api.app.openExternal(`https://huggingface.co/${model.id}`)}>
          Hugging Face
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
        {error ? (
          <div className="grid gap-2 py-4 text-ui">
            <p className="text-danger-hi">{error}</p>
            <Button size="sm" className="w-fit" onClick={load}>
              Try again
            </Button>
          </div>
        ) : !files ? (
          <p className="flex items-center gap-2 py-4 text-ui text-dim">
            <Spinner size={13} /> Reading the file list…
          </p>
        ) : !files.groups.length ? (
          <p className="py-4 text-ui text-dim">This repository has no GGUF files Cloth can tell apart. Download one yourself and choose it from disk.</p>
        ) : (
          <>
            {group && <FitSummary group={group} groups={files.groups} hardware={hardware} />}
            <fieldset className="grid gap-1">
              <legend className="mb-2 text-ui font-semibold">Size</legend>
              {files.groups.map((g) => (
                <label
                  key={g.quant}
                  className={clsx(
                    'grid cursor-default grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 rounded-[10px] border px-3 py-2 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-crimson-line',
                    quant === g.quant ? 'border-crimson-line bg-elev-2' : 'border-transparent hover:bg-elev-2'
                  )}
                >
                  <input type="radio" name="quant" value={g.quant} checked={quant === g.quant} onChange={() => setQuant(g.quant)} className="accent-[var(--color-crimson)]" />
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="font-mono text-ui font-medium" translate="no">
                        {g.quant}
                      </span>
                      {g.recommended && <span className="rounded border border-ok/40 px-1.5 py-px text-micro font-medium text-ok">Recommended</span>}
                    </span>
                    <span className="block text-caption tabular-nums text-dim">
                      {fileSize(g.size)} download{g.files.length > 1 ? ` in ${g.files.length} parts` : ''}, needs about {g.needGB} GB
                    </span>
                  </span>
                  <FitPill fit={g.fit} />
                </label>
              ))}
            </fieldset>
          </>
        )}

        {files && files.projectors.length > 0 && (
          <label className="mt-3 flex items-start gap-2.5 rounded-[10px] px-3 py-2 text-ui hover:bg-elev-2">
            <input type="checkbox" checked={!!projector} onChange={(e) => setProjector(e.target.checked ? ([...files.projectors].sort((a, b) => a.size - b.size)[0]?.path ?? null) : null)} className="mt-0.5 accent-[var(--color-crimson)]" />
            <span>
              Image input
              <span className="block text-caption text-dim">
                Adds the vision file ({fileSize(files.projectors.find((p) => p.path === projector)?.size ?? files.projectors[0].size)}) so chats can send it pictures.
              </span>
            </span>
          </label>
        )}
      </div>

      {group && model.image && (
        <div className="grid gap-3 border-t border-line px-4 py-3">
          <p className="text-caption text-muted">
            {IMAGE_MODEL_HINT}{' '}
            {kit
              ? `Lemonade also downloads the ${kit.textEncoder.file.replace(/\.gguf$/i, '')} text encoder and the VAE it needs.`
              : 'Cloth doesn’t know which text encoder and VAE this model needs yet, so it can’t set it up.'}
          </p>
          {!lemonadeReady && kit && <LemonadeSetupPrompt compact />}
          <div className="flex items-center justify-end gap-2">
            <Button variant="primary" icon={<DownloadSimple size={13} />} loading={adding} disabled={!kit || !lemonadeReady} onClick={() => void add()}>
              Download to Lemonade
            </Button>
          </div>
        </div>
      )}

      {group && !model.image && (
        <div className="grid gap-3 border-t border-line px-4 py-3">
          {hardware && <MemoryPreview need={need} hardware={hardware} />}
          {!isTernary && !lemonadeReady && <LemonadeSetupPrompt compact />}
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption text-dim">
              {isTernary ? 'Runs on Cloth’s managed PrismML ternary runtime.' : 'Downloads and runs through Lemonade Server.'}
            </span>
            <Button
              variant="primary"
              icon={<DownloadSimple size={13} />}
              loading={adding}
              disabled={group.fit === 'too-big' || (!isTernary && !lemonadeReady)}
              title={group.fit === 'too-big' ? 'Too big for this PC: pick a smaller size' : !isTernary && !lemonadeReady ? 'Install Lemonade Server first' : undefined}
              onClick={() => void add()}
            >
              {isTernary ? 'Download & add' : 'Download to Lemonade'}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

/** How much of the GPU (and system memory past it) a size would take with a 32K context. */
function MemoryPreview({ need, hardware }: { need: number; hardware: Hardware }) {
  const gpu = hardware.gpus[0]
  const cap = gpu ? gpu.totalMiB * MiB : hardware.ramMiB * MiB
  const pct = Math.min(100, (need / cap) * 100)
  const spill = gpu ? need - cap * 0.95 : 0
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-caption">
        <span className="text-muted">With a 32K context</span>
        <span className="tabular-nums text-dim">
          {(need / GB).toFixed(1)} of {Math.round(cap / GB)} GB {gpu ? 'on the GPU' : 'memory'}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-line" role="meter" aria-label="Memory needed" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <div className={clsx('h-full rounded-full', spill > 0 ? 'bg-warn' : 'bg-ok')} style={{ width: `${pct}%` }} />
      </div>
      {spill > 0 && <p className="text-caption text-warn">About {(spill / GB).toFixed(1)} GB goes to system memory, which is several times slower.</p>}
    </div>
  )
}

const GGUF = [{ name: 'GGUF model', extensions: ['gguf'] }]

/** A model a file this size needs with a 32K context, roughly (same rule as the Hugging Face sizes). */
const needFor = (bytes: number) => bytes + 0.6 * GB + Math.min(bytes / (5 * GB), 6) * 1.5 * GB

function fitFor(bytes: number, hw: Hardware | null): HubFit | null {
  if (!hw) return null
  const need = needFor(bytes)
  const vram = (hw.gpus[0]?.totalMiB ?? 0) * MiB
  if (vram && need <= vram * 0.95) return 'gpu'
  if (hw.gpus[0]?.vendor === 'apple') return 'too-big'
  return need <= vram + hw.ramMiB * MiB * 0.6 ? 'ram' : 'too-big'
}

/** Add a .gguf already on this PC: auto-routes standard & image GGUFs to Lemonade in place, ternary GGUFs to PrismML. */
function DiskPane({
  hardware,
  onBack,
  onAdded,
  onLemonadeAdded
}: {
  hardware: Hardware | null
  onBack?(): void
  onAdded(r: Runner): void
  onLemonadeAdded?(name: string): void
}) {
  const lemStatus = useLemonade((s) => s.status)
  const lemonadeReady = isUp(lemStatus) || !!lemStatus?.installed
  const [files, setFiles] = useState<LocalModelFile[] | null>(null)
  const [chosen, setChosen] = useState<{ path: string; size: number | null } | null>(null)
  const [mmproj, setMmproj] = useState('')
  const [adding, setAdding] = useState(false)
  useEffect(() => {
    void api.runs.localModelFiles().then(
      (list) => {
        setFiles(list)
        const first = list.find((f) => !f.projector)
        if (first) setChosen((c) => c ?? { path: first.path, size: first.size })
      },
      () => setFiles([])
    )
  }, [])
  const models = files?.filter((f) => !f.projector) ?? []
  const projectors = files?.filter((f) => f.projector) ?? []
  const pick = async (title: string) => (await attempt(() => api.app.pickPaths({ title, filters: GGUF })))?.[0] ?? null
  const choose = async () => {
    const path = await pick('Choose a model')
    if (path) setChosen({ path, size: files?.find((f) => f.path === path)?.size ?? null })
  }
  const chosenTernary = chosen ? isPrismTernaryRef(chosen.path) : false
  const add = async () => {
    if (!chosen) return
    setAdding(true)
    const res = await attempt(() => api.runs.addLocalFile({ path: chosen.path, mmprojPath: mmproj.trim() || null }))
    setAdding(false)
    if (!res) return
    if (res.backend === 'lemonade') onLemonadeAdded?.(res.name)
    else onAdded(res.runner)
  }
  const outside = chosen && !models.some((f) => f.path === chosen.path)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-start gap-2 border-b border-line px-4 py-3">
        {onBack && <Button size="sm" variant="ghost" icon={<ArrowLeft size={13} />} onClick={onBack} aria-label="Back to results" />}
        <div className="min-w-0 flex-1">
          <div className="text-body font-semibold">Add from disk</div>
          <p className="mt-0.5 text-caption text-dim">
            Use a GGUF file you already have without copying it. Standard &amp; image GGUFs register in Lemonade; PrismML ternary GGUFs use the managed PrismML runtime.
          </p>
        </div>
      </div>
      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto overscroll-contain px-4 py-3">
        <button
          type="button"
          onClick={() => void choose()}
          className="flex h-[110px] flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed border-line-strong bg-bg text-ui text-muted transition-colors hover:border-crimson-line hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
        >
          <UploadSimple size={20} aria-hidden="true" />
          Choose a .gguf file
        </button>
        {outside && chosen && (
          <div className="grid gap-0.5 rounded-[10px] border border-crimson-line bg-elev-2 px-3 py-2">
            <span className="truncate font-mono text-caption font-medium" translate="no" title={chosen.path}>
              {chosen.path.split(/[\\/]/).pop()}
            </span>
            <span className="truncate text-caption text-dim" title={chosen.path}>
              {chosen.path}
            </span>
          </div>
        )}
        <div className="text-caption text-dim">Found in your models folder</div>
        {files === null ? (
          <p className="flex items-center gap-2 text-caption text-dim">
            <Spinner size={12} /> Looking…
          </p>
        ) : !models.length ? (
          <p className="text-caption text-dim">No .gguf files there yet.</p>
        ) : (
          <fieldset className="grid gap-1">
            <legend className="sr-only">Models folder</legend>
            {models.map((f) => {
              const fit = fitFor(f.size, hardware)
              const on = chosen?.path === f.path
              return (
                <label
                  key={f.path}
                  className={clsx(
                    'grid cursor-default grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 rounded-[10px] border px-3 py-2 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-crimson-line',
                    on ? 'border-crimson-line bg-elev-2' : 'border-line hover:bg-elev-2'
                  )}
                >
                  <input type="radio" name="disk-file" checked={on} onChange={() => setChosen({ path: f.path, size: f.size })} className="accent-[var(--color-crimson)]" />
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-caption font-medium" translate="no">
                      {f.name}
                    </span>
                    <span className="block truncate text-caption text-dim" title={f.path}>
                      {fileSize(f.size)}
                    </span>
                  </span>
                  {fit && <FitPill fit={fit} />}
                </label>
              )
            })}
          </fieldset>
        )}
        <label className="grid gap-1.5 text-caption text-dim">
          Vision file (optional)
          <div className="flex gap-2">
            <Input className="min-w-0 flex-1 font-mono" placeholder="mmproj-*.gguf" list="mmproj-found" value={mmproj} onChange={(e) => setMmproj(e.target.value)} spellCheck={false} />
            <Button onClick={() => void pick('Choose a vision file (mmproj)').then((p) => p && setMmproj(p))}>Choose…</Button>
          </div>
          <datalist id="mmproj-found">
            {projectors.map((p) => (
              <option key={p.path} value={p.path} />
            ))}
          </datalist>
        </label>
      </div>
      <div className="grid gap-3 border-t border-line px-4 py-3">
        {hardware && chosen?.size ? <MemoryPreview need={needFor(chosen.size)} hardware={hardware} /> : null}
        {chosen && !chosenTernary && !lemonadeReady && <LemonadeSetupPrompt compact />}
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-dim">
            {!chosen ? 'Pick a .gguf file to add.' : chosenTernary ? 'Detected PrismML ternary format → managed PrismML runtime.' : 'Registers in Lemonade Server (zero file copy).'}
          </span>
          <Button variant="primary" loading={adding} disabled={!chosen || (!chosenTernary && !lemonadeReady)} onClick={() => void add()}>
            Add model
          </Button>
        </div>
      </div>
    </div>
  )
}
