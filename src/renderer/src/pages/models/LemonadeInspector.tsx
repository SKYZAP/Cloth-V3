import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { ChatCircleDots, DownloadSimple, Trash, Warning } from '@phosphor-icons/react'
import type { LemonadeModel } from '@shared/types'
import { CHAT_MIN_CONTEXT, CHAT_MIN_CONTEXT_HINT, LEMONADE_ROLE_USE, lemonadeRole } from '@shared/lemonade'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { isMobile } from '@/lib/platform'
import { Button, Input, Select, confirmAction } from '@/components/ui'
import { ContextSlider } from '@/components/ContextSlider'
import { ProgressBar, active } from '../run/shared'
import { useLocal } from './local'
import { useLemonade } from './lemonade'
import { useModelsUi } from './ui'
import { Choice, Field, InspectorFrame, MemoryMeter, Pair, Sec, ToggleRow, type InspectorSection } from './inspector'

export const LEMONADE_PROVIDER = 'run-lemonade'

const SECTIONS: InspectorSection[] = [
  { id: 'memory', label: 'Memory' },
  { id: 'load', label: 'Load options' },
  { id: 'model', label: 'Model' },
  { id: 'server', label: 'Lemonade server' }
]

type Backend = '' | 'vulkan' | 'rocm' | 'metal' | 'cpu'

/** The llama.cpp builds Lemonade can load a GGUF with on this PC ('' leaves it to Lemonade). */
function backends(): { value: Backend; label: string }[] {
  const pc = isMobile ? null : window.cloth.platform
  const list: { value: Backend; label: string }[] = [{ value: '', label: 'Default' }]
  if (pc !== 'darwin') list.push({ value: 'vulkan', label: 'Vulkan' }, { value: 'rocm', label: 'ROCm' })
  if (pc === null || pc === 'darwin') list.push({ value: 'metal', label: 'Metal' })
  list.push({ value: 'cpu', label: 'CPU' })
  return list
}

/** stable-diffusion.cpp's samplers, by the names its `--sampling-method` takes. */
const SAMPLERS: { value: string; label: string }[] = [
  { value: 'euler', label: 'Euler' },
  { value: 'euler_a', label: 'Euler ancestral' },
  { value: 'heun', label: 'Heun' },
  { value: 'dpm2', label: 'DPM2' },
  { value: 'dpm++2s_a', label: 'DPM++ 2S ancestral' },
  { value: 'dpm++2m', label: 'DPM++ 2M' },
  { value: 'dpm++2mv2', label: 'DPM++ 2M v2' },
  { value: 'ipndm', label: 'iPNDM' },
  { value: 'ipndm_v', label: 'iPNDM-v' },
  { value: 'lcm', label: 'LCM' },
  { value: 'ddim_trailing', label: 'DDIM trailing' },
  { value: 'tcd', label: 'TCD' }
]

/** An image model's settings as typed: text, so a field can be cleared and checked before it's sent. */
interface ImageDraft {
  steps: string
  cfgScale: string
  sampler: string
  flowShift: string
  width: string
  height: string
  args: string
}

