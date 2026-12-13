import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import {
  CaretRight,
  ChatCircleDots,
  Cpu,
  DownloadSimple,
  GearSix,
  Play,
  Stop,
  Trash,
  Warning
} from '@phosphor-icons/react'
import type {
  ModelDownloadInfo,
  ModelMeta,
  Runner,
  RunnerBuiltin,
  RunnerPatch,
  RunnerReasoning,
  RunnerSampling,
  RunnerStatus
} from '@shared/types'
import { REASONING_LEVELS, RUNNER_LEVELS } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Spinner, Switch, confirmAction } from '@/components/ui'
import { ContextSlider } from '@/components/ContextSlider'
import { BACKEND, FLAVOUR, engineStatus, shortTag } from '../run/Engine'
import { Devices, GB, LogCard, PathRow, ProgressBar, active, fileSize, live, message, progressKey, stopped, tokens } from '../run/shared'
import { ModelsHeader } from './ModelsHeader'
import { LemonadePanel } from './LemonadePanel'
import { ensureLocal, useLocal } from './local'
import { useModelsUi } from './ui'

type SubTab = 'performance' | 'sampling'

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
  'bonsai-2.5-27b': {
    presetFile: 'bonsai-2.5-27b.ini',
    weightsGB: 6.23,
    visionGB: 0.63,
    kvPer32K_f16: 2.2,
    engramOffloadGB: 0,
    supportsMtp: true,
    estSpeed: '~55–95 tok/s with MTP'
  },
  'bonsai-2-27b': {
    presetFile: 'bonsai-2-27b.ini',
    weightsGB: 5.95,
    visionGB: 0.63,
    kvPer32K_f16: 2.2,
    engramOffloadGB: 0,
    supportsMtp: false,
    estSpeed: '~55–62 tok/s'
  },
  'qwen4-35b-a3b': {
    presetFile: 'qwen4-35b-a3b.ini',
    weightsGB: 24.72,
    visionGB: 0.9,
    kvPer32K_f16: 1.4,
    engramOffloadGB: 11.52,
    supportsMtp: true,
    estSpeed: 'MoE 3B active + lazy engram'
  }
}

const MTP_FLAGS = '--spec-type draft-mtp --spec-draft-n-min 0 --spec-draft-n-max 2 --spec-draft-p-min 0.5 --spec-draft-sampling probabilistic'
const ENGRAM_FLAGS = '--load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU'

function hasFlag(extra: string, pattern: RegExp): boolean {
  return pattern.test(extra)
}

function toggleExtraFlags(extra: string, enabled: boolean, removePatterns: RegExp[], addText: string): string {
  let next = extra
  for (const re of removePatterns) next = next.replace(re, ' ')
  next = next.replace(/\s+/g, ' ').trim()
  if (enabled) next = next ? `${next} ${addText}` : addText
  return next.trim()
}

function numStr(v: number | undefined | null): string {
  return v === undefined || v === null ? '' : String(v)
}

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

function isDraftDirty(r: Runner, d: DraftConfig): boolean {
  const orig = draftFromRunner(r)
  return JSON.stringify(orig) !== JSON.stringify(d)
}

