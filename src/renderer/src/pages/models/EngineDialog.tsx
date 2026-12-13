import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { ArrowSquareOut } from '@phosphor-icons/react'
import type { EngineBackend, EngineBuild, EngineFlavour, EnginesState } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Modal, Segmented, Switch } from '@/components/ui'
import { BACKEND, FLAVOUR, PLATFORM_BACKENDS, buildNumber, engineProgress, engineStatus, shortTag, tagLabel } from '../run/Engine'
import { ProgressBar, fileSize, live, message } from '../run/shared'
import { useLocal } from './local'
import { updateEngine } from './engineUpdates'
import { ago } from './rows'

const HINT: Record<EngineBackend, (gpu: string | null, recommended: boolean) => string> = {
  vulkan: (gpu, rec) => (rec && gpu ? `Recommended for your ${gpu}. Works without extra drivers.` : 'Works on most recent GPUs without extra drivers.'),
  rocm: (gpu, rec) => (rec && gpu ? `Recommended for your ${gpu}.` : 'Often faster on Radeon RX 7000. Needs the AMD HIP SDK.'),
  cuda: (gpu, rec) => (rec && gpu ? `Recommended for your ${gpu}.` : 'For NVIDIA GPUs.'),
  cpu: () => 'Slowest. Use when the GPU is busy or unsupported.',
  metal: () => 'Apple silicon and Mac GPUs.'
}

/**
 * Move every model that runs on one of Cloth's llama.cpp builds to `path`, and restart the running ones on it.
 * Models on your own llama-server keep it; Bonsai stays on a PrismML build.
 */
async function moveModels(path: string, flavour: EngineFlavour | null, engines: EnginesState): Promise<string[]> {
  const ours = new Set(engines.installed.map((b) => b.path))
  const { runners, statuses } = useLocal.getState()
  const restarted: string[] = []
  for (const r of runners ?? []) {
    if (r.serverPath === path || (r.serverPath && !ours.has(r.serverPath))) continue
    if (r.builtin && flavour !== 'prism') continue
    const was = live(statuses[r.id] ?? { id: r.id, state: 'stopped' })
    const next = await attempt(() => api.runs.update(r.id, { serverPath: path }))
    if (!next) continue
    useLocal.getState().replace(next)
    if (was) {
      await api.runs.stop(r.id).catch(() => undefined)
      await api.runs.start(r.id).catch((err) => useApp.getState().toast(`${r.name} didn't start again: ${message(err)}`, 'error'))
      restarted.push(r.name)
    }
  }
  return restarted
}

