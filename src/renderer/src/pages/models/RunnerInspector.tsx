import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { ChatCircleDots, DownloadSimple, Play, Stop, Trash, Warning } from '@phosphor-icons/react'
import type { ModelDownloadInfo, ModelMeta, Runner, RunnerBuiltin, RunnerPatch, RunnerReasoning, RunnerSampling, RunnerStatus } from '@shared/types'
import { CHAT_MIN_CONTEXT, CHAT_MIN_CONTEXT_HINT } from '@shared/lemonade'
import { diffusionKit, IMAGE_MODEL_HINT, isImageArch } from '@shared/diffusion'
import { REASONING_LEVELS, RUNNER_LEVELS } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Spinner, confirmAction } from '@/components/ui'
import { ContextSlider } from '@/components/ContextSlider'
import { Devices, GB, PathRow, ProgressBar, fileSize, live, message, type Progress } from '../run/shared'
import { useLocal } from './local'
import { useLemonade } from './lemonade'
import { useModelsUi } from './ui'
import { lemonadeListId } from '@shared/lemonade'
import { Choice, Field, InspectorFrame, MemoryMeter, Pair, Sec, ToggleRow, type InspectorSection } from './inspector'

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

const SECTIONS: InspectorSection[] = [
  { id: 'memory', label: 'Memory' },
  { id: 'context', label: 'Context' },
  { id: 'hardware', label: 'Hardware' },
  { id: 'speed', label: 'Speed' },
  { id: 'reasoning', label: 'Reasoning' },
  { id: 'sampling', label: 'Sampling' },
  { id: 'server', label: 'Server' }
]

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

