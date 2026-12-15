import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { CaretDown, CaretRight, ChatCircleDots, DownloadSimple, Play, Stop, Trash, Warning } from '@phosphor-icons/react'
import type { LemonadeModel, ModelDownloadInfo, ModelMeta, Runner, RunnerBuiltin, RunnerPatch, RunnerReasoning, RunnerSampling, RunnerStatus } from '@shared/types'
import { REASONING_LEVELS, RUNNER_LEVELS } from '@shared/types'
import {
  buildLemonadeLlamaArgs,
  CHAT_MIN_CONTEXT,
  CHAT_MIN_CONTEXT_HINT,
  LEMONADE_ROLE_USE,
  lemonadeListId,
  lemonadeRole,
  parseLemonadeLlamaArgs
} from '@shared/lemonade'
import { diffusionKit, IMAGE_MODEL_HINT, isImageArch } from '@shared/diffusion'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { isMobile } from '@/lib/platform'
import { Button, Input, Select, Spinner, confirmAction } from '@/components/ui'
import { ContextSlider } from '@/components/ContextSlider'
import { Devices, GB, PathRow, ProgressBar, active, fileSize, live, message, type Progress } from '../run/shared'
import { useLocal } from './local'
import { useLemonade } from './lemonade'
import { useModelsUi } from './ui'
import { Choice, Field, InspectorFrame, MemoryMeter, Pair, Sec, ToggleRow, type InspectorSection } from './inspector'

export const LEMONADE_PROVIDER = 'run-lemonade'

type LemBackend = '' | 'vulkan' | 'rocm' | 'metal' | 'cpu'

function lemonadeBackends(): { value: LemBackend; label: string }[] {
  const pc = isMobile ? null : window.cloth.platform
  const list: { value: LemBackend; label: string }[] = [{ value: '', label: 'Default' }]
  if (pc !== 'darwin') list.push({ value: 'vulkan', label: 'Vulkan' }, { value: 'rocm', label: 'ROCm' })
  if (pc === null || pc === 'darwin') list.push({ value: 'metal', label: 'Metal' })
  list.push({ value: 'cpu', label: 'CPU' })
  return list
}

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

interface BuiltinDisplayMeta {
  presetFile: string
  weightsGB: number
  visionGB: number
  kvPer32K_f16: number
  engramOffloadGB: number
  supportsMtp: boolean
  estSpeed: string
}

const BUILTIN_META: Record<RunnerBuiltin, BuiltinDisplayMeta> = {
  'bonsai-2.5-27b': { presetFile: 'bonsai-2.5-27b.ini', weightsGB: 6.23, visionGB: 0.63, kvPer32K_f16: 2.2, engramOffloadGB: 0, supportsMtp: true, estSpeed: '~55–95 tok/s with MTP' },
  'bonsai-2-27b': { presetFile: 'bonsai-2-27b.ini', weightsGB: 5.95, visionGB: 0.63, kvPer32K_f16: 2.2, engramOffloadGB: 0, supportsMtp: false, estSpeed: '~55–62 tok/s' },
  'qwen4-35b-a3b': { presetFile: 'qwen4-35b-a3b.ini', weightsGB: 24.72, visionGB: 0.9, kvPer32K_f16: 1.4, engramOffloadGB: 11.52, supportsMtp: true, estSpeed: 'MoE 3B active + lazy engram' }
}

const MTP_FLAGS = '--spec-type draft-mtp --spec-draft-n-min 0 --spec-draft-n-max 2 --spec-draft-p-min 0.5 --spec-draft-sampling probabilistic'
const ENGRAM_FLAGS = '--load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU'

function toggleExtraFlags(extra: string, enabled: boolean, removePatterns: RegExp[], addText: string): string {
  let next = extra
  for (const re of removePatterns) next = next.replace(re, ' ')
  next = next.replace(/\s+/g, ' ').trim()
  if (enabled) next = next ? `${next} ${addText}` : addText
  return next.trim()
}

const numStr = (v: number | undefined | null): string => (v === undefined || v === null ? '' : String(v))

function parseOptionalNum(s: string): number | undefined {
  const clean = s.trim()
  if (!clean) return undefined
  const n = Number(clean)
  return Number.isFinite(n) ? n : Number.NaN
}

const numFromUnknown = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' ? v : '')

export type LocalInspectorTarget =
  | { kind: 'lemonade'; model: LemonadeModel }
  | { kind: 'prism'; runner: Runner; status: RunnerStatus; download: Progress | null }

/**
 * Single unified inspector for Models › Local: handles both Lemonade models (LLM, vision, embedding, image, NPU)
 * and managed PrismML ternary models (Bonsai 2 & Bonsai 2.5) with one consistent vocabulary (`Load` / `Unload`),
 * unified KV-aware memory breakdown, and shared context/KV/FlashAttention/sampling controls.
 */
export function LocalModelInspector({ target }: { target: LocalInspectorTarget }) {
  return target.kind === 'lemonade' ? (
    <LemonadeModelPanel model={target.model} />
  ) : (
    <PrismModelPanel runner={target.runner} status={target.status} download={target.download} />
  )
}

// ─── Lemonade Model Panel (Unified Layout) ───────────────────────────────────

interface ImageDraft {
  steps: string
  cfgScale: string
  sampler: string
  flowShift: string
  width: string
  height: string
  args: string
}

interface LemDraft {
  ctxSize: number
  backend: LemBackend
  kvQuant: 'f16' | 'q8_0' | 'q4_0'
  flashAttention: boolean
  cacheReuse: string
  temp: string
  minP: string
  topP: string
  topK: string
  reasoningPreserve: boolean
  extraArgs: string
  image: ImageDraft
  remember: boolean
}

function lemDraftFrom(opts: Record<string, unknown>, model: LemonadeModel, fallbackCtx: number): LemDraft {
  const ctx = typeof opts.ctx_size === 'number' && opts.ctx_size > 0 ? opts.ctx_size : fallbackCtx
  const backend = typeof opts.llamacpp_backend === 'string' ? (opts.llamacpp_backend as LemBackend) : ''
  const parsed = parseLemonadeLlamaArgs(typeof opts.llamacpp_args === 'string' ? opts.llamacpp_args : '')
  return {
    ctxSize: Math.min(ctx, model.maxContextWindow ?? ctx),
    backend,
    kvQuant: parsed.kvQuant,
    flashAttention: parsed.flashAttention,
    cacheReuse: numStr(parsed.cacheReuse),
    temp: numStr(parsed.temp),
    minP: numStr(parsed.minP),
    topP: numStr(parsed.topP),
    topK: numStr(parsed.topK),
    reasoningPreserve: parsed.reasoningPreserve,
    extraArgs: parsed.extra,
    image: {
      steps: numFromUnknown(opts.steps),
      cfgScale: numFromUnknown(opts.cfg_scale),
      sampler: typeof opts.sampling_method === 'string' ? opts.sampling_method : '',
      flowShift: numFromUnknown(opts.flow_shift),
      width: numFromUnknown(opts.width),
      height: numFromUnknown(opts.height),
      args: typeof opts.sdcpp_args === 'string' ? opts.sdcpp_args : ''
    },
    remember: true
  }
}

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
  for (const [key, label] of [
    ['width', 'Width'],
    ['height', 'Height']
  ] as const) {
    if (!d[key].trim()) continue
    const px = Number(d[key])
    if (!Number.isInteger(px) || px < 256 || px > 2048 || px % 16) return { ok: false, error: `${label} must be a multiple of 16 from 256 to 2048.` }
    value[key] = px
  }
  value.sdcppArgs = d.args.trim()
  return { ok: true, value }
}

