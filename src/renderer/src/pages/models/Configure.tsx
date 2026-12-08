import { useEffect, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import type { ModelMeta, Runner, RunnerPatch, RunnerReasoning } from '@shared/types'
import { RUNNER_LEVELS } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Modal, Switch } from '@/components/ui'
import { ContextSlider } from '@/components/ContextSlider'
import { BACKEND, engineStatus, shortTag, tagLabel } from '../run/Engine'
import { usage as memoryOf } from '../run/RunnerView'
import { Devices, GB, live, message, tokens } from '../run/shared'
import { useLocal } from './local'
import { useModelsUi } from './ui'

/** A number box's text: blank for unset. */
const numText = (n: number | undefined | null) => (n === undefined || n === null ? '' : String(n))
/** Blank → undefined, a number → it, anything else → NaN (refused). */
const parseNum = (s: string) => (s.trim() === '' ? undefined : Number(s))

/**
 * How llama.cpp runs one local model: context (a slider, with the memory it needs and whether it fits on the
 * GPU), thinking, and llama-server's other options. Saving restarts it when it's running.
 */
export function ConfigureDialog({ runner, open, onClose }: { runner: Runner; open: boolean; onClose(): void }) {
  const hardware = useLocal((s) => s.hardware)
  const engines = useLocal((s) => s.engines)
  const status = useLocal((s) => s.statuses[runner.id])
  const openDialog = useModelsUi((s) => s.open)
  const [meta, setMeta] = useState<ModelMeta | null>(null)
  const [context, setContext] = useState(runner.contextSize)
  const [reasoning, setReasoning] = useState<RunnerReasoning>(runner.reasoning)
  const [device, setDevice] = useState<string | null>(runner.device)
  const [f, setF] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setContext(runner.contextSize)
    setReasoning(runner.reasoning)
    setDevice(runner.device)
    setF({
      gpuLayers: runner.gpuLayers >= 99 ? '' : String(runner.gpuLayers),
      threads: numText(runner.threads),
      batch: numText(runner.batchSize),
      temp: numText(runner.sampling.temp),
      budget: numText(runner.reasoningBudget !== undefined && runner.reasoningBudget < 0 ? undefined : runner.reasoningBudget),
      port: String(runner.port),
      extra: runner.extraArgs
    })
    setMeta(null)
    if (runner.modelPath) void api.runs.modelMeta(runner.id).then(setMeta, () => undefined)
  }, [open, runner.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }))
  const gpuLayers = f.gpuLayers?.trim() ? Number(f.gpuLayers) : 99
  const draft: Runner = { ...runner, contextSize: context, gpuLayers: Number.isFinite(gpuLayers) ? gpuLayers : 99 }
  const mem = memoryOf(meta, hardware, draft, context)
  const fits = mem.gpu ? mem.total <= mem.cap * 0.95 : mem.total <= mem.cap
  const levels = runner.builtin ? RUNNER_LEVELS[runner.builtin] : undefined
  const canThink = !!(levels || meta?.reasoning || meta?.thinkingOff)
  const canTurnOff = !levels && !!(meta?.thinkingOff || meta?.reasoning === 'toggle')
  const thinking = reasoning !== 'off'
  const running = live(status ?? { id: runner.id, state: 'stopped' })
  const { build, cur } = engineStatus(engines)
  const onBuild = runner.serverPath && runner.serverPath === build?.path

  const save = async () => {
    const nums = { threads: parseNum(f.threads), batchSize: parseNum(f.batch), temp: parseNum(f.temp), reasoningBudget: parseNum(f.budget), port: parseNum(f.port) }
    const bad = Object.entries(nums).find(([, v]) => v !== undefined && !Number.isFinite(v))
    if (bad || !Number.isFinite(gpuLayers)) {
      useApp.getState().toast(`${bad ? bad[0] : 'GPU layers'} must be a number`, 'error')
      return
    }
    const sampling = { ...runner.sampling }
    if (nums.temp === undefined) delete sampling.temp
    else sampling.temp = nums.temp
    const patch: RunnerPatch = {
      contextSize: context,
      reasoning,
      device,
      gpuLayers,
      threads: nums.threads,
      batchSize: nums.batchSize,
      reasoningBudget: nums.reasoningBudget,
      sampling,
      extraArgs: f.extra ?? '',
      ...(nums.port ? { port: nums.port } : {})
    }
    setBusy(true)
    const r = await attempt(() => api.runs.update(runner.id, patch))
    if (r) {
      useLocal.getState().replace(r)
      if (running) {
        await api.runs.stop(r.id).catch(() => undefined)
        await api.runs.start(r.id).catch((err) => useApp.getState().toast(message(err), 'error'))
      }
      onClose()
    }
    setBusy(false)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={600}
      title={
        <span>
          Configure <span translate="no">{runner.alias || runner.name}</span>
          <span className="mt-0.5 block text-caption font-normal text-dim">How llama.cpp runs this model on this PC.</span>
        </span>
      }
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="text-caption text-dim">
            {onBuild && build && cur ? `Runs on llama.cpp ${tagLabel(shortTag(build.tag))}, ${BACKEND[cur.backend]}. ` : runner.serverPath ? 'Runs on your own llama-server. ' : 'No llama.cpp chosen yet. '}
            <button
              type="button"
              onClick={() => {
                onClose()
                openDialog('engine')
              }}
              className="rounded text-crimson-text underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              Change engine
            </button>
          </span>
          <span className="flex gap-2">
            {runner.builtin && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  const r = await attempt(() => api.runs.applyPreset(runner.id), 'Applied optimized llama.cpp preset')
                  if (r) {
                    useLocal.getState().replace(r)
                    setContext(r.contextSize)
                    setReasoning(r.reasoning)
                    setF((prev) => ({
                      ...prev,
                      gpuLayers: r.gpuLayers >= 99 ? '' : String(r.gpuLayers),
                      batch: numText(r.batchSize),
                      temp: numText(r.sampling.temp),
                      extra: r.extraArgs
                    }))
                  }
                  setBusy(false)
                }}
              >
                Apply optimized preset
              </Button>
            )}
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              {running ? 'Save and restart' : 'Save'}
            </Button>
          </span>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 mobile:grid-cols-1">
        <div className="col-span-full grid gap-2 rounded-[10px] border border-line bg-bg px-3.5 py-3">
          <ContextSlider id={`cfg-ctx-${runner.id}`} label="Context" value={context} saved={runner.contextSize} max={meta?.trainedContext ?? null} onDraft={setContext} onCommit={(n) => setContext(n)}>
            {meta && hardware ? (
              <div className="grid gap-1.5">
                <div className="flex justify-between gap-3 text-caption">
                  <span className="text-muted">Needs about {(mem.total / GB).toFixed(1)} GB</span>
                  <span className={fits ? 'text-ok' : 'text-warn'}>
                    {mem.gpu
                      ? fits
                        ? `Fits on the ${Math.round(mem.cap / GB)} GB GPU`
                        : 'Spills into system memory, slower'
                      : fits
                        ? 'Fits in system memory'
                        : 'More than this PC has'}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
                  <div className={clsx('h-full rounded-full', fits ? 'bg-ok' : 'bg-warn')} style={{ width: `${Math.min(100, (mem.total / mem.cap) * 100)}%` }} />
                </div>
                {meta.trainedContext && context > meta.trainedContext && <p className="text-caption text-warn">Longer than the {tokens(meta.trainedContext)} it was trained for: answers may fall apart.</p>}
                {!meta.kvBytesPerToken && <p className="text-caption text-dim">This model doesn't say how big its context cache is, so the estimate leaves it out.</p>}
              </div>
            ) : (
              <p className="text-caption text-dim">{runner.modelPath ? 'Reading the model…' : 'No model file yet.'}</p>
            )}
          </ContextSlider>
        </div>

        <div className="col-span-full flex items-center justify-between gap-3 py-0.5">
          <span>
            <span className="block text-ui">Thinking</span>
            <span className="mt-0.5 block text-caption text-dim">{canThink ? 'Lets the model reason before it answers.' : "This model's template has no thinking to turn on or off."}</span>
          </span>
          <Switch
            ariaLabel="Thinking"
            checked={canThink && thinking}
            disabled={!canThink || (!canTurnOff && thinking)}
            onChange={(on) => setReasoning(on ? (levels ? levels[levels.length - 1] : runner.reasoning !== 'off' ? runner.reasoning : 'default') : 'off')}
          />
        </div>

        <Num label="GPU layers" hint="Blank puts them all on the GPU. Fewer moves work to the CPU." value={f.gpuLayers ?? ''} placeholder="All" onChange={set('gpuLayers')} />
        <Num label="CPU threads" hint="Used for layers not on the GPU." value={f.threads ?? ''} placeholder="Auto" onChange={set('threads')} />
        <Num label="Batch size" hint="Larger is faster for long prompts." value={f.batch ?? ''} placeholder="2048" onChange={set('batch')} />
        <Num label="Temperature" hint="Default when a chat doesn't set one." value={f.temp ?? ''} placeholder="Model default" onChange={set('temp')} step="any" />
        <Num label="Reasoning budget" hint="Most tokens spent thinking per reply." value={f.budget ?? ''} placeholder="Unlimited" onChange={set('budget')} disabled={!canThink || !thinking} />
        <Num label="Port" hint="Local only, 127.0.0.1." value={f.port ?? ''} onChange={set('port')} />
        <Labelled label="GPU" hint="Which GPU llama.cpp uses." wide>
          <Devices runner={{ ...runner, device }} locked={false} onSelect={setDevice} />
        </Labelled>
        <Labelled label="Extra arguments" hint="Passed to llama-server as is." wide>
          <Input className="font-mono" spellCheck={false} value={f.extra ?? ''} onChange={set('extra')} placeholder="--flash-attn" />
        </Labelled>
      </div>
    </Modal>
  )
}

function Labelled({ label, hint, wide, children }: { label: string; hint: string; wide?: boolean; children: ReactNode }) {
  return (
    <label className={clsx('grid content-start gap-1.5 text-caption text-muted', wide && 'col-span-full')}>
      {label}
      {children}
      <span className="text-caption text-dim">{hint}</span>
    </label>
  )
}

function Num({ label, hint, ...rest }: { label: string; hint: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Labelled label={label} hint={hint}>
      <Input inputMode="decimal" className="font-mono disabled:opacity-50" {...rest} />
    </Labelled>
  )
}