interface LoadDraft {
  ctxSize: number
  backend: Backend
  args: string
  image: ImageDraft
  remember: boolean
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' ? v : '')

function draftFrom(opts: Record<string, unknown>, model: LemonadeModel, fallbackCtx: number): LoadDraft {
  const ctx = typeof opts.ctx_size === 'number' && opts.ctx_size > 0 ? opts.ctx_size : fallbackCtx
  const backend = typeof opts.llamacpp_backend === 'string' ? (opts.llamacpp_backend as Backend) : ''
  const args = typeof opts.llamacpp_args === 'string' ? opts.llamacpp_args : ''
  const image: ImageDraft = {
    steps: num(opts.steps),
    cfgScale: num(opts.cfg_scale),
    sampler: typeof opts.sampling_method === 'string' ? opts.sampling_method : '',
    flowShift: num(opts.flow_shift),
    width: num(opts.width),
    height: num(opts.height),
    args: typeof opts.sdcpp_args === 'string' ? opts.sdcpp_args : ''
  }
  return { ctxSize: Math.min(ctx, model.maxContextWindow ?? ctx), backend, args, image, remember: true }
}

/** Checks an image draft: the load fields Lemonade takes, or the first problem to show. */
function imageInput(d: ImageDraft): { ok: true; value: Record<string, number | string> } | { ok: false; error: string } {
  const value: Record<string, number | string> = {}
  const steps = Number(d.steps)
  if (d.steps.trim()) {
    if (!Number.isInteger(steps) || steps < 1 || steps > 150) return { ok: false, error: 'Steps must be a whole number from 1 to 150.' }
    value.steps = steps
  }
  const cfg = Number(d.cfgScale)
  if (d.cfgScale.trim()) {
    if (!Number.isFinite(cfg) || cfg < 0 || cfg > 30) return { ok: false, error: 'Guidance must be a number from 0 to 30.' }
    value.cfgScale = cfg
  }
  if (d.sampler) value.samplingMethod = d.sampler
  const shift = Number(d.flowShift)
  if (d.flowShift.trim()) {
    if (!Number.isFinite(shift) || shift <= 0 || shift > 20) return { ok: false, error: 'Flow shift must be a number above 0, up to 20.' }
    value.flowShift = shift
  }
  for (const [key, label] of [['width', 'Width'], ['height', 'Height']] as const) {
    if (!d[key].trim()) continue
    const px = Number(d[key])
    if (!Number.isInteger(px) || px < 256 || px > 2048 || px % 16) return { ok: false, error: `${label} must be a multiple of 16 from 256 to 2048.` }
    value[key] = px
  }
  // Always sent: Lemonade fills a missing field from the model's registered defaults, not from what was saved last.
  // An empty string gets those registered arguments back too.
  value.sdcppArgs = d.args.trim()
  return { ok: true, value }
}

const sameImage = (a: ImageDraft, b: ImageDraft) => (Object.keys(a) as (keyof ImageDraft)[]).every((k) => a[k].trim() === b[k].trim())

/** Models › Local's settings panel for a Lemonade model: what Lemonade lets you set when it loads a model. */
export function LemonadeInspector({ model }: { model: LemonadeModel }) {
  const status = useLemonade((s) => s.status)
  const config = useLemonade((s) => s.config)
  const pull = useLemonade((s) => s.pulls[model.id])
  const hardware = useLocal((s) => s.hardware)
  const loadProviders = useApp((s) => s.loadProviders)

  const loaded = status?.loadedModels.find((m) => m.model_name === model.id)
  const isLlamaCpp = !model.recipe || model.recipe === 'llamacpp'
  const isImage = model.recipe === 'sd-cpp'
  const role = lemonadeRole(model)
  // Lemonade loads on-demand models (upscalers) itself for each request; they can't be loaded ahead of time.
  const onDemand = model.labels.some((l) => l.toLowerCase() === 'on-demand')
  const fallbackCtx = config?.ctxSize ?? Math.min(model.contextWindow ?? 32768, 32768)
  // Keyed on the options themselves: status events replace `loaded` without changing them, and must not wipe an edit.
  // A loaded model's own options win; otherwise what Lemonade has saved for it (or registered it with).
  const opts = (loaded?.recipe_options ?? model.recipeOptions ?? {}) as Record<string, unknown>
  const optsKey = JSON.stringify(opts)
  const initial = useMemo(() => draftFrom(opts, model, fallbackCtx), [optsKey, model.id, model.contextWindow, fallbackCtx]) // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState<LoadDraft>(initial)
  useEffect(() => setDraft(initial), [initial])
  const loadDirty = isImage
    ? !sameImage(draft.image, initial.image)
    : draft.ctxSize !== initial.ctxSize || draft.backend !== initial.backend || draft.args.trim() !== initial.args.trim()
  const imageCheck = isImage ? imageInput(draft.image) : null
  const imageError = imageCheck && !imageCheck.ok ? imageCheck.error : null
  const setImage = (patch: Partial<ImageDraft>) => setDraft((d) => ({ ...d, image: { ...d.image, ...patch } }))

  const [port, setPort] = useState(String(config?.port ?? 13305))
  const [maxLoaded, setMaxLoaded] = useState(config?.maxLoadedModels ? String(config.maxLoadedModels) : '')
  const [autoStart, setAutoStart] = useState(!!config?.autoStart)
  useEffect(() => {
    setPort(String(config?.port ?? 13305))
    setMaxLoaded(config?.maxLoadedModels ? String(config.maxLoadedModels) : '')
    setAutoStart(!!config?.autoStart)
  }, [config])
  const serverDirty = port !== String(config?.port ?? 13305) || maxLoaded !== (config?.maxLoadedModels ? String(config.maxLoadedModels) : '') || autoStart !== !!config?.autoStart

  const [busy, setBusy] = useState<string | null>(null)
  const dl = active(pull)
  const pullError = pull?.state === 'error' ? pull.error : undefined
  const gpuGB = hardware?.gpus[0] ? hardware.gpus[0].totalMiB / 1024 : 0
  const sizeGB = model.sizeGB ?? 0

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key)
    await attempt(fn)
    setBusy(null)
  }

  const loadInput = () => ({
    modelName: model.id,
    ...(isLlamaCpp && draft.ctxSize ? { ctxSize: draft.ctxSize } : {}),
    ...(isLlamaCpp && draft.backend ? { llamacppBackend: draft.backend } : {}),
    ...(isLlamaCpp && draft.args.trim() ? { llamacppArgs: draft.args.trim() } : {}),
    ...(imageCheck?.ok ? imageCheck.value : {}),
    ...(draft.remember ? { saveOptions: true } : {})
  })

  const load = () =>
    run('load', async () => {
      if (loaded) await api.lemonade.unload(model.id)
      await api.lemonade.load(loadInput())
      await useLemonade.getState().refresh()
      useApp.getState().toast(loaded ? `Reloaded ${model.id}` : `Loaded ${model.id}`, 'ok')
    })

  const unload = () => run('unload', () => api.lemonade.unload(model.id).then(() => useLemonade.getState().refresh()))

  const remove = async () => {
    if (!(await confirmAction(`Its ${sizeGB ? `${sizeGB.toFixed(1)} GB of ` : ''}files are deleted from disk. You can download it again from the catalog.`, { title: `Delete ${model.id}?`, confirmLabel: 'Delete', danger: true }))) return
    await run('delete', async () => {
      await api.lemonade.deleteModel(model.id)
      await useLemonade.getState().refresh()
      useModelsUi.getState().select(null)
      useApp.getState().toast(`Deleted ${model.id}`, 'ok')
    })
  }

  const saveServer = async () => {
    const p = Number(port)
    const m = maxLoaded.trim() ? Number(maxLoaded) : undefined
    if (!Number.isInteger(p) || p < 1 || p > 65535) return void useApp.getState().toast('Port must be a whole number from 1 to 65535.', 'error')
    if (m !== undefined && (!Number.isInteger(m) || m < 1)) return void useApp.getState().toast('Models loaded at once must be 1 or more.', 'error')
    await run('server', async () => {
      await api.lemonade.configure({ port: p, autoStart, ...(m !== undefined ? { maxLoadedModels: m } : {}) })
      await useLemonade.getState().refresh()
      useApp.getState().toast(status?.managed ? 'Saved. Lemonade uses them next time it starts.' : 'Saved Lemonade settings', 'ok')
    })
  }

  const openChat = async () => {
    const s = await attempt(() => api.chat.create({ model: { providerId: LEMONADE_PROVIDER, modelId: model.id } }))
    if (!s) return
    await loadProviders().catch(() => undefined)
    // openChatById, not just localStorage: the Chat page stays mounted and only reads storage when it first loads.
    useApp.getState().openChatById(s.id)
  }

  const pill = 'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-caption font-medium'
  const head = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="truncate font-mono text-[16px] font-semibold tracking-tight text-fg" translate="no">
            {model.id}
          </h2>
          {loaded ? (
            <span className={clsx(pill, 'border-ok/30 bg-ok/10 text-ok')}>
              <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-ok" />
              Loaded
            </span>
          ) : dl ? (
            <span className={clsx(pill, 'border-crimson-line bg-crimson-soft text-crimson-text')}>Downloading {dl.total ? `${Math.floor((dl.received / dl.total) * 100)}%` : '…'}</span>
          ) : model.downloaded ? (
            <span className={clsx(pill, 'border-line bg-elev text-muted')}>On this PC</span>
          ) : (
            <span className={clsx(pill, 'border-line bg-elev text-muted')}>In the catalog</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {loaded ? (
            <>
              {role === 'chat' && (
                <Button size="sm" variant="primary" icon={<ChatCircleDots size={13} />} onClick={() => void openChat()}>
                  Open chat
                </Button>
              )}
              <Button size="sm" loading={busy === 'unload'} onClick={() => void unload()}>
                Unload
              </Button>
            </>
          ) : model.downloaded && !onDemand ? (
            <Button size="sm" variant="primary" loading={busy === 'load'} onClick={() => void load()}>
              Load
            </Button>
          ) : model.downloaded ? null : dl ? (
            <Button size="sm" variant="outline" onClick={() => void attempt(() => api.lemonade.cancelPull(model.id))}>
              Cancel download
            </Button>
          ) : (
            <Button size="sm" variant="primary" icon={<DownloadSimple size={13} />} loading={busy === 'pull'} onClick={() => void run('pull', () => api.lemonade.pull({ modelName: model.id }))}>
              Download
            </Button>
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-caption text-dim">
        <span>Lemonade</span>
        {model.recipe && (
          <span>
            Recipe{' '}
            <span className="font-mono text-muted" translate="no">
              {model.recipe}
            </span>
          </span>
        )}
        {loaded?.device && <span>on {loaded.device}</span>}
        {status?.url && (
          <span className="selectable font-mono text-muted" translate="no">
            {status.url}
          </span>
        )}
      </div>
      {(role !== 'chat' || onDemand) && (
        <p className="text-caption text-muted">
          {onDemand && 'Lemonade loads it by itself each time an app uses it. '}
          {role !== 'chat' && LEMONADE_ROLE_USE[role]}
        </p>
      )}
    </>
  )

  const footer = model.downloaded && !onDemand ? (
    <>
      <span className={clsx('text-caption', loadDirty ? 'text-warn' : 'text-dim')} aria-live="polite">
        {loadDirty ? (loaded ? 'Load options changed: reload to use them' : 'Used the next time it loads') : loaded ? 'Loaded with these options' : 'Not loaded'}
      </span>
      <div className="flex items-center gap-1.5">
        {loadDirty && (
          <Button size="sm" variant="ghost" onClick={() => setDraft(initial)}>
            Discard
          </Button>
        )}
        <Button size="sm" variant="primary" loading={busy === 'load'} disabled={!!imageError || (loaded ? !loadDirty : false)} onClick={() => void load()}>
          {loaded ? 'Reload with these options' : 'Load with these options'}
        </Button>
      </div>
    </>
  ) : undefined

  return (
    <InspectorFrame label={`${model.id} settings`} head={head} sections={SECTIONS} footer={footer}>
      {pullError && (
        <div role="alert" className="mx-4 mt-3.5 flex items-start gap-2 rounded-[10px] border border-danger-line bg-danger-soft px-3.5 py-2.5 text-caption text-danger-hi">
          <Warning size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="selectable break-words">The download stopped: {pullError} Try Download again.</span>
        </div>
      )}
      {dl && (
        <div className="mx-4 mt-3.5">
          <ProgressBar p={dl} label={model.checkpoint ?? model.id} onCancel={() => void attempt(() => api.lemonade.cancelPull(model.id))} />
        </div>
      )}

      <Sec id="memory" title="Memory" aside={sizeGB ? 'size on disk' : undefined}>
        {sizeGB ? (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-section font-semibold tabular-nums text-fg">
                {sizeGB.toFixed(1)}
                <span className="text-ui font-normal text-dim">{gpuGB && isLlamaCpp ? ` of ${gpuGB.toFixed(0)} GB GPU` : ' GB'}</span>
              </span>
              {gpuGB > 0 && isLlamaCpp && (
                <span className={clsx('text-caption font-medium', sizeGB <= gpuGB * 0.9 ? 'text-ok' : 'text-warn')}>
                  {sizeGB <= gpuGB * 0.9 ? 'Fits on the GPU, plus its context cache' : 'Bigger than the GPU: part of it runs from RAM'}
                </span>
              )}
            </div>
            <MemoryMeter label="Model size" cap={isLlamaCpp ? gpuGB : sizeGB} parts={[{ name: 'Model', gb: sizeGB, color: 'bg-series-2' }]} />
          </>
        ) : (
          <p className="text-caption text-dim">Lemonade doesn’t list a size for this model.</p>
        )}
      </Sec>

      <Sec id="load" title="Load options" aside={loaded ? 'reload to apply' : 'used when it loads'}>
        {isLlamaCpp ? (
          <>
            <ContextSlider
              id={`lem-ctx-${model.id}`}
              label="Context window"
              value={draft.ctxSize}
              saved={initial.ctxSize}
              max={model.maxContextWindow ?? null}
              onDraft={(ctxSize) => setDraft((d) => ({ ...d, ctxSize }))}
              onCommit={(ctxSize) => setDraft((d) => ({ ...d, ctxSize }))}
            >
              {role === 'chat' && draft.ctxSize < CHAT_MIN_CONTEXT && <p className="text-caption text-warn">{CHAT_MIN_CONTEXT_HINT}</p>}
            </ContextSlider>
            <Field label="llama.cpp build" hint="Lemonade ships its own llama.cpp builds. On Radeon, ROCm is often faster than Vulkan.">
              <Choice label="llama.cpp build" value={draft.backend} onChange={(backend) => setDraft((d) => ({ ...d, backend }))} options={backends()} />
            </Field>
            <Field label="Extra llama.cpp arguments" htmlFor={`lem-args-${model.id}`}>
              <Input id={`lem-args-${model.id}`} spellCheck={false} autoComplete="off" className="font-mono" value={draft.args} placeholder="--flash-attn on…" onChange={(e) => setDraft((d) => ({ ...d, args: e.target.value }))} />
            </Field>
          </>
        ) : isImage ? (
          <ImageOptions id={model.id} draft={draft.image} saved={initial.image} error={imageError} onChange={setImage} />
        ) : (
          <p className="text-caption text-dim">
            The <span className="font-mono" translate="no">{model.recipe}</span> recipe has no load options in Cloth. Lemonade picks the device (often the NPU or CPU).
          </p>
        )}
        {(isLlamaCpp || isImage) && <ToggleRow title="Remember these options" hint="Lemonade uses them every time this model loads." checked={draft.remember} onChange={(remember) => setDraft((d) => ({ ...d, remember }))} />}
      </Sec>

      <Sec id="model" title="Model">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-ui">
          {model.checkpoint && (
            <>
              <dt className="text-muted">Checkpoint</dt>
              <dd className="selectable truncate text-right font-mono text-caption text-fg" translate="no" title={model.checkpoint}>
                {model.checkpoint}
              </dd>
            </>
          )}
          {model.mmproj && (
            <>
              <dt className="text-muted">Vision projector</dt>
              <dd className="truncate text-right font-mono text-caption text-fg" translate="no">
                {model.mmproj}
              </dd>
            </>
          )}
          {model.maxContextWindow ? (
            <>
              <dt className="text-muted">Most context it takes</dt>
              <dd className="text-right font-mono tabular-nums text-fg">{Math.round(model.maxContextWindow / 1024)}K</dd>
            </>
          ) : null}
          {model.contextWindow ? (
            <>
              <dt className="text-muted">Saved context</dt>
              <dd className="text-right font-mono tabular-nums text-fg">{Math.round(model.contextWindow / 1024)}K</dd>
            </>
          ) : null}
          {model.labels.length > 0 && (
            <>
              <dt className="text-muted">Labels</dt>
              <dd className="flex flex-wrap justify-end gap-1">
                {model.labels.map((l) => (
                  <span key={l} className="rounded-[5px] border border-line bg-card px-1.5 py-px text-micro text-muted">
                    {l}
                  </span>
                ))}
              </dd>
            </>
          )}
        </dl>
        {model.downloaded && (
          <Button size="sm" variant="ghost" icon={<Trash size={13} />} loading={busy === 'delete'} disabled={!!loaded} title={loaded ? 'Unload it first' : undefined} className="justify-self-start !text-danger-hi hover:!bg-danger-soft" onClick={() => void remove()}>
            Delete from disk…
          </Button>
        )}
      </Sec>

      <Sec id="server" title="Lemonade server" aside="shared by all Lemonade models">
        <Pair>
          <Field label="Port" htmlFor="lem-port">
            <Input id="lem-port" type="number" inputMode="numeric" autoComplete="off" className="font-mono tabular-nums" value={port} onChange={(e) => setPort(e.target.value)} />
          </Field>
          <Field label="Models loaded at once" htmlFor="lem-max">
            <Input id="lem-max" type="number" inputMode="numeric" min={1} autoComplete="off" className="font-mono tabular-nums" value={maxLoaded} placeholder="Lemonade’s default…" onChange={(e) => setMaxLoaded(e.target.value)} />
          </Field>
        </Pair>
        <ToggleRow title="Start with Cloth" checked={autoStart} onChange={setAutoStart} />
        {serverDirty && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-caption text-dim">{status?.managed ? 'Port and models-at-once apply the next time Lemonade starts.' : 'Saved for when Cloth starts Lemonade itself.'}</span>
            <Button size="sm" loading={busy === 'server'} onClick={() => void saveServer()}>
              Save server settings
            </Button>
          </div>
        )}
      </Sec>
    </InspectorFrame>
  )
}

/** An image model's load options: how it denoises, and the size it makes when a request doesn't say. */
function ImageOptions({ id, draft, saved, error, onChange }: { id: string; draft: ImageDraft; saved: ImageDraft; error: string | null; onChange(patch: Partial<ImageDraft>): void }) {
  const field = (key: keyof ImageDraft, label: string, hint: string, inputMode: 'numeric' | 'decimal', placeholder: string) => (
    <Field label={label} htmlFor={`lem-${key}-${id}`} hint={hint}>
      <Input
        id={`lem-${key}-${id}`}
        inputMode={inputMode}
        autoComplete="off"
        className="tabular-nums"
        value={draft[key]}
        placeholder={placeholder}
        aria-invalid={!!error && draft[key].trim() !== saved[key].trim() ? true : undefined}
        onChange={(e) => onChange({ [key]: e.target.value })}
      />
    </Field>
  )
  const samplers = draft.sampler && !SAMPLERS.some((s) => s.value === draft.sampler) ? [...SAMPLERS, { value: draft.sampler, label: draft.sampler }] : SAMPLERS
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        {field('steps', 'Steps', 'Fewer is faster; turbo models need about 8.', 'numeric', 'Model default')}
        {field('cfgScale', 'Guidance (CFG)', 'How closely it follows the prompt. Turbo models use 1.', 'decimal', 'Model default')}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Sampler" htmlFor={`lem-sampler-${id}`}>
          <Select id={`lem-sampler-${id}`} value={draft.sampler} onChange={(e) => onChange({ sampler: e.target.value })}>
            <option value="">Model default</option>
            {samplers.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
        {field('flowShift', 'Flow shift', 'For flow models such as Qwen Image. Blank uses the model’s.', 'decimal', 'Model default')}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {field('width', 'Width', 'Pixels, when a request asks for no size.', 'numeric', '1024')}
        {field('height', 'Height', 'Larger takes longer and more memory.', 'numeric', '1024')}
      </div>
      <Field label="Extra stable-diffusion.cpp arguments" htmlFor={`lem-sdargs-${id}`} hint="For example --vae-tiling to save memory on large images. Left empty, Lemonade uses the ones the model came with.">
        <Input id={`lem-sdargs-${id}`} spellCheck={false} autoComplete="off" className="font-mono" value={draft.args} placeholder="--diffusion-fa…" onChange={(e) => onChange({ args: e.target.value })} />
      </Field>
      {error && (
        <p role="alert" className="text-caption text-warn">
          {error}
        </p>
      )}
    </>
  )
}