/** Models › Local: dedicated inline workbench for managing local llama.cpp engines, presets, downloads, VRAM, and logs. */
export function LocalPage() {
  const runners = useLocal((s) => s.runners)
  const statuses = useLocal((s) => s.statuses)
  const progress = useLocal((s) => s.progress)
  const engines = useLocal((s) => s.engines)
  const hardware = useLocal((s) => s.hardware)
  const selectedKey = useModelsUi((s) => s.selected)
  const select = useModelsUi((s) => s.select)
  const openDialog = useModelsUi((s) => s.open)
  const [backendTab, setBackendTab] = useState<'llamacpp' | 'lemonade'>('llamacpp')

  useEffect(ensureLocal, [])

  const selectedRunner = useMemo(() => {
    if (!runners?.length) return null
    const id = selectedKey?.startsWith('r:') ? selectedKey.slice(2) : null
    return runners.find((r) => r.id === id) ?? runners.find((r) => live(statuses[r.id] ?? stopped(r.id))) ?? runners[0]
  }, [runners, selectedKey, statuses])

  const runningCount = useMemo(
    () => (runners ?? []).filter((r) => live(statuses[r.id] ?? stopped(r.id))).length,
    [runners, statuses]
  )

  const { cur, build, update } = engineStatus(engines)
  const primaryGpu = hardware?.gpus[0] ?? null

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ModelsHeader />

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4 mobile:px-3 mobile:py-3">
        <div className="mx-auto grid max-w-[1680px] gap-4">
          <div className="inline-flex w-fit rounded-[8px] border border-line bg-panel p-0.5" role="tablist" aria-label="Local model runtime">
            {([
              { id: 'llamacpp', label: 'llama.cpp Runners' },
              { id: 'lemonade', label: 'Lemonade Server' }
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={backendTab === t.id}
                onClick={() => setBackendTab(t.id)}
                className={clsx(
                  'h-7 rounded-[6px] px-3 text-caption font-medium transition-colors',
                  backendTab === t.id ? 'bg-elev-2 text-fg' : 'text-muted hover:text-fg'
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          {backendTab === 'lemonade' ? (
            <LemonadePanel />
          ) : (
            <>
          {/* Always-visible compact llama.cpp engine bar */}
          <section
            aria-label="Local llama.cpp engine status"
            className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[10px] border border-line bg-panel px-3.5 py-2.5"
          >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-line bg-card px-2 py-1 text-caption text-muted">
                <span aria-hidden="true" className={clsx('h-[7px] w-[7px] shrink-0 rounded-full', build ? 'bg-ok' : 'bg-warn')} />
                {build && cur ? (
                  <>
                    <span className="font-medium text-fg">{FLAVOUR[cur.flavour].name}</span>
                    <span className="font-mono text-dim" translate="no">
                      {build.tag === 'local' ? 'local build' : shortTag(build.tag)}
                    </span>
                    <span className="text-dim">· {BACKEND[cur.backend]}</span>
                  </>
                ) : (
                  <span className="text-warn">No llama.cpp installed yet</span>
                )}
              </span>

              {primaryGpu && (
                <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-line bg-card px-2 py-1 text-caption text-muted">
                  <Cpu size={13} className="shrink-0 text-dim" aria-hidden="true" />
                  <span className="truncate" translate="no">
                    {primaryGpu.name} ({Math.round(primaryGpu.totalMiB / 1024)}&nbsp;GB)
                  </span>
                </span>
              )}

              {update && (
                <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-warn/35 bg-warn/10 px-2 py-1 text-caption text-warn">
                  Update available ({shortTag(update.tag)})
                </span>
              )}
            </div>

            <Button size="sm" variant={build ? 'outline' : 'primary'} icon={<GearSix size={13} />} onClick={() => openDialog('engine')}>
              {build ? 'Manage engines' : 'Install llama.cpp'}
            </Button>
          </section>

          {/* Three-column Local Workbench: roster | config | live logs */}
          <div className="grid grid-cols-[260px_minmax(0,1.2fr)_minmax(340px,0.85fr)] items-start gap-4 max-[1240px]:grid-cols-[260px_minmax(0,1fr)] max-[920px]:grid-cols-1">
            {/* Left local model roster */}
            <aside aria-label="Local models on this PC" className="overflow-hidden rounded-[12px] border border-line bg-panel">
              <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
                <h2 className="text-ui font-semibold text-fg">On this PC</h2>
                <span className="text-caption tabular-nums text-dim">
                  {runningCount > 0 ? `${runningCount} running` : `${runners?.length ?? 0} models`}
                </span>
              </div>

              {runners === null ? (
                <div className="flex items-center justify-center gap-2 py-10 text-caption text-dim">
                  <Spinner size={14} /> Loading local models…
                </div>
              ) : (
                <ul className="grid gap-1 p-1.5" aria-label="Local models">
                  {runners.map((r) => {
                    const st = statuses[r.id] ?? stopped(r.id)
                    const dl = active(progress[progressKey('model', r.id)])
                    const isSelected = selectedRunner?.id === r.id
                    const isLive = live(st)
                    const dot = dl
                      ? 'bg-info'
                      : st.state === 'running'
                        ? 'bg-ok'
                        : st.state === 'starting'
                          ? 'bg-warn animate-pulse motion-reduce:animate-none'
                          : st.state === 'error'
                            ? 'bg-danger'
                            : !r.modelPath
                              ? 'bg-warn'
                              : 'bg-line-strong'

                    const pill = dl ? (
                      <span className="rounded-[5px] border border-crimson-line bg-crimson-soft px-1.5 py-px font-mono text-micro tabular-nums text-crimson-text">
                        {dl.total ? `${Math.floor((dl.received / dl.total) * 100)}%` : '…'}
                      </span>
                    ) : st.state === 'running' && st.lastTokensPerSecond !== undefined ? (
                      <span className="rounded-[5px] border border-ok/30 bg-ok/10 px-1.5 py-px font-mono text-micro tabular-nums text-ok">
                        {st.lastTokensPerSecond.toFixed(1)} t/s
                      </span>
                    ) : isLive ? (
                      <span className="rounded-[5px] border border-ok/30 bg-ok/10 px-1.5 py-px font-mono text-micro text-ok">
                        {st.state === 'starting' ? 'Starting' : 'Running'}
                      </span>
                    ) : !r.modelPath && r.builtin ? (
                      <span className="rounded-[5px] border border-crimson-line bg-crimson-soft px-1.5 py-px text-micro font-medium text-crimson-text">
                        Download
                      </span>
                    ) : (
                      <span className="rounded-[5px] border border-line bg-card px-1.5 py-px font-mono text-micro text-dim">
                        {r.source?.quant ?? 'GGUF'}
                      </span>
                    )

                    const statusLine = dl
                      ? 'Downloading…'
                      : st.state === 'running'
                        ? `Running · ${r.source?.quant ?? 'GGUF'}`
                        : st.state === 'starting'
                          ? 'Starting…'
                          : st.state === 'error'
                            ? 'Stopped with an error'
                            : !r.modelPath
                              ? 'Not downloaded'
                              : `Stopped · ${r.source?.quant ?? 'GGUF'}`

                    return (
                      <li key={r.id}>
                        <button
                          type="button"
                          aria-current={isSelected ? 'true' : undefined}
                          onClick={() => select(`r:${r.id}`)}
                          className={clsx(
                            'grid w-full gap-1 rounded-[9px] border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                            isSelected ? 'border-line-strong bg-elev-2' : 'border-transparent hover:bg-elev'
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span aria-hidden="true" className={clsx('h-[7px] w-[7px] shrink-0 rounded-full', dot)} />
                            <span className="min-w-0 flex-1 truncate text-ui font-semibold text-fg" translate="no">
                              {r.name}
                            </span>
                            {pill}
                          </span>
                          <span className="flex min-w-0 items-center justify-between gap-2 pl-[15px] text-caption text-dim">
                            <span className="truncate">{statusLine}</span>
                            <span className="shrink-0 font-mono tabular-nums">{tokens(r.contextSize)}</span>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}

              <div className="grid gap-1.5 border-t border-line bg-card p-2.5">
                <Button size="sm" variant="outline" className="w-full" onClick={() => openDialog('addLocal')}>
                  Browse models
                </Button>
                <Button size="sm" variant="ghost" className="w-full" onClick={() => openDialog('addLocal', { fromDisk: true })}>
                  Import models
                </Button>
              </div>
            </aside>

            {/* Center inline workbench */}
            <div className="min-w-0">
              {selectedRunner ? (
                <Workbench
                  key={selectedRunner.id}
                  runner={selectedRunner}
                  status={statuses[selectedRunner.id] ?? stopped(selectedRunner.id)}
                  download={active(progress[progressKey('model', selectedRunner.id)])}
                />
              ) : (
                <div className="rounded-[12px] border border-line bg-panel p-8 text-center text-ui text-dim">
                  Select a local model or click <strong className="text-fg">Add local model</strong> to get started.
                </div>
              )}
            </div>

            {/* Right live logs pane */}
            {selectedRunner && (
              <aside aria-label="Server log" className="min-w-0 min-[1240px]:sticky min-[1240px]:top-0 max-[1240px]:col-span-full">
                <LogCard id={selectedRunner.id} tall />
              </aside>
            )}
          </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function Workbench({
  runner,
  status,
  download
}: {
  runner: Runner
  status: RunnerStatus
  download: ReturnType<typeof active>
}) {
  const hardware = useLocal((s) => s.hardware)
  const setPage = useApp((s) => s.setPage)
  const loadProviders = useApp((s) => s.loadProviders)
  const openDialog = useModelsUi((s) => s.open)

  const [tab, setTab] = useState<SubTab>('performance')
  const [draft, setDraft] = useState<DraftConfig>(() => draftFromRunner(runner))
  const [meta, setMeta] = useState<ModelMeta | null>(null)
  const [dlInfo, setDlInfo] = useState<ModelDownloadInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [downloadingNow, setDownloadingNow] = useState(false)
  const [saving, setSaving] = useState(false)

  // Sync draft when runner changes from main process (e.g. download finished or preset applied)
  useEffect(() => {
    setDraft(draftFromRunner(runner))
  }, [runner])

  useEffect(() => {
    setMeta(null)
    if (runner.modelPath) void api.runs.modelMeta(runner.id).then(setMeta, () => undefined)
  }, [runner.id, runner.modelPath, runner.mmprojPath])

  useEffect(() => {
    setDlInfo(null)
    if (!runner.modelPath && runner.builtin) {
      void api.runs.modelDownloadInfo(runner.id).then(setDlInfo, () => undefined)
    }
  }, [runner.id, runner.modelPath, runner.builtin])

  const builtinMeta = runner.builtin ? BUILTIN_META[runner.builtin] : null
  const isRunning = status.state === 'running'
  const isLive = live(status)
  const ready = !!runner.serverPath && !!runner.modelPath
  const dirty = isDraftDirty(runner, draft)

  // Live segmented VRAM calculation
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
    return { weightsGB, visionGB, kvGB, bufGB, totalGB, capGB, gpuTotalGB, ramTotalGB, onGpu, fits, spillGB }
  }, [meta, hardware, builtinMeta, draft, runner.modelPath])

  const mtpOn = hasFlag(draft.extraArgs, /--spec-type\s+draft-mtp\b/i)
  const engramOn = hasFlag(draft.extraArgs, /--lazy-mode\s+on\b/i)
  const reasoningPreserveOn = hasFlag(draft.extraArgs, /--reasoning-preserve\b/i)
  const showMtpControl = !!builtinMeta?.supportsMtp || mtpOn
  const showEngramControl = (builtinMeta?.engramOffloadGB ?? 0) > 0 || engramOn

  const builtinLevels = runner.builtin ? RUNNER_LEVELS[runner.builtin] : undefined
  const reasoningChoices: { value: RunnerReasoning; label: string }[] = builtinLevels
    ? builtinLevels.map((l) => ({ value: l, label: l === 'xhigh' ? 'Max (xhigh)' : l[0].toUpperCase() + l.slice(1) }))
    : [
        { value: 'default', label: 'Default' },
        { value: 'off', label: 'Off' },
        ...REASONING_LEVELS.map((l) => ({ value: l, label: l === 'xhigh' ? 'Max' : l[0].toUpperCase() + l.slice(1) }))
      ]

  const patchDraft = (p: Partial<DraftConfig>) => setDraft((cur) => ({ ...cur, ...p }))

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
    try {
      localStorage.setItem('cloth.chat', s.id)
    } catch {
      /* storage unavailable */
    }
    setPage('chat')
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
      useApp.getState().toast(`${bad ? bad[0] : 'GPU layers'} must be a valid number`, 'error')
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
    setSaving(true)
    const updated = await attempt(() => api.runs.applyPreset(runner.id), `Applied optimized ${builtinMeta?.presetFile ?? 'llama.cpp'} preset`)
    if (updated) useLocal.getState().replace(updated)
    setSaving(false)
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

  const scale = Math.max(vram.capGB || 16, vram.totalGB || 1)
  const wPct = (vram.weightsGB / scale) * 100
  const visPct = (vram.visionGB / scale) * 100
  const kvPct = (vram.kvGB / scale) * 100
  const bufPct = (vram.bufGB / scale) * 100

  return (
    <section aria-label={`${runner.name} configuration`} className="overflow-hidden rounded-[12px] border border-line bg-panel">
      {/* Workbench Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-[18px] font-semibold tracking-tight text-fg [text-wrap:balance]" translate="no">
              {runner.name}
            </h2>
            {download ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-crimson-line bg-crimson-soft px-2.5 py-0.5 text-caption font-medium text-crimson-text">
                <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-info" />
                Downloading {download.total ? `${Math.floor((download.received / download.total) * 100)}%` : '…'}
              </span>
            ) : isRunning ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-ok/30 bg-ok/10 px-2.5 py-0.5 text-caption font-medium text-ok">
                <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-ok" />
                Running
                {status.lastTokensPerSecond !== undefined && (
                  <span className="font-mono tabular-nums">· {status.lastTokensPerSecond.toFixed(1)} tok/s</span>
                )}
              </span>
            ) : status.state === 'starting' ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-warn/35 bg-warn/10 px-2.5 py-0.5 text-caption font-medium text-warn">
                <Spinner size={11} className="text-warn" /> Starting…
              </span>
            ) : status.state === 'error' ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-danger-line bg-danger-soft px-2.5 py-0.5 text-caption font-medium text-danger-hi">
                <Warning size={12} aria-hidden="true" /> Stopped with an error
              </span>
            ) : !runner.modelPath ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-crimson-line bg-crimson-soft px-2.5 py-0.5 text-caption font-medium text-crimson-text">
                <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-warn" />
                {runner.builtin ? 'Ready to download' : 'No model file yet'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-elev px-2.5 py-0.5 text-caption font-medium text-muted">
                <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-line-strong" />
                Stopped
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-caption text-dim">
            {runner.source?.repo && (
              <span className="font-mono" translate="no">
                {runner.source.repo}
              </span>
            )}
            {builtinMeta && (
              <span>
                Preset:{' '}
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
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!runner.modelPath && runner.builtin ? (
            download ? (
              <Button variant="outline" onClick={() => void attempt(() => api.runs.cancelDownload(runner.id))}>
                Cancel download
              </Button>
            ) : (
              <Button variant="primary" icon={<DownloadSimple size={14} />} loading={downloadingNow} onClick={() => void startDownload()}>
                Download now
              </Button>
            )
          ) : !runner.serverPath ? (
            <Button variant="primary" onClick={() => openDialog('engine')}>
              Install llama.cpp
            </Button>
          ) : isLive ? (
            <>
              {isRunning && runner.useInChats && (
                <Button variant="outline" icon={<ChatCircleDots size={14} />} onClick={() => void openChat()}>
                  Open chat
                </Button>
              )}
              <Button icon={<Stop size={14} />} loading={busy} onClick={() => void toggleStartStop()}>
                Stop
              </Button>
            </>
          ) : (
            <Button variant="primary" icon={<Play size={14} />} loading={busy} disabled={!ready} onClick={() => void toggleStartStop()}>
              Start
            </Button>
          )}
        </div>
      </div>

      {/* Inline error banner */}
      {status.state === 'error' && status.error && (
        <div role="alert" className="mx-5 mt-4 flex items-start gap-2 rounded-[10px] border border-danger-line bg-danger-soft px-3.5 py-2.5 text-caption text-danger-hi">
          <Warning size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="selectable whitespace-pre-wrap break-words">{status.error}</span>
        </div>
      )}

      {/* Downloadable preset banner (never bundles weights — shows Download now) */}
      {!runner.modelPath && (
        <div className="mx-5 mt-4 grid gap-3 rounded-[10px] border border-crimson-line bg-crimson-soft/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-ui font-semibold text-fg">
                {runner.builtin ? 'Weights are downloaded on demand' : 'Model file not set yet'}
              </div>
              <p className="mt-0.5 text-caption text-muted">
                {runner.builtin && builtinMeta ? (
                  <>
                    Cloth packages the optimized <span className="font-mono text-fg" translate="no">{builtinMeta.presetFile}</span> config without bundling multi-GB weights ({builtinMeta.estSpeed}).
                  </>
                ) : (
                  'Choose an existing .gguf file under Performance › Advanced, or add a model from Hugging Face.'
                )}
              </p>
            </div>
            {runner.builtin && !download && (
              <Button size="sm" variant="primary" icon={<DownloadSimple size={13} />} loading={downloadingNow} onClick={() => void startDownload()}>
                Download now
              </Button>
            )}
          </div>

          {download ? (
            <ProgressBar
              p={download}
              label={runner.source ? `${runner.source.quant} from ${runner.source.repo}` : runner.name}
              onCancel={() => void attempt(() => api.runs.cancelDownload(runner.id))}
            />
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

      {/* Centerpiece: Live Segmented VRAM Allocation Meter */}
      <div className="mx-5 mt-4 grid gap-2.5 rounded-[10px] border border-line bg-card px-4 py-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-ui font-medium text-fg">
            Memory estimate ·{' '}
            <span className="font-mono tabular-nums">
              {vram.totalGB.toFixed(1)}
              {vram.capGB > 0 ? ` / ${vram.capGB.toFixed(0)} GB` : ' GB'}
            </span>{' '}
            <span className="text-dim">{vram.onGpu ? 'GPU VRAM' : 'system RAM'}</span>
          </span>
          {vram.capGB > 0 && (
            <span className={clsx('text-caption font-medium tabular-nums', vram.fits ? 'text-ok' : 'text-warn')}>
              {vram.fits
                ? `Fits 100% ${vram.onGpu ? `on ${hardware?.gpus[0]?.name ?? 'GPU'}` : 'in memory'} (${Math.max(0, vram.capGB - vram.totalGB).toFixed(1)} GB free)`
                : vram.onGpu
                  ? `Spills ~${vram.spillGB.toFixed(1)} GB into ${Math.round(vram.ramTotalGB)} GB system RAM`
                  : 'Exceeds available system memory'}
            </span>
          )}
        </div>

        <div
          className="flex h-2.5 gap-0.5 overflow-hidden rounded-full border border-line bg-elev-2 p-px"
          role="meter"
          aria-label="Estimated memory usage"
          aria-valuemin={0}
          aria-valuemax={Math.round(vram.capGB || 16)}
          aria-valuenow={Number(Math.min(vram.capGB || 16, vram.totalGB).toFixed(1))}
        >
          <div className="h-full rounded-full bg-crimson transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${wPct.toFixed(1)}%` }} title={`Weights: ${vram.weightsGB.toFixed(2)} GB`} />
          {vram.visionGB > 0 && (
            <div className="h-full rounded-full bg-series-7 transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${visPct.toFixed(1)}%` }} title={`Vision projector: ${vram.visionGB.toFixed(2)} GB`} />
          )}
          <div className="h-full rounded-full bg-info transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${kvPct.toFixed(1)}%` }} title={`KV cache: ${vram.kvGB.toFixed(2)} GB`} />
          <div className="h-full rounded-full bg-dim transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${bufPct.toFixed(1)}%` }} title={`Working buffers: ${vram.bufGB.toFixed(2)} GB`} />
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption tabular-nums text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-crimson" />
            Weights {vram.weightsGB.toFixed(2)}&nbsp;GB
          </span>
          {vram.visionGB > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-series-7" />
              Vision {vram.visionGB.toFixed(2)}&nbsp;GB
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-info" />
            KV ({draft.kvQuant.toUpperCase()} × {draft.parallel}) {vram.kvGB.toFixed(2)}&nbsp;GB
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-dim" />
            Buffers {vram.bufGB.toFixed(2)}&nbsp;GB
          </span>
          {builtinMeta && builtinMeta.engramOffloadGB > 0 && (
            <span className="text-dim">
              + {builtinMeta.engramOffloadGB.toFixed(1)}&nbsp;GB Engram {engramOn ? 'lazy on RAM/SSD' : 'resident in RAM'}
            </span>
          )}
        </div>
      </div>

      {/* Sub-tabs */}
      <div role="tablist" aria-label="Model configuration sections" className="mt-4 flex items-center gap-1 border-b border-line px-5">
        {(
          [
            { id: 'performance', label: 'Performance' },
            { id: 'sampling', label: 'Sampling & reasoning' }
          ] as { id: SubTab; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={clsx(
              'relative px-3 pb-2.5 pt-2 text-ui font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
              tab === t.id ? 'text-fg' : 'text-muted hover:text-fg'
            )}
          >
            {t.label}
            {tab === t.id && <span aria-hidden="true" className="absolute inset-x-2.5 -bottom-px h-0.5 rounded-t bg-crimson" />}
          </button>
        ))}
      </div>

      {/* Tab Body */}
      {tab === 'performance' && (
        <div className="grid gap-4 p-5">
          <div className="rounded-[10px] border border-line bg-card px-3.5 py-3">
            <ContextSlider
              id={`local-ctx-${runner.id}`}
              label="Context window"
              value={draft.contextSize}
              saved={runner.contextSize}
              max={meta?.trainedContext ?? null}
              onDraft={(n) => patchDraft({ contextSize: n })}
              onCommit={(n) => patchDraft({ contextSize: n })}
            >
              <p className="text-caption text-dim">
                Longer context grows the KV cache above. With Q8_0 KV cache enabled, 32K–64K fits comfortably on 16&nbsp;GB GPUs.
              </p>
            </ContextSlider>
          </div>

          <div className="grid grid-cols-2 gap-x-5 gap-y-4 max-[680px]:grid-cols-1">
            <div className="grid content-start gap-1.5">
              <span className="text-ui font-medium text-fg">KV cache quantization</span>
              <div className="inline-flex w-fit rounded-[8px] border border-line bg-card p-0.5" role="group" aria-label="KV cache quantization">
                {(['f16', 'q8_0', 'q4_0'] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    aria-pressed={draft.kvQuant === q}
                    onClick={() => patchDraft({ kvQuant: q })}
                    className={clsx(
                      'h-7 rounded-[6px] px-2.5 font-mono text-caption font-medium uppercase transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                      draft.kvQuant === q ? 'bg-elev-2 text-fg' : 'text-muted hover:text-fg'
                    )}
                  >
                    {q}
                  </button>
                ))}
              </div>
              <span className="text-caption text-dim">Q8_0 halves KV memory and increases tok/s with near-lossless accuracy.</span>
            </div>

            <div className="grid content-start gap-1.5">
              <span className="text-ui font-medium text-fg">
                Parallel slots (<span className="font-mono">-np</span>)
              </span>
              <div className="inline-flex w-fit rounded-[8px] border border-line bg-card p-0.5" role="group" aria-label="Parallel server slots">
                {[1, 2, 4].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={draft.parallel === n}
                    onClick={() => patchDraft({ parallel: n })}
                    className={clsx(
                      'h-7 rounded-[6px] px-2.5 text-caption font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                      draft.parallel === n ? 'bg-elev-2 text-fg' : 'text-muted hover:text-fg'
                    )}
                  >
                    {n} {n === 1 ? 'slot' : 'slots'}
                  </button>
                ))}
              </div>
              <span className="text-caption text-dim">1 slot prevents llama-server’s default 4× KV cache allocation.</span>
            </div>

            <div className="grid content-start gap-1.5">
              <span className="text-ui font-medium text-fg">GPU device</span>
              <Devices runner={{ ...runner, device: draft.device }} locked={false} onSelect={(device) => patchDraft({ device })} />
              <span className="text-caption text-dim">Pinning your discrete GPU prevents spilling onto integrated graphics.</span>
            </div>

            <label className="grid content-start gap-1.5">
              <span className="text-ui font-medium text-fg">KV prefix cache reuse</span>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                step={64}
                className="font-mono tabular-nums"
                value={draft.cacheReuse}
                placeholder="256…"
                onChange={(e) => patchDraft({ cacheReuse: e.target.value })}
              />
              <span className="text-caption text-dim">Reuses shared prompt prefixes across multi-turn chats for faster first token.</span>
            </label>
          </div>

          {/* Key performance switches */}
          <div className="grid gap-2.5">
            <div className="flex items-center justify-between gap-4 rounded-[10px] border border-line bg-card px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-ui font-medium text-fg">
                  FlashAttention (<span className="font-mono">-fa on</span>)
                </div>
                <div className="text-caption text-dim">Required for quantized KV cache and faster long-context attention on ROCm, CUDA, and Metal.</div>
              </div>
              <Switch checked={draft.flashAttention} onChange={(v) => patchDraft({ flashAttention: v })} ariaLabel="FlashAttention" />
            </div>

            {showMtpControl && (
              <div className="flex items-center justify-between gap-4 rounded-[10px] border border-line bg-card px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="text-ui font-medium text-fg">
                    Multi-Token Prediction drafting (<span className="font-mono">draft-mtp</span>)
                  </div>
                  <div className="text-caption text-dim">
                    Uses the embedded MTP draft head with probabilistic sampling for lossless 1.5–1.8× faster decode (auto-skipped on non-MTP GGUFs).
                  </div>
                </div>
                <Switch
                  checked={mtpOn}
                  onChange={(on) =>
                    patchDraft({
                      extraArgs: toggleExtraFlags(
                        draft.extraArgs,
                        on,
                        [/--spec-type\s+\S+/gi, /--spec-draft-(?:n-min|n-max|p-min|sampling)\s+\S+/gi],
                        MTP_FLAGS
                      )
                    })
                  }
                  ariaLabel="Multi-Token Prediction drafting"
                />
              </div>
            )}

            {showEngramControl && (
              <div className="flex items-center justify-between gap-4 rounded-[10px] border border-line bg-card px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="text-ui font-medium text-fg">
                    Lazy Engram CPU/SSD offload (<span className="font-mono">--lazy-mode on</span>)
                  </div>
                  <div className="text-caption text-dim">
                    Streams Qwen 4’s Per-Layer N-Gram table from RAM/SSD instead of crowding GPU VRAM.
                  </div>
                </div>
                <Switch
                  checked={engramOn}
                  onChange={(on) =>
                    patchDraft({
                      extraArgs: toggleExtraFlags(
                        draft.extraArgs,
                        on,
                        [/--load-mode\s+\S+/gi, /--lazy-mode\s+\S+/gi, /-ot\s+per_layer_token_embd=\S+/gi],
                        ENGRAM_FLAGS
                      )
                    })
                  }
                  ariaLabel="Lazy Engram offload"
                />
              </div>
            )}
          </div>

          {/* Progressive disclosure: Advanced overrides */}
          <details className="group border-t border-line pt-3">
            <summary className="flex cursor-pointer list-none items-center gap-2 py-1 text-ui font-medium text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
              <CaretRight size={13} className="transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
              Advanced runtime overrides (GPU layers, batch size, files, port, extra flags)
            </summary>
            <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-3.5 max-[680px]:grid-cols-1">
              <label className="grid content-start gap-1">
                <span className="text-caption font-medium text-muted">GPU layers (-ngl)</span>
                <Input type="number" inputMode="numeric" className="font-mono tabular-nums" value={draft.gpuLayers} placeholder="99…" onChange={(e) => patchDraft({ gpuLayers: e.target.value })} />
              </label>
              <label className="grid content-start gap-1">
                <span className="text-caption font-medium text-muted">Local port (127.0.0.1)</span>
                <Input type="number" inputMode="numeric" className="font-mono tabular-nums" value={draft.port} placeholder="8090…" onChange={(e) => patchDraft({ port: e.target.value })} />
              </label>
              <label className="grid content-start gap-1">
                <span className="text-caption font-medium text-muted">Batch size (-b)</span>
                <Input type="number" inputMode="numeric" className="font-mono tabular-nums" value={draft.batchSize} placeholder="2048…" onChange={(e) => patchDraft({ batchSize: e.target.value })} />
              </label>
              <label className="grid content-start gap-1">
                <span className="text-caption font-medium text-muted">CPU threads (-t)</span>
                <Input type="number" inputMode="numeric" className="font-mono tabular-nums" value={draft.threads} placeholder="Auto…" onChange={(e) => patchDraft({ threads: e.target.value })} />
              </label>
              <label className="grid content-start gap-1">
                <span className="text-caption font-medium text-muted">Idle unload (minutes)</span>
                <Input type="number" inputMode="numeric" min={0} className="font-mono tabular-nums" value={draft.idleMinutes} placeholder="Never…" onChange={(e) => patchDraft({ idleMinutes: e.target.value })} />
              </label>
              <div className="flex items-center justify-between gap-3 rounded-[8px] border border-line bg-card px-3 py-2">
                <span className="text-caption font-medium text-muted">Show in chat model picker</span>
                <Switch checked={draft.useInChats} onChange={(v) => patchDraft({ useInChats: v })} ariaLabel="Show in chat model picker" />
              </div>
              <div className="col-span-full grid gap-1.5">
                <span className="text-caption font-medium text-muted">Model file (.gguf)</span>
                <PathRow value={draft.modelPath} locked={false} onChoose={() => void pickFile('modelPath')} />
              </div>
              <div className="col-span-full grid gap-1.5">
                <span className="text-caption font-medium text-muted">Vision projector (mmproj .gguf)</span>
                <PathRow value={draft.mmprojPath} locked={false} onChoose={() => void pickFile('mmprojPath')} onClear={() => patchDraft({ mmprojPath: null })} />
              </div>
              <label className="col-span-full grid gap-1">
                <span className="text-caption font-medium text-muted">Extra llama-server arguments</span>
                <Input
                  spellCheck={false}
                  autoComplete="off"
                  className="font-mono"
                  value={draft.extraArgs}
                  placeholder="--jinja --reasoning-preserve…"
                  onChange={(e) => patchDraft({ extraArgs: e.target.value })}
                />
              </label>
            </div>
          </details>
        </div>
      )}

      {tab === 'sampling' && (
        <div className="grid gap-4 p-5">
          <div className="grid gap-1.5">
            <span className="text-ui font-medium text-fg">Reasoning effort</span>
            <div className="inline-flex w-fit flex-wrap rounded-[8px] border border-line bg-card p-0.5" role="group" aria-label="Reasoning effort">
              {reasoningChoices.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={draft.reasoning === opt.value}
                  onClick={() => patchDraft({ reasoning: opt.value })}
                  className={clsx(
                    'h-7 rounded-[6px] px-2.5 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                    draft.reasoning === opt.value ? 'bg-elev-2 text-fg' : 'text-muted hover:text-fg'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="text-caption text-dim">
              {builtinLevels
                ? 'This model’s chat template accepts low, medium, and xhigh effort levels.'
                : 'Controls thinking mode or reasoning effort sent to llama-server.'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-[10px] border border-line bg-card px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-ui font-medium text-fg">
                Preserve reasoning trace (<span className="font-mono">--reasoning-preserve</span>)
              </div>
              <div className="text-caption text-dim">Keeps prior thinking context across multi-turn coding and tool-calling steps.</div>
            </div>
            <Switch
              checked={reasoningPreserveOn}
              onChange={(on) =>
                patchDraft({
                  extraArgs: toggleExtraFlags(draft.extraArgs, on, [/--reasoning-preserve\b/gi], '--reasoning-preserve')
                })
              }
              ariaLabel="Preserve reasoning trace"
            />
          </div>

          <div className="grid grid-cols-2 gap-x-5 gap-y-4 max-[680px]:grid-cols-1">
            <label className="grid content-start gap-1.5">
              <span className="text-ui font-medium text-fg">Temperature</span>
              <Input type="number" step="0.05" inputMode="decimal" className="font-mono tabular-nums" value={draft.temp} placeholder="1.0…" onChange={(e) => patchDraft({ temp: e.target.value })} />
              <span className="text-caption text-dim">Recommended: 1.0 for thinking mode, 0.7 for non-thinking chat.</span>
            </label>

            <label className="grid content-start gap-1.5">
              <span className="text-ui font-medium text-fg">
                Min-P (<span className="font-mono">--min-p</span>)
              </span>
              <Input type="number" step="0.01" inputMode="decimal" className="font-mono tabular-nums" value={draft.minP} placeholder="0…" onChange={(e) => patchDraft({ minP: e.target.value })} />
              <span className={clsx('text-caption', runner.builtin && draft.minP.trim() !== '' && Number(draft.minP) > 0 ? 'text-warn' : 'text-dim')}>
                {runner.builtin
                  ? 'Keep at 0 for Bonsai and Qwen 4 reasoning (overrides llama.cpp’s 0.05 default).'
                  : 'Filters low-probability tail tokens.'}
              </span>
            </label>

            <label className="grid content-start gap-1.5">
              <span className="text-ui font-medium text-fg">Top-P</span>
              <Input type="number" step="0.01" inputMode="decimal" className="font-mono tabular-nums" value={draft.topP} placeholder="0.95…" onChange={(e) => patchDraft({ topP: e.target.value })} />
            </label>

            <label className="grid content-start gap-1.5">
              <span className="text-ui font-medium text-fg">Top-K</span>
              <Input type="number" step="1" inputMode="numeric" className="font-mono tabular-nums" value={draft.topK} placeholder="20…" onChange={(e) => patchDraft({ topK: e.target.value })} />
            </label>

            <label className="grid content-start gap-1.5">
              <span className="text-ui font-medium text-fg">Reasoning token budget</span>
              <Input
                type="number"
                step="512"
                inputMode="numeric"
                className="font-mono tabular-nums"
                value={draft.reasoningBudget}
                disabled={draft.reasoning === 'off'}
                placeholder="Unlimited…"
                onChange={(e) => patchDraft({ reasoningBudget: e.target.value })}
              />
              <span className="text-caption text-dim">Leave blank for unrestricted thinking.</span>
            </label>
          </div>
        </div>
      )}

      {/* Save / Preset Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-card px-5 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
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
              Delete model
            </Button>
          )}
          <span className={clsx('text-caption', dirty ? 'text-warn' : 'text-dim')} aria-live="polite">
            {dirty ? (isLive ? 'Unsaved changes — restart to apply' : 'Unsaved changes') : 'All settings saved'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {dirty && (
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(draftFromRunner(runner))}>
              Discard
            </Button>
          )}
          <Button size="sm" variant="primary" loading={saving} disabled={!dirty} onClick={() => void saveChanges()}>
            {isLive ? 'Save and restart' : 'Save changes'}
          </Button>
        </div>
      </div>
    </section>
  )
}