const sameImage = (a: ImageDraft, b: ImageDraft) => (Object.keys(a) as (keyof ImageDraft)[]).every((k) => a[k].trim() === b[k].trim())

function buildArgsFromDraft(d: LemDraft): { ok: true; value: string } | { ok: false; error: string } {
  const nums = {
    cacheReuse: parseOptionalNum(d.cacheReuse),
    temp: parseOptionalNum(d.temp),
    minP: parseOptionalNum(d.minP),
    topP: parseOptionalNum(d.topP),
    topK: parseOptionalNum(d.topK)
  }
  const bad = Object.entries(nums).find(([, v]) => v !== undefined && !Number.isFinite(v))
  if (bad) return { ok: false, error: `${bad[0]} must be a valid number.` }
  return {
    ok: true,
    value: buildLemonadeLlamaArgs({
      flashAttention: d.flashAttention,
      kvQuant: d.kvQuant,
      cacheReuse: nums.cacheReuse,
      temp: nums.temp,
      minP: nums.minP,
      topP: nums.topP,
      topK: nums.topK,
      reasoningPreserve: d.reasoningPreserve,
      extra: d.extraArgs
    })
  }
}

function LemonadeModelPanel({ model }: { model: LemonadeModel }) {
  const status = useLemonade((s) => s.status)
  const config = useLemonade((s) => s.config)
  const pull = useLemonade((s) => s.pulls[model.id])
  const hardware = useLocal((s) => s.hardware)
  const loadProviders = useApp((s) => s.loadProviders)

  const loaded = status?.loadedModels.find((m) => m.model_name === model.id)
  const isLlamaCpp = !model.recipe || model.recipe === 'llamacpp'
  const isImage = model.recipe === 'sd-cpp'
  const role = lemonadeRole(model)
  const onDemand = model.labels.some((l) => l.toLowerCase() === 'on-demand')
  const fallbackCtx = config?.ctxSize ?? Math.min(model.contextWindow ?? 32768, 32768)

  const opts = (loaded?.recipe_options ?? model.recipeOptions ?? {}) as Record<string, unknown>
  const optsKey = JSON.stringify(opts)
  const initial = useMemo(() => lemDraftFrom(opts, model, fallbackCtx), [optsKey, model.id, model.contextWindow, fallbackCtx]) // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState<LemDraft>(initial)
  const [showAdvanced, setShowAdvanced] = useState(false)
  useEffect(() => setDraft(initial), [initial])

  const setImage = (patch: Partial<ImageDraft>) => setDraft((d) => ({ ...d, image: { ...d.image, ...patch } }))
  const argsCheck = isLlamaCpp ? buildArgsFromDraft(draft) : null
  const initArgs = isLlamaCpp ? buildArgsFromDraft(initial) : null
  const imageCheck = isImage ? imageInput(draft.image) : null
  const formError = (argsCheck && !argsCheck.ok ? argsCheck.error : null) ?? (imageCheck && !imageCheck.ok ? imageCheck.error : null)

  const dirty = isImage
    ? !sameImage(draft.image, initial.image)
    : isLlamaCpp
      ? draft.ctxSize !== initial.ctxSize || draft.backend !== initial.backend || (argsCheck?.ok && initArgs?.ok ? argsCheck.value !== initArgs.value : true)
      : false

  const [busy, setBusy] = useState<string | null>(null)
  const dl = active(pull)
  const pullError = pull?.state === 'error' ? pull.error : undefined
  const gpuGB = hardware?.gpus[0] ? hardware.gpus[0].totalMiB / 1024 : 0
  const gpuName = hardware?.gpus[0]?.name ?? 'GPU'

  // Estimate KV cache alongside weights for Lemonade GGUFs so memory breakdown matches PrismML models.
  const mem = useMemo(() => {
    const weightsGB = model.sizeGB ?? 0
    if (!isLlamaCpp || !weightsGB) return { weightsGB, kvGB: 0, bufGB: 0, totalGB: weightsGB, fits: gpuGB ? weightsGB <= gpuGB * 0.92 : true, spillGB: Math.max(0, weightsGB - gpuGB) }
    const kvScale = draft.kvQuant === 'q4_0' ? 0.28 : draft.kvQuant === 'q8_0' ? 0.52 : 1.0
    const kvBase32K = Math.min(Math.max(weightsGB * 0.22, 0.5), 4.0)
    const kvGB = kvBase32K * (draft.ctxSize / 32768) * kvScale
    const bufGB = 0.45
    const totalGB = weightsGB + kvGB + bufGB
    const fits = gpuGB > 0 ? totalGB <= gpuGB * 0.95 : true
    const spillGB = gpuGB > 0 ? Math.max(0, totalGB - gpuGB) : 0
    return { weightsGB, kvGB, bufGB, totalGB, fits, spillGB }
  }, [model.sizeGB, isLlamaCpp, draft.kvQuant, draft.ctxSize, gpuGB])

  const sections: InspectorSection[] = useMemo(() => {
    const out: InspectorSection[] = [{ id: 'memory', label: 'Memory' }]
    if (isLlamaCpp) {
      out.push({ id: 'context', label: 'Context & Speed' })
      if (role === 'chat') out.push({ id: 'sampling', label: 'Sampling' })
    } else if (isImage) {
      out.push({ id: 'image', label: 'Image options' })
    } else {
      out.push({ id: 'load', label: 'Load options' })
    }
    out.push({ id: 'model', label: 'Model' })
    return out
  }, [isLlamaCpp, isImage, role])

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key)
    await attempt(fn)
    setBusy(null)
  }

  const load = () =>
    run('load', async () => {
      if (loaded) await api.lemonade.unload(model.id)
      await api.lemonade.load({
        modelName: model.id,
        ...(isLlamaCpp && draft.ctxSize ? { ctxSize: draft.ctxSize } : {}),
        ...(isLlamaCpp && draft.backend ? { llamacppBackend: draft.backend } : {}),
        ...(isLlamaCpp && argsCheck?.ok ? { llamacppArgs: argsCheck.value } : {}),
        ...(imageCheck?.ok ? imageCheck.value : {}),
        ...(draft.remember ? { saveOptions: true } : {})
      })
      await useLemonade.getState().refresh()
      useApp.getState().toast(loaded ? `Reloaded ${model.id}` : `Loaded ${model.id}`, 'ok')
    })

  const unload = () => run('unload', () => api.lemonade.unload(model.id).then(() => useLemonade.getState().refresh()))

  const remove = async () => {
    if (
      !(await confirmAction(`Its ${mem.weightsGB ? `${mem.weightsGB.toFixed(1)} GB of ` : ''}files are deleted from disk. You can download it again from Add local model.`, {
        title: `Delete ${model.id}?`,
        confirmLabel: 'Delete',
        danger: true
      }))
    )
      return
    await run('delete', async () => {
      await api.lemonade.deleteModel(model.id)
      await useLemonade.getState().refresh()
      useModelsUi.getState().select(null)
      useApp.getState().toast(`Deleted ${model.id}`, 'ok')
    })
  }

  const openChat = async () => {
    const s = await attempt(() => api.chat.create({ model: { providerId: LEMONADE_PROVIDER, modelId: model.id } }))
    if (!s) return
    await loadProviders().catch(() => undefined)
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
            <span className={clsx(pill, 'border-line bg-elev text-muted')}>On disk</span>
          ) : (
            <span className={clsx(pill, 'border-line bg-elev text-muted')}>Catalog</span>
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
              <Button size="sm" icon={<Stop size={13} />} loading={busy === 'unload'} onClick={() => void unload()}>
                Unload
              </Button>
            </>
          ) : model.downloaded && !onDemand ? (
            <Button size="sm" variant="primary" icon={<Play size={13} />} loading={busy === 'load'} onClick={() => void load()}>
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
        {model.recipe && (
          <span className="font-mono text-muted" translate="no">
            {model.recipe}
          </span>
        )}
        {loaded?.device && <span>on {loaded.device}</span>}
        {model.checkpoint && (
          <span className="truncate font-mono" translate="no" title={model.checkpoint}>
            {model.checkpoint}
          </span>
        )}
      </div>
      {(role !== 'chat' || onDemand) && (
        <p className="text-caption text-muted">
          {onDemand && 'Lemonade loads this model on demand for each request. '}
          {role !== 'chat' && LEMONADE_ROLE_USE[role]}
        </p>
      )}
    </>
  )

  const footer =
    model.downloaded && !onDemand ? (
      <>
        <span className={clsx('text-caption', dirty ? 'text-warn' : 'text-dim')} aria-live="polite">
          {dirty ? (loaded ? 'Options changed: reload to apply' : 'Applied on next load') : loaded ? 'Loaded with these options' : 'Ready to load'}
        </span>
        <div className="flex items-center gap-1.5">
          {dirty && (
            <Button size="sm" variant="ghost" onClick={() => setDraft(initial)}>
              Discard
            </Button>
          )}
          <Button size="sm" variant="primary" loading={busy === 'load'} disabled={!!formError || (loaded ? !dirty : false)} onClick={() => void load()}>
            {loaded ? 'Reload with changes' : 'Load with these options'}
          </Button>
        </div>
      </>
    ) : undefined

  return (
    <InspectorFrame label={`${model.id} settings`} head={head} sections={sections} footer={footer}>
      {pullError && (
        <div role="alert" className="mx-4 mt-3.5 flex items-start gap-2 rounded-[10px] border border-danger-line bg-danger-soft px-3.5 py-2.5 text-caption text-danger-hi">
          <Warning size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="selectable break-words">Download stopped: {pullError}</span>
        </div>
      )}
      {dl && (
        <div className="mx-4 mt-3.5">
          <ProgressBar p={dl} label={model.checkpoint ?? model.id} onCancel={() => void attempt(() => api.lemonade.cancelPull(model.id))} />
        </div>
      )}

      <Sec id="memory" title="Memory" aside={isLlamaCpp && mem.weightsGB ? 'estimate for these settings' : mem.weightsGB ? 'size on disk' : undefined}>
        {mem.weightsGB ? (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-section font-semibold tabular-nums text-fg">
                {mem.totalGB.toFixed(1)}
                <span className="text-ui font-normal text-dim">{gpuGB && isLlamaCpp ? ` of ${gpuGB.toFixed(0)} GB GPU` : ' GB'}</span>
              </span>
              {gpuGB > 0 && isLlamaCpp && (
                <span className={clsx('text-caption font-medium tabular-nums', mem.fits ? 'text-ok' : 'text-warn')}>
                  {mem.fits ? `Fits on ${gpuName} · ${Math.max(0, gpuGB - mem.totalGB).toFixed(1)} GB free` : `Spills ~${mem.spillGB.toFixed(1)} GB into RAM`}
                </span>
              )}
            </div>
            <MemoryMeter
              label="Estimated memory"
              cap={isLlamaCpp ? gpuGB : mem.weightsGB}
              parts={
                isLlamaCpp
                  ? [
                      { name: 'Weights', gb: mem.weightsGB, color: 'bg-crimson' },
                      { name: `KV (${draft.kvQuant.toUpperCase()})`, gb: mem.kvGB, color: 'bg-info' },
                      { name: 'Buffers', gb: mem.bufGB, color: 'bg-dim' }
                    ]
                  : [{ name: 'Model', gb: mem.weightsGB, color: 'bg-series-2' }]
              }
            />
          </>
        ) : (
          <p className="text-caption text-dim">Size isn’t reported for this model.</p>
        )}
      </Sec>

      {isLlamaCpp && (
        <Sec id="context" title="Context & Speed" aside="saved in Lemonade">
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
          <Pair>
            <Field label="KV cache" hint="Q8_0 halves cache memory with almost no quality loss.">
              <Choice
                label="KV cache"
                mono
                value={draft.kvQuant}
                onChange={(kvQuant) => setDraft((d) => ({ ...d, kvQuant }))}
                options={(['f16', 'q8_0', 'q4_0'] as const).map((q) => ({ value: q, label: q.toUpperCase() }))}
              />
            </Field>
            <Field label="GPU backend" hint="On Radeon, ROCm is often faster than Vulkan.">
              <Choice label="GPU backend" value={draft.backend} onChange={(backend) => setDraft((d) => ({ ...d, backend }))} options={lemonadeBackends()} />
            </Field>
          </Pair>
          <ToggleRow title="FlashAttention" flag="-fa on" hint="Needed for a quantized KV cache; faster long context." checked={draft.flashAttention} onChange={(flashAttention) => setDraft((d) => ({ ...d, flashAttention }))} />
          <Field label="Prompt cache reuse" flag="--cache-reuse" htmlFor={`lem-reuse-${model.id}`} hint="Reuses shared prompt prefixes between turns for a faster first token.">
            <Input
              id={`lem-reuse-${model.id}`}
              type="number"
              inputMode="numeric"
              min={0}
              step={64}
              autoComplete="off"
              className="font-mono tabular-nums"
              value={draft.cacheReuse}
              placeholder="256…"
              onChange={(e) => setDraft((d) => ({ ...d, cacheReuse: e.target.value }))}
            />
          </Field>
        </Sec>
      )}

      {isLlamaCpp && role === 'chat' && (
        <Sec id="sampling" title="Sampling & Reasoning" aside="blank uses model defaults">
          <Pair>
            <Field label="Temperature" htmlFor={`lem-temp-${model.id}`}>
              <Input id={`lem-temp-${model.id}`} type="number" step="0.05" inputMode="decimal" autoComplete="off" className="font-mono tabular-nums" value={draft.temp} placeholder="Default…" onChange={(e) => setDraft((d) => ({ ...d, temp: e.target.value }))} />
            </Field>
            <Field label="Min-P" htmlFor={`lem-minp-${model.id}`}>
              <Input id={`lem-minp-${model.id}`} type="number" step="0.01" inputMode="decimal" autoComplete="off" className="font-mono tabular-nums" value={draft.minP} placeholder="Default…" onChange={(e) => setDraft((d) => ({ ...d, minP: e.target.value }))} />
            </Field>
            <Field label="Top-P" htmlFor={`lem-topp-${model.id}`}>
              <Input id={`lem-topp-${model.id}`} type="number" step="0.01" inputMode="decimal" autoComplete="off" className="font-mono tabular-nums" value={draft.topP} placeholder="Default…" onChange={(e) => setDraft((d) => ({ ...d, topP: e.target.value }))} />
            </Field>
            <Field label="Top-K" htmlFor={`lem-topk-${model.id}`}>
              <Input id={`lem-topk-${model.id}`} type="number" step="1" inputMode="numeric" autoComplete="off" className="font-mono tabular-nums" value={draft.topK} placeholder="Default…" onChange={(e) => setDraft((d) => ({ ...d, topK: e.target.value }))} />
            </Field>
          </Pair>
          <ToggleRow
            title="Keep reasoning between turns"
            flag="--reasoning-preserve"
            hint="Helps multi-step coding and tool calls."
            checked={draft.reasoningPreserve}
            onChange={(reasoningPreserve) => setDraft((d) => ({ ...d, reasoningPreserve }))}
          />
          {formError && (
            <p role="alert" className="text-caption text-warn">
              {formError}
            </p>
          )}
        </Sec>
      )}

      {isImage && (
        <Sec id="image" title="Image options" aside={loaded ? 'reload to apply' : 'used when it loads'}>
          <ImageOptions id={model.id} draft={draft.image} saved={initial.image} error={formError} onChange={setImage} />
        </Sec>
      )}

      {!isLlamaCpp && !isImage && (
        <Sec id="load" title="Load options">
          <p className="text-caption text-dim">
            The <span className="font-mono" translate="no">{model.recipe}</span> recipe picks its own hardware automatically (often NPU or CPU).
          </p>
        </Sec>
      )}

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
              <dt className="text-muted">Trained context</dt>
              <dd className="text-right font-mono tabular-nums text-fg">{Math.round(model.maxContextWindow / 1024)}K</dd>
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

        {(isLlamaCpp || isImage) && (
          <div className="rounded-[8px] border border-line bg-card">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-caption font-medium text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
            >
              {showAdvanced ? <CaretDown size={12} aria-hidden="true" /> : <CaretRight size={12} aria-hidden="true" />}
              Advanced options &amp; flags
            </button>
            {showAdvanced && (
              <div className="grid gap-3 border-t border-line px-3 py-2.5">
                {isLlamaCpp && (
                  <>
                    <Field label="Extra llama.cpp arguments" htmlFor={`lem-extra-${model.id}`}>
                      <Input
                        id={`lem-extra-${model.id}`}
                        spellCheck={false}
                        autoComplete="off"
                        className="font-mono"
                        value={draft.extraArgs}
                        placeholder="--spec-type draft-mtp…"
                        onChange={(e) => setDraft((d) => ({ ...d, extraArgs: e.target.value }))}
                      />
                    </Field>
                    {argsCheck?.ok && argsCheck.value && (
                      <div className="grid gap-1">
                        <span className="text-micro text-dim">Generated Lemonade flags</span>
                        <code className="selectable break-all rounded-[6px] border border-line bg-panel px-2 py-1.5 font-mono text-micro text-muted">{argsCheck.value}</code>
                      </div>
                    )}
                  </>
                )}
                <ToggleRow title="Remember these options" hint="Lemonade saves them for future loads." checked={draft.remember} onChange={(remember) => setDraft((d) => ({ ...d, remember }))} />
              </div>
            )}
          </div>
        )}

        {model.downloaded && (
          <Button size="sm" variant="ghost" icon={<Trash size={13} />} loading={busy === 'delete'} disabled={!!loaded} title={loaded ? 'Unload it first' : undefined} className="justify-self-start !text-danger-hi hover:!bg-danger-soft" onClick={() => void remove()}>
            Delete from disk…
          </Button>
        )}
      </Sec>
    </InspectorFrame>
  )
}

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
        {field('flowShift', 'Flow shift', 'For flow models such as Qwen Image.', 'decimal', 'Model default')}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {field('width', 'Width', 'Default width in pixels.', 'numeric', '1024')}
        {field('height', 'Height', 'Default height in pixels.', 'numeric', '1024')}
      </div>
      <Field label="Extra stable-diffusion.cpp arguments" htmlFor={`lem-sdargs-${id}`} hint="For example --vae-tiling to save memory on large images.">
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

