import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { ArrowLeft, ArrowSquareOut, Brain, DownloadSimple, FolderOpen, Heart, Lock, MagnifyingGlass, Monitor, UploadSimple } from '@phosphor-icons/react'
import type { EnginesState, Hardware, HubFileGroup, HubFiles, HubFit, HubModel, LocalModelFile, Runner } from '@shared/types'
import { api } from '@/lib/api'
import { attempt } from '@/lib/store'
import { isMobile } from '@/lib/platform'
import { Button, Input, Modal, Segmented, Spinner } from '@/components/ui'
import { FitPill, GB, MiB, compact, fileSize, message, paramCount, tokens, useNarrow } from './shared'
import { diffusionKit, IMAGE_MODEL_HINT } from '@shared/diffusion'
import { ensureLemonade, isUp, useLemonade } from '../models/lemonade'
import { LemonadeCatalogDetail, LemonadeCatalogList, LemonadePullForm } from '../models/LemonadeCatalog'

type Source = 'hub' | 'lemonade'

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

/**
 * Search Hugging Face for GGUF models, see which sizes suit this PC, and add one as a runner; download a model
 * from Lemonade Server's catalog into Lemonade; or add a .gguf file already on disk (`fromDisk` opens on that side).
 */
export function AddModelModal({
  open,
  hardware,
  onClose,
  onAdded,
  onLemonadeAdded,
  fromDisk = false,
  runners = [],
  engines = null
}: {
  open: boolean
  hardware: Hardware | null
  onClose(): void
  onAdded(r: Runner): void
  /** A model went to Lemonade instead of a runner (from its catalog, or an image model): its Lemonade name. */
  onLemonadeAdded?(name: string): void
  fromDisk?: boolean
  /** Runners there are already, to pick a free port for a file from disk. */
  runners?: Runner[]
  /** The llama.cpp build a file from disk runs on. */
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
  const [source, setSource] = useState<Source>('hub')
  const [lemQuery, setLemQuery] = useState('')
  const [lemPicked, setLemPicked] = useState<string | null>(null)
  const [lemCustom, setLemCustom] = useState(false)
  const lemonadeUp = useLemonade((s) => isUp(s.status))
  const lemonade = source === 'lemonade' && lemonadeUp
  const seq = useRef(0)

  useEffect(() => {
    if (!open) return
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
  }, [query, open])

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

  // Every result is listed; whether a model fits this PC shows when you choose it (by size, in its details).
  const shown = results ?? []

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
    <Modal open={open} onClose={onClose} title="Add a model" width={Math.min(1240, Math.round(window.innerWidth * 0.86))}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="relative min-w-[240px] flex-1">
            <span className="sr-only">{lemonade ? 'Search Lemonade’s catalog' : 'Search Hugging Face'}</span>
            <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
            <Input
              autoFocus={!isMobile}
              type="search"
              name="model-search"
              spellCheck={false}
              autoComplete="off"
              placeholder={lemonade ? 'Search Lemonade’s catalog, e.g. qwen, image, whisper…' : 'Search models on Hugging Face, e.g. qwen3, gemma, llama…'}
              value={lemonade ? lemQuery : query}
              onChange={(e) => (lemonade ? setLemQuery : setQuery)(e.target.value)}
              className="w-full pl-8 pr-8"
            />
            {!lemonade && searching && <Spinner size={13} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-dim" />}
          </label>
          {lemonadeUp && (
            <Segmented
              value={source}
              onChange={(v) => {
                setSource(v)
                setDisk(false)
              }}
              items={[
                { value: 'hub', label: 'Hugging Face' },
                { value: 'lemonade', label: 'Lemonade catalog' }
              ]}
            />
          )}
          <Button icon={<FolderOpen size={14} />} aria-pressed={disk} className={clsx(disk && '!border-crimson-line !bg-crimson-soft')} onClick={() => setDisk(true)}>
            Add from disk
          </Button>
          {hardware && (
            <span className="flex min-w-0 items-center gap-1.5 text-caption text-muted">
              <Monitor size={14} className="shrink-0 text-dim" aria-hidden="true" />
              <span className="truncate">This PC: {hardwareLine(hardware)}</span>
            </span>
          )}
        </div>

        {narrow ? (
          <div className="flex h-[60vh] min-h-0 flex-col">
            {disk ? (
              <DiskPane hardware={hardware} runners={runners} engines={engines} onBack={() => setDisk(false)} onAdded={onAdded} />
            ) : lemonade ? (
              lemPicked ? (
                <LemonadeCatalogDetail key={lemPicked} id={lemPicked} hardware={hardware} onBack={() => setLemPicked(null)} onStarted={(n) => onLemonadeAdded?.(n)} />
              ) : lemCustom ? (
                <LemonadePullForm onBack={() => setLemCustom(false)} onStarted={(n) => onLemonadeAdded?.(n)} />
              ) : (
                <LemonadeCatalogList query={lemQuery} picked={null} onPick={setLemPicked} onCustom={() => setLemCustom(true)} />
              )
            ) : picked ? (
              <ModelDetail key={picked.id} model={picked} hardware={hardware} onBack={() => setPicked(null)} onAdded={onAdded} onImageAdded={onLemonadeAdded} />
            ) : (
              list
            )}
          </div>
        ) : (
          <div className="grid h-[min(760px,68vh)] min-h-0 grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-4">
            {lemonade ? lemList : list}
            <div className="flex min-h-0 flex-col rounded-[12px] border border-line bg-elev">
              {disk ? (
                <DiskPane hardware={hardware} runners={runners} engines={engines} onAdded={onAdded} />
              ) : lemonade ? (
                lemPicked ? (
                  <LemonadeCatalogDetail key={lemPicked} id={lemPicked} hardware={hardware} onStarted={(n) => onLemonadeAdded?.(n)} />
                ) : (
                  <LemonadePullForm onStarted={(n) => onLemonadeAdded?.(n)} />
                )
              ) : picked ? (
                <ModelDetail key={picked.id} model={picked} hardware={hardware} onAdded={onAdded} onImageAdded={onLemonadeAdded} />
              ) : (
                <p className="m-auto max-w-[260px] text-center text-ui text-dim">Choose a model to see its sizes and how each fits this PC.</p>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

function ModelDetail({
  model,
  hardware,
  onBack,
  onAdded,
  onImageAdded
}: {
  model: HubModel
  hardware: Hardware | null
  onBack?(): void
  onAdded(r: Runner): void
  onImageAdded?(name: string): void
}) {
  const kit = model.image ? diffusionKit(model.id) : null
  const lemonadeUp = useLemonade((s) => isUp(s.status))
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

  const add = async () => {
    if (!group) return
    if (model.image) {
      setAdding(true)
      const name = await attempt(() => api.lemonade.addImageModel({ repo: model.id, file: group.files[0].path }))
      setAdding(false)
      if (name) onImageAdded?.(name)
      return
    }
    setAdding(true)
    const r = await attempt(() => api.runs.addHubModel({ repo: model.id, quant: group.quant, projector, name: model.name, params: model.params }))
    setAdding(false)
    if (r) onAdded(r)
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
          {!lemonadeUp && kit && <p className="text-caption text-warn">Start Lemonade first (Models › Local).</p>}
          <div className="flex items-center justify-end gap-2">
            <Button variant="primary" icon={<DownloadSimple size={13} />} loading={adding} disabled={!kit || !lemonadeUp} onClick={() => void add()}>
              Download and add to Lemonade
            </Button>
          </div>
        </div>
      )}

      {group && !model.image && (
        <div className="grid gap-3 border-t border-line px-4 py-3">
          {hardware && <MemoryPreview need={need} hardware={hardware} />}
          <div className="flex items-center justify-end gap-2">
            <Button variant="primary" icon={<DownloadSimple size={13} />} loading={adding} disabled={group.fit === 'too-big'} title={group.fit === 'too-big' ? 'Too big for this PC: pick a smaller size' : undefined} onClick={() => void add()}>
              Download and add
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

const FIRST_PORT = 8091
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

/** Add a .gguf already on this PC: Cloth runs it where it is, without copying it. */
function DiskPane({ hardware, runners, engines, onBack, onAdded }: { hardware: Hardware | null; runners: Runner[]; engines: EnginesState | null; onBack?(): void; onAdded(r: Runner): void }) {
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
  const add = async () => {
    if (!chosen) return
    setAdding(true)
    const taken = new Set(runners.map((r) => r.port))
    let port = FIRST_PORT
    while (taken.has(port)) port++
    const name = (chosen.path.split(/[\\/]/).pop() ?? 'Model').replace(/\.gguf$/i, '').replace(/[-_]+/g, ' ')
    const serverPath = engines?.installed.find((b) => b.flavour === engines.current?.flavour && b.backend === engines.current.backend)?.path ?? null
    const r = await attempt(() =>
      api.runs.create({ name, modelPath: chosen.path, mmprojPath: mmproj.trim() || null, serverPath, port, gpuLayers: 99, contextSize: 32768, flashAttention: true, useInChats: true })
    )
    setAdding(false)
    if (r) onAdded(r)
  }
  const outside = chosen && !models.some((f) => f.path === chosen.path)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-start gap-2 border-b border-line px-4 py-3">
        {onBack && <Button size="sm" variant="ghost" icon={<ArrowLeft size={13} />} onClick={onBack} aria-label="Back to results" />}
        <div className="min-w-0 flex-1">
          <div className="text-body font-semibold">Add from disk</div>
          <p className="mt-0.5 text-caption text-dim">Use a GGUF file you already have. Cloth reads it in place and doesn't copy it.</p>
        </div>
      </div>
      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto overscroll-contain px-4 py-3">
        <button
          type="button"
          onClick={() => void choose()}
          className="flex h-[120px] flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed border-line-strong bg-bg text-ui text-muted transition-colors hover:border-crimson-line hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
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
          <p className="text-caption text-dim">No .gguf files there yet. Models you download from Hugging Face land there too.</p>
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
        <div className="flex items-center justify-end gap-2">
          <Button variant="primary" loading={adding} disabled={!chosen} onClick={() => void add()}>
            Add model
          </Button>
        </div>
      </div>
    </div>
  )
}