/** Which llama.cpp runs local models: update it, pick the build for this PC, switch or remove versions. */
export function EngineDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const engines = useLocal((s) => s.engines)
  const hardware = useLocal((s) => s.hardware)
  const progress = useLocal((s) => s.progress)
  const runners = useLocal((s) => s.runners)
  const setEngines = useLocal((s) => s.setEngines)
  const [flavour, setFlavour] = useState<EngineFlavour>('prism')
  const [backend, setBackend] = useState<EngineBackend>(PLATFORM_BACKENDS[0])
  const [checking, setChecking] = useState(false)
  const [own, setOwn] = useState('')

  useEffect(() => {
    if (!open || !engines) return
    setFlavour(engines.current?.flavour ?? 'prism')
    setBackend(engines.current?.backend ?? hardware?.recommendedBackend ?? PLATFORM_BACKENDS[0])
    // A path none of Cloth's builds have, shared by the models: your own llama-server.
    const ours = new Set(engines.installed.map((b) => b.path))
    const custom = [...new Set((runners ?? []).filter((r) => r.serverPath && !ours.has(r.serverPath)).map((r) => r.serverPath!))]
    setOwn(custom.length === 1 ? custom[0] : '')
    if (!engines.latest) void check(false)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const check = async (loud: boolean) => {
    setChecking(true)
    const e = loud ? await attempt(() => api.runs.checkEngines()) : await api.runs.checkEngines().catch(() => undefined)
    if (e) setEngines(e)
    setChecking(false)
  }

  if (!engines) return null
  const { cur, build, update } = engineStatus(engines)
  const latest = engines.latest?.[flavour]
  const offered = PLATFORM_BACKENDS.filter((b) => !latest || latest.sizes[b] !== undefined)
  const gpu = hardware?.gpus[0]?.name ?? null
  const downloading = engineProgress(progress, flavour)
  const curDownload = cur ? engineProgress(progress, cur.flavour) : null

  const builds = engines.installed.filter((b) => b.flavour === flavour && b.backend === backend).sort((a, b) => buildNumber(b.tag) - buildNumber(a.tag))
  const inUse = (b: EngineBuild) => b.path === build?.path
  const newest = builds[0]
  const offerLatest = latest && latest.sizes[backend] !== undefined && (!newest || newest.tag === 'local' || buildNumber(latest.tag) > buildNumber(newest.tag))

  const use = async (b: EngineBuild) => {
    const e = await attempt(() => api.runs.useEngine(b.flavour, b.backend))
    if (!e) return
    setEngines(e)
    const restarted = await moveModels(b.path, b.flavour, e)
    useApp.getState().toast(`Using llama.cpp ${tagLabel(b.tag)}, ${BACKEND[b.backend]}${restarted.length ? `. Restarted ${restarted.join(', ')}.` : '.'}`, 'ok')
  }
  const install = async () => {
    try {
      const e = await api.runs.installEngine(flavour, backend)
      setEngines(e)
      useApp.getState().toast(`llama.cpp ${latest ? shortTag(latest.tag) : ''} ${BACKEND[backend]} is installed and in use`, 'ok')
    } catch (err) {
      if (!/cancel|abort/i.test(message(err))) useApp.getState().toast(message(err), 'error')
    }
  }
  const remove = async (b: EngineBuild) => {
    const e = await attempt(() => api.runs.removeEngine(b.path))
    if (e) setEngines(e)
  }
  const useOwn = async () => {
    const path = own.trim()
    if (!path) return
    const restarted = await moveModels(path, null, engines)
    useApp.getState().toast(`Models use ${path} now${restarted.length ? `. Restarted ${restarted.join(', ')}.` : '.'}`, 'ok')
  }
  const serverFilters = window.cloth.platform === 'win32' ? [{ name: 'llama-server', extensions: ['exe'] }] : undefined

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={600}
      title={
        <span>
          llama.cpp engine
          <span className="mt-0.5 block text-caption font-normal text-dim">The program Cloth uses to run local models on this PC.</span>
        </span>
      }
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-caption text-dim">Switching restarts running models.</span>
          <Button onClick={onClose}>Done</Button>
        </div>
      }
    >
      <div className="grid gap-4">
        {curDownload ? (
          <div className="rounded-card border border-line bg-elev px-3.5 py-3">
            <ProgressBar p={curDownload} label={`Updating llama.cpp${update ? ` to ${shortTag(update.tag)}` : ''}`} onCancel={() => void attempt(() => api.runs.cancelDownload(curDownload.id))} />
          </div>
        ) : (
          update &&
          build && (
            <div className="flex flex-wrap items-center gap-3 rounded-card border border-warn/40 bg-warn/10 px-3.5 py-3">
              <span className="min-w-0 flex-1 text-ui">
                <span translate="no">{shortTag(update.tag)}</span> is available. You're on <span translate="no">{shortTag(build.tag)}</span>.
              </span>
              <Button variant="primary" onClick={() => void updateEngine()}>
                Update
              </Button>
            </div>
          )
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-ui font-semibold">Which llama.cpp</span>
          <Segmented value={flavour} onChange={setFlavour} items={(['prism', 'official'] as const).map((f) => ({ value: f, label: FLAVOUR[f].name, title: FLAVOUR[f].about }))} />
          <span className="text-caption text-dim">{FLAVOUR[flavour].about}</span>
        </div>

        <fieldset className="grid gap-1.5">
          <legend className="mb-2 text-ui font-semibold">Build</legend>
          {offered.map((b) => {
            const on = backend === b
            return (
              <label
                key={b}
                className={clsx(
                  'flex cursor-default items-start gap-2.5 rounded-card border px-3 py-2 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-crimson-line',
                  on ? 'border-crimson-line bg-crimson-soft/40' : 'border-line hover:bg-elev'
                )}
              >
                <input type="radio" name="engine-backend" checked={on} onChange={() => setBackend(b)} className="mt-1 accent-[var(--color-crimson)]" />
                <span className="min-w-0">
                  <span className="flex items-center gap-2 text-ui">
                    {BACKEND[b]}
                    {cur?.flavour === flavour && cur.backend === b && <span className="text-caption font-medium text-ok">In use</span>}
                  </span>
                  <span className="mt-0.5 block text-caption text-dim">{HINT[b](gpu, hardware?.recommendedBackend === b)}</span>
                </span>
              </label>
            )
          })}
        </fieldset>

        <div className="grid gap-2">
          <div className="flex items-center gap-2">
            <span className="flex-1 text-ui font-semibold">Versions</span>
            <Button size="sm" variant="ghost" loading={checking} onClick={() => void check(true)}>
              Check now
            </Button>
          </div>
          <ul className="divide-y divide-line rounded-card border border-line" aria-label="Versions">
            {offerLatest && latest && (
              <li className="flex flex-wrap items-center gap-2.5 px-3 py-2">
                <span className="w-[86px] font-mono text-caption" translate="no">
                  {shortTag(latest.tag)}
                </span>
                <span className="min-w-0 flex-1 text-caption text-dim">
                  Latest, released {ago(Date.parse(latest.publishedAt))}
                  {latest.sizes[backend] !== undefined && `, ${fileSize(latest.sizes[backend]!)}`}
                </span>
                <button type="button" onClick={() => void api.app.openExternal(latest.url)} aria-label={`Release notes for ${latest.tag}`} title="Release notes" className="grid h-7 w-7 place-items-center rounded-md text-dim hover:bg-elev-2 hover:text-fg">
                  <ArrowSquareOut size={13} />
                </button>
                {downloading ? (
                  <span className="text-caption tabular-nums text-dim">{downloading.state === 'extracting' ? 'Unpacking…' : `${downloading.total ? Math.floor((downloading.received / downloading.total) * 100) : 0}%`}</span>
                ) : (
                  <Button size="sm" variant="primary" onClick={() => void install()}>
                    Install
                  </Button>
                )}
              </li>
            )}
            {builds.map((b) => (
              <li key={b.path} className="flex flex-wrap items-center gap-2.5 px-3 py-2" title={b.path}>
                <span className="w-[86px] truncate font-mono text-caption" translate="no">
                  {b.tag === 'local' ? 'your own' : shortTag(b.tag)}
                </span>
                <span className="min-w-0 flex-1 text-caption text-dim">
                  {inUse(b) ? 'In use, installed' : 'Installed'} {ago(b.installedAt)}
                </span>
                {!inUse(b) && b.tag !== 'local' && (
                  <Button size="sm" variant="ghost" onClick={() => void remove(b)}>
                    Remove
                  </Button>
                )}
                <Button size="sm" disabled={inUse(b)} onClick={() => void use(b)}>
                  {inUse(b) ? 'In use' : 'Use'}
                </Button>
              </li>
            ))}
            {!offerLatest && !builds.length && (
              <li className="px-3 py-3 text-caption text-dim">{latest ? `No ${BACKEND[backend]} build in the latest release.` : checking ? 'Looking for builds…' : engines.checkError ? `Nothing installed, and the check failed: ${engines.checkError}.${/HTTP (403|429)/.test(engines.checkError) ? ' GitHub allows 60 checks an hour from one address, so try again later.' : ' Check your connection and try again.'}` : 'Nothing installed. Check now to see the latest build.'}</li>
            )}
          </ul>
          {engines.checkedAt && <p className="text-caption text-dim">Last checked {ago(engines.checkedAt)}.</p>}
        </div>

        <Switch checked={engines.autoCheck} onChange={(v) => void attempt(() => api.runs.setEngineAutoCheck(v)).then((e) => e && setEngines(e))} label="Check for new builds every week" />

        <label className="grid gap-1.5 text-caption text-dim">
          Use your own llama-server (optional)
          <div className="flex gap-2">
            <Input className="min-w-0 flex-1 font-mono" placeholder="Path to llama-server" spellCheck={false} value={own} onChange={(e) => setOwn(e.target.value)} />
            <Button onClick={() => void attempt(() => api.app.pickPaths({ title: 'Choose llama-server', filters: serverFilters })).then((p) => p?.[0] && setOwn(p[0]))}>Choose…</Button>
            <Button disabled={!own.trim()} onClick={() => void useOwn()}>
              Use for all models
            </Button>
          </div>
        </label>
      </div>
    </Modal>
  )
}