// ─── PrismML / Runner Model Panel (Unified Layout & Vocabulary) ──────────────

interface PrismDraft {
  contextSize: number
  kvQuant: 'f16' | 'q8_0' | 'q4_0'
  parallel: number
  gpuLayers: string
  device: string | null
  flashAttention: boolean
  cacheReuse: string
  batchSize: string
  threads: string
  port: string
  idleMinutes: string
  reasoning: RunnerReasoning
  reasoningBudget: string
  temp: string
  topP: string
  topK: string
  minP: string
  extraArgs: string
  modelPath: string | null
  mmprojPath: string | null
  useInChats: boolean
}

const PRISM_LABELS: Record<keyof PrismDraft, string> = {
  contextSize: 'context',
  kvQuant: 'KV cache',
  parallel: 'slots',
  gpuLayers: 'GPU layers',
  device: 'GPU',
  flashAttention: 'FlashAttention',
  cacheReuse: 'cache reuse',
  batchSize: 'batch size',
  threads: 'threads',
  port: 'port',
  idleMinutes: 'idle unload',
  reasoning: 'reasoning',
  reasoningBudget: 'thinking budget',
  temp: 'temperature',
  topP: 'top-P',
  topK: 'top-K',
  minP: 'min-P',
  extraArgs: 'flags',
  modelPath: 'model file',
  mmprojPath: 'vision projector',
  useInChats: 'chat picker'
}