interface DraftConfig {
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

/** What each draft field is called in the footer's list of unsaved changes. */
const DRAFT_LABELS: Record<keyof DraftConfig, string> = {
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

function draftFromRunner(r: Runner): DraftConfig {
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

function changedFields(r: Runner, d: DraftConfig): string[] {
  const orig = draftFromRunner(r)
  return (Object.keys(d) as (keyof DraftConfig)[]).filter((k) => orig[k] !== d[k]).map((k) => DRAFT_LABELS[k])
}

/** A status pill for a runner, used in the settings panel's header. */
function StatusPill({ runner, status, download }: { runner: Runner; status: RunnerStatus; download: Progress | null }) {
  const base = 'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-caption font-medium'
  if (download)
    return (
      <span className={clsx(base, 'border-crimson-line bg-crimson-soft text-crimson-text')}>
        <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-info" />
        Downloading {download.total ? `${Math.floor((download.received / download.total) * 100)}%` : '…'}
      </span>
    )
  if (status.state === 'running')
    return (
      <span className={clsx(base, 'border-ok/30 bg-ok/10 text-ok')}>
        <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-ok" />
        Running
        {status.lastTokensPerSecond !== undefined && <span className="font-mono tabular-nums">· {status.lastTokensPerSecond.toFixed(1)} tok/s</span>}
      </span>
    )
  if (status.state === 'starting')
    return (
      <span className={clsx(base, 'border-warn/35 bg-warn/10 text-warn')}>
        <Spinner size={11} className="text-warn" /> Starting…
      </span>
    )
  if (status.state === 'error')
    return (
      <span className={clsx(base, 'border-danger-line bg-danger-soft text-danger-hi')}>
        <Warning size={12} aria-hidden="true" /> Stopped with an error
      </span>
    )
  if (!runner.modelPath)
    return (
      <span className={clsx(base, 'border-crimson-line bg-crimson-soft text-crimson-text')}>
        <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-warn" />
        {runner.builtin ? 'Ready to download' : 'No model file yet'}
      </span>
    )
  return (
    <span className={clsx(base, 'border-line bg-elev text-muted')}>
      <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-line-strong" />
      Stopped
    </span>
  )
}

/** Models › Local's settings panel for a llama.cpp model: every setting, in sections, with Save pinned under them. */
export function RunnerInspector({ runner, status, download }: { runner: Runner; status: RunnerStatus; download: Progress | null }) {
  const hardware = useLocal((s) => s.hardware)
  const loadProviders = useApp((s) => s.loadProviders)
  const openDialog = useModelsUi((s) => s.open)

  const [draft, setDraft] = useState<DraftConfig>(() => draftFromRunner(runner))
  const [meta, setMeta] = useState<ModelMeta | null>(null)
  const [dlInfo, setDlInfo] = useState<ModelDownloadInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [downloadingNow, setDownloadingNow] = useState(false)
  const [saving, setSaving] = useState(false)

  // Follow the runner when the main process changes it (a download finished, a preset applied).
  useEffect(() => setDraft(draftFromRunner(runner)), [runner])

  useEffect(() => {
    setMeta(null)
    if (runner.modelPath) void api.runs.modelMeta(runner.id).then(setMeta, () => undefined)
  }, [runner.id, runner.modelPath, runner.mmprojPath])

  useEffect(() => {
    setDlInfo(null)
    if (!runner.modelPath && runner.builtin) void api.runs.modelDownloadInfo(runner.id).then(setDlInfo, () => undefined)
  }, [runner.id, runner.modelPath, runner.builtin])

  const builtinMeta = runner.builtin ? BUILTIN_META[runner.builtin] : null
  const isRunning = status.state === 'running'
  const isLive = live(status)
  const ready = !!runner.serverPath && !!runner.modelPath
  const changed = changedFields(runner, draft)
  const dirty = changed.length > 0
  const patchDraft = (p: Partial<DraftConfig>) => setDraft((cur) => ({ ...cur, ...p }))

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
    return { weightsGB, visionGB, kvGB, bufGB, totalGB, capGB, ramTotalGB, onGpu, fits, spillGB }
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

  const toggleStartStop = async () => {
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
    // openChatById, not just localStorage: the Chat page stays mounted and only reads storage when it first loads.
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
      useApp.getState().toast(`${bad ? bad[0] : 'GPU layers'} must be a number. Fix it, then save again.`, 'error')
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
        useApp.getState().toast(`Saved and restarted ${updated.name}`, 'ok')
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

  // An image (diffusion) GGUF added as a runner: llama.cpp can't run it, Lemonade's sd.cpp can.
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

  const head = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="truncate text-[18px] font-semibold tracking-tight text-fg" translate="no">
            {runner.name}
          </h2>
          <StatusPill runner={runner} status={status} download={download} />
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
              Install llama.cpp
            </Button>
          ) : isLive ? (
            <>
              {isRunning && runner.useInChats && (
                <Button size="sm" variant="primary" icon={<ChatCircleDots size={13} />} onClick={() => void openChat()}>
                  Open chat
                </Button>
              )}
              <Button size="sm" icon={<Stop size={13} />} loading={busy} onClick={() => void toggleStartStop()}>
                Stop
              </Button>
            </>
          ) : (
            <Button size="sm" variant="primary" icon={<Play size={13} />} loading={busy} disabled={!ready} onClick={() => void toggleStartStop()}>
              Start
            </Button>
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-caption text-dim">
        {runner.source?.repo && (
          <span className="truncate font-mono" translate="no">
            {runner.source.repo}
          </span>
        )}
        {builtinMeta && (
          <span>
            Preset{' '}
            <span className="font-mono text-muted" translate="no">
              {builtinMeta.presetFile}
            </span>
          </span>
        )}
        {isRunning && status.url && (
          <span className="selectable font-mono text-muted" translate="no">
            {status.url}
          </span>
        )}
      </div>
    </>
  )

  const footer = (
    <>
      <span className={clsx('min-w-0 text-caption', dirty ? 'text-warn' : 'text-dim')} aria-live="polite">
        {dirty
          ? `${changed.length} unsaved ${changed.length === 1 ? 'change' : 'changes'}: ${changed.slice(0, 3).join(', ')}${changed.length > 3 ? '…' : ''}`
          : 'All settings saved'}
      </span>
      <div className="flex items-center gap-1.5">
        {dirty && (
          <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(draftFromRunner(runner))}>
            Discard
          </Button>
        )}
        <Button size="sm" variant="primary" loading={saving} disabled={!dirty} onClick={() => void saveChanges()}>
          {isLive ? 'Save and restart' : 'Save changes'}
        </Button>
      </div>
    </>
  )

  return (
    <InspectorFrame label={`${runner.name} settings`} head={head} sections={SECTIONS} footer={footer}>
      {imageModel && (
        <div className="mx-4 mt-3.5 grid gap-3 rounded-[10px] border border-crimson-line bg-crimson-soft/60 p-3.5">
          <div>
            <div className="text-ui font-semibold text-fg">This model makes images</div>
            <p className="mt-0.5 text-caption text-muted">
              {IMAGE_MODEL_HINT}{' '}
              {imageKit
                ? `Setting it up downloads the ${imageKit.textEncoder.file.replace(/\.gguf$/i, '')} text encoder and the VAE it needs, then moves it to Lemonade. The model file stays where it is.`
                : 'Cloth doesn’t know which text encoder and VAE it needs yet, so it can’t set it up.'}
            </p>
            {imageKit && !lemonadeUp && <p className="mt-1 text-caption text-warn">Start Lemonade first: it’s at the top of Models › Local.</p>}
          </div>
          {imageKit && (
            <Button size="sm" variant="primary" className="w-fit" icon={<DownloadSimple size={13} />} loading={movingImage} disabled={!lemonadeUp || movingImage} onClick={() => void setUpImage()}>
              Set up as an image model
            </Button>
          )}
          {movingImage && download && <ProgressBar p={download} label="Downloading the text encoder and VAE" />}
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
            <div className="text-ui font-semibold text-fg">{runner.builtin ? 'Weights download when you ask' : 'No model file yet'}</div>
            <p className="mt-0.5 text-caption text-muted">
              {runner.builtin && builtinMeta ? (
                <>
                  Cloth ships the tuned <span className="font-mono text-fg" translate="no">{builtinMeta.presetFile}</span> settings, not the multi-GB weights ({builtinMeta.estSpeed}).
                </>
              ) : (
                'Choose a .gguf file under Server, or add a model from Hugging Face.'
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
              {vram.fits
                ? `Fits ${vram.onGpu ? `on ${gpuName}` : 'in memory'} · ${Math.max(0, vram.capGB - vram.totalGB).toFixed(1)} GB free`
                : vram.onGpu
                  ? `Spills ~${vram.spillGB.toFixed(1)} GB into system RAM (slower)`
                  : 'More than this PC’s memory'}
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
        {builtinMeta && builtinMeta.engramOffloadGB > 0 && (
          <span className="text-caption text-dim">
            Plus {builtinMeta.engramOffloadGB.toFixed(1)}&nbsp;GB of Engram tables {engramOn ? 'streamed from RAM or SSD' : 'held in RAM'}.
          </span>
        )}
      </Sec>

      <Sec id="context" title="Context">
        <ContextSlider
          id={id('ctx')}
          label="Context window"
          value={draft.contextSize}
          saved={runner.contextSize}
          max={meta?.trainedContext ?? null}
          onDraft={(n) => patchDraft({ contextSize: n })}
          onCommit={(n) => patchDraft({ contextSize: n })}
        >
          <p className="text-caption text-dim">Longer context grows the KV cache. With a Q8_0 cache, 32K–64K fits on a 16&nbsp;GB GPU.</p>
          {draft.contextSize < CHAT_MIN_CONTEXT && <p className="text-caption text-warn">{CHAT_MIN_CONTEXT_HINT}</p>}
        </ContextSlider>
        <Pair>
          <Field label="KV cache" hint="Q8_0 halves cache memory with almost no quality loss.">
            <Choice label="KV cache" mono value={draft.kvQuant} onChange={(kvQuant) => patchDraft({ kvQuant })} options={(['f16', 'q8_0', 'q4_0'] as const).map((q) => ({ value: q, label: q.toUpperCase() }))} />
          </Field>
          <Field label="Parallel slots" flag="-np" hint="Each extra slot needs its own cache.">
            <Choice label="Parallel slots" value={draft.parallel} onChange={(parallel) => patchDraft({ parallel })} options={[1, 2, 4].map((n) => ({ value: n, label: n === 1 ? '1 slot' : String(n) }))} />
          </Field>
        </Pair>
      </Sec>

      <Sec id="hardware" title="Hardware">
        <Field label="GPU" hint="Pinning your discrete GPU stops layers spilling onto integrated graphics.">
          <Devices runner={{ ...runner, device: draft.device }} locked={false} onSelect={(device) => patchDraft({ device })} />
        </Field>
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
        </Pair>
      </Sec>

      <Sec id="speed" title="Speed">
        <ToggleRow title="FlashAttention" flag="-fa on" hint="Needed for a quantized KV cache; faster long context on ROCm, CUDA and Metal." checked={draft.flashAttention} onChange={(flashAttention) => patchDraft({ flashAttention })} />
        <ToggleRow
          title="Multi-token prediction"
          flag="draft-mtp"
          hint={mtpAvailable ? 'Drafts tokens with the model’s MTP head: 1.5–1.8× faster, same output.' : 'This model has no MTP head.'}
          disabled={!mtpAvailable}
          checked={mtpOn}
          onChange={(on) => patchDraft({ extraArgs: toggleExtraFlags(draft.extraArgs, on, [/--spec-type\s+\S+/gi, /--spec-draft-(?:n-min|n-max|p-min|sampling)\s+\S+/gi], MTP_FLAGS) })}
        />
        <ToggleRow
          title="Lazy Engram offload"
          flag="--lazy-mode on"
          hint={engramAvailable ? 'Streams Qwen 4’s n-gram table from RAM or SSD instead of the GPU.' : 'Only for models with Engram tables, like Qwen 4.'}
          disabled={!engramAvailable}
          checked={engramOn}
          onChange={(on) => patchDraft({ extraArgs: toggleExtraFlags(draft.extraArgs, on, [/--load-mode\s+\S+/gi, /--lazy-mode\s+\S+/gi, /-ot\s+per_layer_token_embd=\S+/gi], ENGRAM_FLAGS) })}
        />
        <Field label="Prompt cache reuse" flag="--cache-reuse" htmlFor={id('reuse')} hint="Reuses shared prompt prefixes between turns for a faster first token.">
          <Input id={id('reuse')} type="number" inputMode="numeric" min={0} step={64} autoComplete="off" className="font-mono tabular-nums" value={draft.cacheReuse} placeholder="256…" onChange={(e) => patchDraft({ cacheReuse: e.target.value })} />
        </Field>
      </Sec>

      <Sec id="reasoning" title="Reasoning">
        <Field label="Effort" hint={builtinLevels ? 'This model’s chat template accepts low, medium and xhigh.' : 'Thinking mode or effort sent to llama-server.'}>
          <Choice label="Reasoning effort" value={draft.reasoning} onChange={(reasoning) => patchDraft({ reasoning })} options={reasoningChoices} />
        </Field>
        <ToggleRow
          title="Keep reasoning between turns"
          flag="--reasoning-preserve"
          hint="Helps multi-step coding and tool calls."
          checked={reasoningPreserveOn}
          onChange={(on) => patchDraft({ extraArgs: toggleExtraFlags(draft.extraArgs, on, [/--reasoning-preserve\b/gi], '--reasoning-preserve') })}
        />
        <Field label="Thinking budget" aside="tokens" htmlFor={id('budget')} hint="Leave blank for no limit.">
          <Input id={id('budget')} type="number" step={512} inputMode="numeric" autoComplete="off" className="font-mono tabular-nums" value={draft.reasoningBudget} disabled={draft.reasoning === 'off'} placeholder="Unlimited…" onChange={(e) => patchDraft({ reasoningBudget: e.target.value })} />
        </Field>
      </Sec>

      <Sec id="sampling" title="Sampling" aside="blank uses the model’s defaults">
        <Pair>
          <Field label="Temperature" htmlFor={id('temp')} hint="1.0 for thinking, 0.7 without.">
            <Input id={id('temp')} type="number" step="0.05" inputMode="decimal" autoComplete="off" className="font-mono tabular-nums" value={draft.temp} placeholder="1.0…" onChange={(e) => patchDraft({ temp: e.target.value })} />
          </Field>
          <Field label="Min-P" htmlFor={id('minp')} hintId={id('minp-hint')} hintTone={minPWarn ? 'warn' : 'dim'} hint={runner.builtin ? 'Keep at 0 for Bonsai and Qwen 4 reasoning.' : 'Drops unlikely tokens.'}>
            <Input
              id={id('minp')}
              type="number"
              step="0.01"
              inputMode="decimal"
              autoComplete="off"
              aria-describedby={id('minp-hint')}
              className={clsx('font-mono tabular-nums', minPWarn && '!border-warn/60')}
              value={draft.minP}
              placeholder="0…"
              onChange={(e) => patchDraft({ minP: e.target.value })}
            />
          </Field>
          <Field label="Top-P" htmlFor={id('topp')}>
            <Input id={id('topp')} type="number" step="0.01" inputMode="decimal" autoComplete="off" className="font-mono tabular-nums" value={draft.topP} placeholder="0.95…" onChange={(e) => patchDraft({ topP: e.target.value })} />
          </Field>
          <Field label="Top-K" htmlFor={id('topk')}>
            <Input id={id('topk')} type="number" step="1" inputMode="numeric" autoComplete="off" className="font-mono tabular-nums" value={draft.topK} placeholder="20…" onChange={(e) => patchDraft({ topK: e.target.value })} />
          </Field>
        </Pair>
      </Sec>

      <Sec id="server" title="Server" aside="port, files and flags">
        <Pair>
          <Field label="Port" aside="127.0.0.1" htmlFor={id('port')}>
            <Input id={id('port')} type="number" inputMode="numeric" autoComplete="off" className="font-mono tabular-nums" value={draft.port} placeholder="8090…" onChange={(e) => patchDraft({ port: e.target.value })} />
          </Field>
          <Field label="Unload when idle" aside="minutes" htmlFor={id('idle')}>
            <Input id={id('idle')} type="number" inputMode="numeric" min={0} autoComplete="off" className="font-mono tabular-nums" value={draft.idleMinutes} placeholder="Never…" onChange={(e) => patchDraft({ idleMinutes: e.target.value })} />
          </Field>
        </Pair>
        <ToggleRow title="Show in the chat model picker" checked={draft.useInChats} onChange={(useInChats) => patchDraft({ useInChats })} />
        <Field label="Model file">
          <PathRow value={draft.modelPath} locked={false} onChoose={() => void pickFile('modelPath')} />
        </Field>
        <Field label="Vision projector">
          <PathRow value={draft.mmprojPath} locked={false} onChoose={() => void pickFile('mmprojPath')} onClear={() => patchDraft({ mmprojPath: null })} />
        </Field>
        <Field label="Extra llama-server arguments" htmlFor={id('args')}>
          <Input id={id('args')} spellCheck={false} autoComplete="off" className="font-mono" value={draft.extraArgs} placeholder="--jinja --reasoning-preserve…" onChange={(e) => patchDraft({ extraArgs: e.target.value })} />
        </Field>
        <div className="flex flex-wrap gap-2 pt-1">
          {runner.builtin ? (
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void applyPreset()}>
              Reset to Cloth preset
            </Button>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              icon={<Trash size={13} />}
              disabled={isLive || saving}
              title={isLive ? 'Stop it first' : undefined}
              className="!text-danger-hi hover:!bg-danger-soft"
              onClick={() => void removeRunner()}
            >
              Delete model…
            </Button>
          )}
        </div>
      </Sec>
    </InspectorFrame>
  )
}