function prismDraftFrom(r: Runner): PrismDraft {
  return {
    contextSize: r.contextSize,
    kvQuant: r.kvQuant ?? 'f16',
    parallel: r.parallel ?? 1,
    gpuLayers: String(r.gpuLayers),
    device: r.device,
    flashAttention: r.flashAttention,
    cacheReuse: numStr(r.cacheReuse),
    batchSize: numStr(r.batchSize),
    threads: numStr(r.threads),
    port: String(r.port),
    idleMinutes: numStr(r.idleMinutes),
    reasoning: r.reasoning,
    reasoningBudget: r.reasoningBudget !== undefined && r.reasoningBudget >= 0 ? String(r.reasoningBudget) : '',
    temp: numStr(r.sampling?.temp),
    topP: numStr(r.sampling?.topP),
    topK: numStr(r.sampling?.topK),
    minP: numStr(r.sampling?.minP),
    extraArgs: r.extraArgs ?? '',
    modelPath: r.modelPath,
    mmprojPath: r.mmprojPath,
    useInChats: r.useInChats
  }
}

const PRISM_SECTIONS: InspectorSection[] = [
  { id: 'memory', label: 'Memory' },
  { id: 'context', label: 'Context & Speed' },
  { id: 'sampling', label: 'Reasoning & Sampling' },
  { id: 'model', label: 'Model' }
]

function PrismModelPanel({ runner, status, download }: { runner: Runner; status: RunnerStatus; download: Progress | null }) {
  const hardware = useLocal((s) => s.hardware)
  const loadProviders = useApp((s) => s.loadProviders)
  const openDialog = useModelsUi((s) => s.open)

  const [draft, setDraft] = useState<PrismDraft>(() => prismDraftFrom(runner))
  const [meta, setMeta] = useState<ModelMeta | null>(null)
  const [dlInfo, setDlInfo] = useState<ModelDownloadInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [downloadingNow, setDownloadingNow] = useState(false)
  const [saving, setSaving] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)

  useEffect(() => setDraft(prismDraftFrom(runner)), [runner])

  useEffect(() => {
    setMeta(null)
    if (runner.modelPath) void api.runs.modelMeta(runner.id).then(setMeta, () => undefined)
  }, [runner.id, runner.modelPath, runner.mmprojPath])

  useEffect(() => {
    setDlInfo(null)
    if (!runner.modelPath && runner.builtin) void api.runs.modelDownloadInfo(runner.id).then(setDlInfo, () => undefined)
  }, [runner.id, runner.modelPath, runner.builtin])

  const builtinMeta = runner.builtin ? BUILTIN_META[runner.builtin] : null
  const isLoaded = status.state === 'running'
  const isLive = live(status)
  const ready = !!runner.serverPath && !!runner.modelPath
  const orig = useMemo(() => prismDraftFrom(runner), [runner])
  const changed = (Object.keys(draft) as (keyof PrismDraft)[]).filter((k) => orig[k] !== draft[k]).map((k) => PRISM_LABELS[k])
  const dirty = changed.length > 0
  const patchDraft = (p: Partial<PrismDraft>) => setDraft((cur) => ({ ...cur, ...p }))

  const vram = useMemo(() => {
    const gpuTotalGB = hardware?.gpus[0] ? hardware.gpus[0].totalMiB / 1024 : 0
    const ramTotalGB = hardware ? hardware.ramMiB / 1024 : 0
    const weightsGB = meta?.fileBytes ? meta.fileBytes / GB : (builtinMeta?.weightsGB ?? 0)
    const visionGB = draft.mmprojPath
      ? meta?.projectorBytes
        ? meta.projectorBytes / GB
        : (builtinMeta?.visionGB ?? 0.65)
      : !runner.modelPath && builtinMeta
        ? builtinMeta.visionGB
        : 0
    const kvScale = draft.kvQuant === 'q4_0' ? 0.28 : draft.kvQuant === 'q8_0' ? 0.52 : 1.0
    const kvBase32K = meta?.kvBytesPerToken ? (meta.kvBytesPerToken * 32768) / GB : (builtinMeta?.kvPer32K_f16 ?? 1.6)
    const kvGB = kvBase32K * (draft.contextSize / 32768) * kvScale * Math.max(1, draft.parallel)
    const bufGB = 0.45
    const totalGB = weightsGB + visionGB + kvGB + bufGB
    const gpuLayersNum = Number(draft.gpuLayers)
    const onGpu = gpuTotalGB > 0 && (!Number.isFinite(gpuLayersNum) || gpuLayersNum > 0)
    const capGB = onGpu ? gpuTotalGB : ramTotalGB
    const fits = capGB > 0 ? totalGB <= capGB * 0.95 : true
    const spillGB = capGB > 0 ? Math.max(0, totalGB - capGB) : 0
    return { weightsGB, visionGB, kvGB, bufGB, totalGB, capGB, onGpu, fits, spillGB }
  }, [meta, hardware, builtinMeta, draft, runner.modelPath])

  const mtpOn = /--spec-type\s+draft-mtp\b/i.test(draft.extraArgs)
  const engramOn = /--lazy-mode\s+on\b/i.test(draft.extraArgs)
  const reasoningPreserveOn = /--reasoning-preserve\b/i.test(draft.extraArgs)
  const mtpAvailable = !!builtinMeta?.supportsMtp || mtpOn
  const engramAvailable = (builtinMeta?.engramOffloadGB ?? 0) > 0 || engramOn
  const minPWarn = !!runner.builtin && draft.minP.trim() !== '' && Number(draft.minP) > 0

  const builtinLevels = runner.builtin ? RUNNER_LEVELS[runner.builtin] : undefined
  const reasoningChoices: { value: RunnerReasoning; label: string }[] = builtinLevels
    ? builtinLevels.map((l) => ({ value: l, label: l === 'xhigh' ? 'Max (xhigh)' : l[0].toUpperCase() + l.slice(1) }))
    : [
        { value: 'default', label: 'Default' },
        { value: 'off', label: 'Off' },
        ...REASONING_LEVELS.map((l) => ({ value: l, label: l === 'xhigh' ? 'Max' : l[0].toUpperCase() + l.slice(1) }))
      ]

  const toggleLoadUnload = async () => {
    setBusy(true)
    await attempt(() => (isLive ? api.runs.stop(runner.id) : api.runs.start(runner.id)))
    setBusy(false)
  }

  const startDownload = async () => {
    setDownloadingNow(true)
    try {
      const updated = await api.runs.downloadModel(runner.id)
      useLocal.getState().replace(updated)
      useApp.getState().toast(`${updated.name} downloaded and ready`, 'ok')
    } catch (err) {
      if (!/cancel|abort/i.test(message(err))) useApp.getState().toast(message(err), 'error')
    } finally {
      setDownloadingNow(false)
    }
  }

  const openChat = async () => {
    const s = await attempt(() => api.chat.create({ model: { providerId: `run-${runner.id}`, modelId: runner.alias } }))
    if (!s) return
    await loadProviders().catch(() => undefined)
    useApp.getState().openChatById(s.id)
  }

  const saveChanges = async () => {
    const gpuLayers = draft.gpuLayers.trim() === '' ? 99 : Number(draft.gpuLayers)
    const nums = {
      cacheReuse: parseOptionalNum(draft.cacheReuse),
      batchSize: parseOptionalNum(draft.batchSize),
      threads: parseOptionalNum(draft.threads),
      port: parseOptionalNum(draft.port),
      idleMinutes: parseOptionalNum(draft.idleMinutes),
      reasoningBudget: parseOptionalNum(draft.reasoningBudget),
      temp: parseOptionalNum(draft.temp),
      topP: parseOptionalNum(draft.topP),
      topK: parseOptionalNum(draft.topK),
      minP: parseOptionalNum(draft.minP)
    }
    const bad = Object.entries(nums).find(([, v]) => v !== undefined && !Number.isFinite(v))
    if (bad || !Number.isFinite(gpuLayers)) {
      useApp.getState().toast(`${bad ? bad[0] : 'GPU layers'} must be a number.`, 'error')
      return
    }
    const sampling: RunnerSampling = {}
    if (nums.temp !== undefined) sampling.temp = nums.temp
    if (nums.topP !== undefined) sampling.topP = nums.topP
    if (nums.topK !== undefined) sampling.topK = nums.topK
    if (nums.minP !== undefined) sampling.minP = nums.minP

    const patch: RunnerPatch = {
      contextSize: draft.contextSize,
      kvQuant: draft.kvQuant,
      parallel: draft.parallel,
      gpuLayers,
      device: draft.device,
      flashAttention: draft.flashAttention,
      cacheReuse: nums.cacheReuse,
      batchSize: nums.batchSize,
      threads: nums.threads,
      idleMinutes: nums.idleMinutes,
      reasoning: draft.reasoning,
      reasoningBudget: nums.reasoningBudget,
      sampling,
      extraArgs: draft.extraArgs.trim(),
      modelPath: draft.modelPath,
      mmprojPath: draft.mmprojPath,
      useInChats: draft.useInChats,
      ...(nums.port ? { port: nums.port } : {})
    }

    setSaving(true)
    const updated = await attempt(() => api.runs.update(runner.id, patch))
    if (updated) {
      useLocal.getState().replace(updated)
      if (isLive) {
        await api.runs.stop(updated.id).catch(() => undefined)
        await api.runs.start(updated.id).catch((err) => useApp.getState().toast(message(err), 'error'))
        useApp.getState().toast(`Saved and reloaded ${updated.name}`, 'ok')
      } else {
        useApp.getState().toast(`Saved ${updated.name} settings`, 'ok')
      }
    }
    setSaving(false)
  }

  const applyPreset = async () => {
    if (!(await confirmAction('Every setting goes back to the values Cloth ships for this model. The model file stays.', { title: `Reset ${runner.name}?`, confirmLabel: 'Reset' }))) return
    setSaving(true)
    const updated = await attempt(() => api.runs.applyPreset(runner.id), `Reset ${runner.name} to the Cloth preset`)
    if (updated) useLocal.getState().replace(updated)
    setSaving(false)
  }

  const imageModel = isImageArch(meta?.architecture) || !!diffusionKit(runner.source?.repo)
  const imageKit = diffusionKit(runner.source?.repo) ?? diffusionKit(runner.modelPath?.split(/[\\/]/).pop())
  const lemonadeUp = useLemonade((s) => s.status?.state === 'running' || s.status?.state === 'external')
  const [movingImage, setMovingImage] = useState(false)
  const setUpImage = async () => {
    setMovingImage(true)
    const name = await attempt(() => api.runs.setUpImageModel(runner.id))
    setMovingImage(false)
    if (!name) return
    useLocal.getState().removed(runner.id)
    await useLemonade.getState().refresh().catch(() => undefined)
    useModelsUi.getState().select(`l:${lemonadeListId(name)}`)
  }

  const removeRunner = async () => {
    if (!(await confirmAction('Its settings and log are removed. Model files stay on disk.', { title: `Delete ${runner.name}?`, confirmLabel: 'Delete', danger: true }))) return
    if (await attempt(() => api.runs.remove(runner.id).then(() => true))) {
      useLocal.getState().removed(runner.id)
      useModelsUi.getState().select(null)
    }
  }

  const pickFile = async (field: 'modelPath' | 'mmprojPath') => {
    const files = await api.app.pickPaths({
      title: field === 'modelPath' ? 'Choose GGUF model file' : 'Choose vision projector (.gguf)',
      filters: [{ name: 'GGUF models', extensions: ['gguf'] }]
    })
    if (files[0]) patchDraft({ [field]: files[0] })
  }

  const id = (name: string) => `runner-${runner.id}-${name}`
  const gpuName = hardware?.gpus[0]?.name ?? 'GPU'
  const pill = 'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-caption font-medium'

  const statusPill = download ? (
    <span className={clsx(pill, 'border-crimson-line bg-crimson-soft text-crimson-text')}>
      <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-info" />
      Downloading {download.total ? `${Math.floor((download.received / download.total) * 100)}%` : '…'}
    </span>
  ) : status.state === 'running' ? (
    <span className={clsx(pill, 'border-ok/30 bg-ok/10 text-ok')}>
      <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-ok" />
      Loaded
      {status.lastTokensPerSecond !== undefined && <span className="font-mono tabular-nums">· {status.lastTokensPerSecond.toFixed(1)} tok/s</span>}
    </span>
  ) : status.state === 'starting' ? (
    <span className={clsx(pill, 'border-warn/35 bg-warn/10 text-warn')}>
      <Spinner size={11} className="text-warn" /> Loading…
    </span>
  ) : status.state === 'error' ? (
    <span className={clsx(pill, 'border-danger-line bg-danger-soft text-danger-hi')}>
      <Warning size={12} aria-hidden="true" /> Error
    </span>
  ) : !runner.modelPath ? (
    <span className={clsx(pill, 'border-crimson-line bg-crimson-soft text-crimson-text')}>
      <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-warn" />
      {runner.builtin ? 'Pinned · Ready to download' : 'No model file'}
    </span>
  ) : (
    <span className={clsx(pill, 'border-line bg-elev text-muted')}>On disk</span>
  )

  const head = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="truncate text-[16px] font-semibold tracking-tight text-fg" translate="no">
            {runner.name}
          </h2>
          {statusPill}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!runner.modelPath && runner.builtin ? (
            download ? (
              <Button size="sm" variant="outline" onClick={() => void attempt(() => api.runs.cancelDownload(runner.id))}>
                Cancel download
              </Button>
            ) : (
              <Button size="sm" variant="primary" icon={<DownloadSimple size={13} />} loading={downloadingNow} onClick={() => void startDownload()}>
                Download
              </Button>
            )
          ) : !runner.serverPath ? (
            <Button size="sm" variant="primary" onClick={() => openDialog('engine')}>
              Set up PrismML runtime
            </Button>
          ) : isLive ? (
            <>
              {isLoaded && runner.useInChats && (
                <Button size="sm" variant="primary" icon={<ChatCircleDots size={13} />} onClick={() => void openChat()}>
                  Open chat
                </Button>
              )}
              <Button size="sm" icon={<Stop size={13} />} loading={busy} onClick={() => void toggleLoadUnload()}>
                Unload
              </Button>
            </>
          ) : (
            <Button size="sm" variant="primary" icon={<Play size={13} />} loading={busy} disabled={!ready} onClick={() => void toggleLoadUnload()}>
              Load
            </Button>
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-caption text-dim">
        <span>Ternary · 1-bit (managed PrismML runtime)</span>
        {runner.source?.repo && (
          <span className="truncate font-mono" translate="no">
            {runner.source.repo}
          </span>
        )}
      </div>
    </>
  )

  const footer = (
    <>
      <span className={clsx('min-w-0 text-caption', dirty ? 'text-warn' : 'text-dim')} aria-live="polite">
        {dirty ? `${changed.length} unsaved ${changed.length === 1 ? 'change' : 'changes'}: ${changed.slice(0, 3).join(', ')}${changed.length > 3 ? '…' : ''}` : isLoaded ? 'Loaded with these options' : 'All settings saved'}
      </span>
      <div className="flex items-center gap-1.5">
        {dirty && (
          <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(prismDraftFrom(runner))}>
            Discard
          </Button>
        )}
        <Button size="sm" variant="primary" loading={saving} disabled={!dirty} onClick={() => void saveChanges()}>
          {isLive ? 'Reload with changes' : 'Save changes'}
        </Button>
      </div>
    </>
  )

  return (
    <InspectorFrame label={`${runner.name} settings`} head={head} sections={PRISM_SECTIONS} footer={footer}>
      {imageModel && (
        <div className="mx-4 mt-3.5 grid gap-3 rounded-[10px] border border-crimson-line bg-crimson-soft/60 p-3.5">
          <div>
            <div className="text-ui font-semibold text-fg">This model makes images</div>
            <p className="mt-0.5 text-caption text-muted">
              {IMAGE_MODEL_HINT}{' '}
              {imageKit
                ? `Setting it up downloads the ${imageKit.textEncoder.file.replace(/\.gguf$/i, '')} text encoder and VAE, then moves it into Lemonade.`
                : 'Cloth doesn’t know which text encoder and VAE it needs yet.'}
            </p>
            {imageKit && !lemonadeUp && <p className="mt-1 text-caption text-warn">Start Lemonade first at the top of Models › Local.</p>}
          </div>
          {imageKit && (
            <Button size="sm" variant="primary" className="w-fit" icon={<DownloadSimple size={13} />} loading={movingImage} disabled={!lemonadeUp || movingImage} onClick={() => void setUpImage()}>
              Set up as an image model
            </Button>
          )}
          {movingImage && download && <ProgressBar p={download} label="Downloading text encoder and VAE" />}
        </div>
      )}

      {status.state === 'error' && status.error && !imageModel && (
        <div role="alert" className="mx-4 mt-3.5 flex items-start gap-2 rounded-[10px] border border-danger-line bg-danger-soft px-3.5 py-2.5 text-caption text-danger-hi">
          <Warning size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="selectable whitespace-pre-wrap break-words">{status.error}</span>
        </div>
      )}

      {!runner.modelPath && (
        <div className="mx-4 mt-3.5 grid gap-3 rounded-[10px] border border-crimson-line bg-crimson-soft/60 p-3.5">
          <div>
            <div className="text-ui font-semibold text-fg">{runner.builtin ? '1-click PrismML ternary setup' : 'No model file yet'}</div>
            <p className="mt-0.5 text-caption text-muted">
              {runner.builtin && builtinMeta ? (
                <>
                  Downloads the tuned <span className="font-mono text-fg" translate="no">{builtinMeta.presetFile}</span> weights ({builtinMeta.estSpeed}) and automatically prepares the PrismML runtime.
                </>
              ) : (
                'Choose a .gguf file under Model › Advanced.'
              )}
            </p>
          </div>
          {download ? (
            <ProgressBar p={download} label={runner.source ? `${runner.source.quant} from ${runner.source.repo}` : runner.name} onCancel={() => void attempt(() => api.runs.cancelDownload(runner.id))} />
          ) : (
            dlInfo &&
            dlInfo.files.length > 0 && (
              <div className="grid gap-1.5 border-t border-crimson-line/40 pt-2.5">
                {dlInfo.files.map((f) => (
                  <div key={f.name} className="flex items-center justify-between gap-3 text-caption">
                    <span className="min-w-0 truncate font-mono text-muted" translate="no">
                      {f.name}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-fg">
                      {f.present > 0 && f.present < f.size ? `${fileSize(f.present)} / ` : ''}
                      {fileSize(f.size)}
                    </span>
                  </div>
                ))}
              </div>
            )
          )}
        </div>
      )}

      <Sec id="memory" title="Memory" aside="estimate for these settings">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-section font-semibold tabular-nums text-fg">
            {vram.totalGB.toFixed(1)}
            <span className="text-ui font-normal text-dim">{vram.capGB > 0 ? ` of ${vram.capGB.toFixed(0)} GB ${vram.onGpu ? 'GPU' : 'RAM'}` : ' GB'}</span>
          </span>
          {vram.capGB > 0 && (
            <span className={clsx('text-caption font-medium tabular-nums', vram.fits ? 'text-ok' : 'text-warn')}>
              {vram.fits ? `Fits ${vram.onGpu ? `on ${gpuName}` : 'in memory'} · ${Math.max(0, vram.capGB - vram.totalGB).toFixed(1)} GB free` : vram.onGpu ? `Spills ~${vram.spillGB.toFixed(1)} GB into RAM` : 'More than this PC’s memory'}
            </span>
          )}
        </div>
        <MemoryMeter
          label="Estimated memory"
          cap={vram.capGB}
          parts={[
            { name: 'Weights', gb: vram.weightsGB, color: 'bg-crimson' },
            { name: 'Vision', gb: vram.visionGB, color: 'bg-series-7' },
            { name: `KV (${draft.kvQuant.toUpperCase()} × ${draft.parallel})`, gb: vram.kvGB, color: 'bg-info' },
            { name: 'Buffers', gb: vram.bufGB, color: 'bg-dim' }
          ]}
        />
      </Sec>

      <Sec id="context" title="Context & Speed">
        <ContextSlider
          id={id('ctx')}
          label="Context window"
          value={draft.contextSize}
          saved={runner.contextSize}
          max={meta?.trainedContext ?? null}
          onDraft={(n) => patchDraft({ contextSize: n })}
          onCommit={(n) => patchDraft({ contextSize: n })}
        >
          {draft.contextSize < CHAT_MIN_CONTEXT && <p className="text-caption text-warn">{CHAT_MIN_CONTEXT_HINT}</p>}
        </ContextSlider>
        <Pair>
          <Field label="KV cache" hint="Q8_0 halves cache memory with almost no quality loss.">
            <Choice label="KV cache" mono value={draft.kvQuant} onChange={(kvQuant) => patchDraft({ kvQuant })} options={(['f16', 'q8_0', 'q4_0'] as const).map((q) => ({ value: q, label: q.toUpperCase() }))} />
          </Field>
          <Field label="Parallel slots" flag="-np">
            <Choice label="Parallel slots" value={draft.parallel} onChange={(parallel) => patchDraft({ parallel })} options={[1, 2, 4].map((n) => ({ value: n, label: n === 1 ? '1 slot' : String(n) }))} />
          </Field>
        </Pair>
        <Field label="GPU" hint="Pinning your discrete GPU stops layers spilling onto integrated graphics.">
          <Devices runner={{ ...runner, device: draft.device }} locked={false} onSelect={(device) => patchDraft({ device })} />
        </Field>
        <ToggleRow title="FlashAttention" flag="-fa on" hint="Needed for a quantized KV cache; faster long context." checked={draft.flashAttention} onChange={(flashAttention) => patchDraft({ flashAttention })} />
        {mtpAvailable && (
          <ToggleRow
            title="Multi-token prediction"
            flag="draft-mtp"
            hint="Drafts tokens with the model’s MTP head: 1.5–1.8× faster, same output."
            checked={mtpOn}
            onChange={(on) => patchDraft({ extraArgs: toggleExtraFlags(draft.extraArgs, on, [/--spec-type\s+\S+/gi, /--spec-draft-(?:n-min|n-max|p-min|sampling)\s+\S+/gi], MTP_FLAGS) })}
          />
        )}
        {engramAvailable && (
          <ToggleRow
            title="Lazy Engram offload"
            flag="--lazy-mode on"
            hint="Streams n-gram tables from RAM or SSD instead of GPU."
            checked={engramOn}
            onChange={(on) => patchDraft({ extraArgs: toggleExtraFlags(draft.extraArgs, on, [/--load-mode\s+\S+/gi, /--lazy-mode\s+\S+/gi, /-ot\s+per_layer_token_embd=\S+/gi], ENGRAM_FLAGS) })}
          />
        )}
        <Field label="Prompt cache reuse" flag="--cache-reuse" htmlFor={id('reuse')}>
          <Input id={id('reuse')} type="number" inputMode="numeric" min={0} step={64} autoComplete="off" className="font-mono tabular-nums" value={draft.cacheReuse} placeholder="256…" onChange={(e) => patchDraft({ cacheReuse: e.target.value })} />
        </Field>
      </Sec>

      <Sec id="sampling" title="Reasoning & Sampling">
        <Field label="Reasoning effort" hint={builtinLevels ? 'This model accepts low, medium and xhigh.' : 'Thinking mode or effort.'}>
          <Choice label="Reasoning effort" value={draft.reasoning} onChange={(reasoning) => patchDraft({ reasoning })} options={reasoningChoices} />
        </Field>
        <ToggleRow
          title="Keep reasoning between turns"
          flag="--reasoning-preserve"
          hint="Helps multi-step coding and tool calls."
          checked={reasoningPreserveOn}
          onChange={(on) => patchDraft({ extraArgs: toggleExtraFlags(draft.extraArgs, on, [/--reasoning-preserve\b/gi], '--reasoning-preserve') })}
        />
        <Pair>
          <Field label="Temperature" htmlFor={id('temp')}>
            <Input id={id('temp')} type="number" step="0.05" inputMode="decimal" autoComplete="off" className="font-mono tabular-nums" value={draft.temp} placeholder="1.0…" onChange={(e) => patchDraft({ temp: e.target.value })} />
          </Field>
          <Field label="Min-P" htmlFor={id('minp')} hintTone={minPWarn ? 'warn' : 'dim'} hint={runner.builtin ? 'Keep at 0 for Bonsai reasoning.' : undefined}>
            <Input id={id('minp')} type="number" step="0.01" inputMode="decimal" autoComplete="off" className={clsx('font-mono tabular-nums', minPWarn && '!border-warn/60')} value={draft.minP} placeholder="0…" onChange={(e) => patchDraft({ minP: e.target.value })} />
          </Field>
          <Field label="Top-P" htmlFor={id('topp')}>
            <Input id={id('topp')} type="number" step="0.01" inputMode="decimal" autoComplete="off" className="font-mono tabular-nums" value={draft.topP} placeholder="0.95…" onChange={(e) => patchDraft({ topP: e.target.value })} />
          </Field>
          <Field label="Top-K" htmlFor={id('topk')}>
            <Input id={id('topk')} type="number" step="1" inputMode="numeric" autoComplete="off" className="font-mono tabular-nums" value={draft.topK} placeholder="20…" onChange={(e) => patchDraft({ topK: e.target.value })} />
          </Field>
        </Pair>
      </Sec>

      <Sec id="model" title="Model">
        <ToggleRow title="Show in the chat model picker" checked={draft.useInChats} onChange={(useInChats) => patchDraft({ useInChats })} />
        <div className="rounded-[8px] border border-line bg-card">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            aria-expanded={showAdvanced}
            className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-caption font-medium text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
          >
            {showAdvanced ? <CaretDown size={12} aria-hidden="true" /> : <CaretRight size={12} aria-hidden="true" />}
            Advanced hardware, files &amp; flags
          </button>
          {showAdvanced && (
            <div className="grid gap-3 border-t border-line px-3 py-3">
              <Pair>
                <Field label="GPU layers" flag="-ngl" htmlFor={id('ngl')}>
                  <Input id={id('ngl')} type="number" inputMode="numeric" autoComplete="off" className="font-mono tabular-nums" value={draft.gpuLayers} placeholder="99…" onChange={(e) => patchDraft({ gpuLayers: e.target.value })} />
                </Field>
                <Field label="CPU threads" flag="-t" htmlFor={id('threads')}>
                  <Input id={id('threads')} type="number" inputMode="numeric" autoComplete="off" className="font-mono tabular-nums" value={draft.threads} placeholder="Auto…" onChange={(e) => patchDraft({ threads: e.target.value })} />
                </Field>
                <Field label="Batch size" flag="-b" htmlFor={id('batch')}>
                  <Input id={id('batch')} type="number" inputMode="numeric" autoComplete="off" className="font-mono tabular-nums" value={draft.batchSize} placeholder="2048…" onChange={(e) => patchDraft({ batchSize: e.target.value })} />
                </Field>
                <Field label="Thinking budget" aside="tokens" htmlFor={id('budget')}>
                  <Input id={id('budget')} type="number" step={512} inputMode="numeric" autoComplete="off" className="font-mono tabular-nums" value={draft.reasoningBudget} disabled={draft.reasoning === 'off'} placeholder="Unlimited…" onChange={(e) => patchDraft({ reasoningBudget: e.target.value })} />
                </Field>
                <Field label="Port" aside="127.0.0.1" htmlFor={id('port')}>
                  <Input id={id('port')} type="number" inputMode="numeric" autoComplete="off" className="font-mono tabular-nums" value={draft.port} placeholder="8090…" onChange={(e) => patchDraft({ port: e.target.value })} />
                </Field>
                <Field label="Unload when idle" aside="minutes" htmlFor={id('idle')}>
                  <Input id={id('idle')} type="number" inputMode="numeric" min={0} autoComplete="off" className="font-mono tabular-nums" value={draft.idleMinutes} placeholder="Never…" onChange={(e) => patchDraft({ idleMinutes: e.target.value })} />
                </Field>
              </Pair>
              <Field label="Model file">
                <PathRow value={draft.modelPath} locked={false} onChoose={() => void pickFile('modelPath')} />
              </Field>
              <Field label="Vision projector">
                <PathRow value={draft.mmprojPath} locked={false} onChoose={() => void pickFile('mmprojPath')} onClear={() => patchDraft({ mmprojPath: null })} />
              </Field>
              <Field label="Extra llama-server arguments" htmlFor={id('args')}>
                <Input id={id('args')} spellCheck={false} autoComplete="off" className="font-mono" value={draft.extraArgs} placeholder="--jinja --reasoning-preserve…" onChange={(e) => patchDraft({ extraArgs: e.target.value })} />
              </Field>
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          {runner.builtin ? (
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void applyPreset()}>
              Reset to Cloth preset
            </Button>
          ) : (
            <Button size="sm" variant="ghost" icon={<Trash size={13} />} disabled={isLive || saving} title={isLive ? 'Unload it first' : undefined} className="!text-danger-hi hover:!bg-danger-soft" onClick={() => void removeRunner()}>
              Delete model…
            </Button>
          )}
        </div>
      </Sec>
    </InspectorFrame>
  )
}
