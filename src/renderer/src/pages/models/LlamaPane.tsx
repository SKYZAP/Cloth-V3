import { warned } from '@shared/failures'
import { useState } from 'react'
import clsx from 'clsx'
import { ArrowSquareOut, Cpu } from '@phosphor-icons/react'
import type { EngineBackend, EngineBuild, EngineFlavour, EnginesState } from '@shared/types'
import { api } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Select, Switch, confirmAction } from '@/components/ui'
import { BACKEND, FLAVOUR, PLATFORM_BACKENDS, buildNumber, engineProgress, engineStatus, shortTag, tagLabel } from '../run/Engine'
import { ProgressBar, fileSize, live, message } from '../run/shared'
import { useLocal } from './local'
import { updateEngine } from './engineUpdates'
import { ago } from './rows'
import { RuntimeCard, RuntimeRow } from './runtime'

async function moveModels(path: string, flavour: EngineFlavour | null, engines: EnginesState, leaving: string | null = null): Promise<string[]> {
  const ours = new Set(engines.installed.map((b) => b.path))
  const { runners, statuses } = useLocal.getState()
  const restarted: string[] = []
  for (const r of runners ?? []) {
    if (r.serverPath === path || (r.serverPath && r.serverPath !== leaving && !ours.has(r.serverPath))) continue
    if (r.builtin && flavour !== 'prism') continue
    const was = live(statuses[r.id] ?? { id: r.id, state: 'stopped' })
    const next = await attempt(() => api.runs.update(r.id, { serverPath: path }))
    if (!next) continue
    useLocal.getState().replace(next)
    if (was) {
      await api.runs.stop(r.id).catch(warned('stopping the runner'))
      await api.runs.start(r.id).catch((err) => useApp.getState().toast(`${r.name} didn't start again: ${message(err)}`, 'error'))
      restarted.push(r.name)
    }
  }
  return restarted
}

export function LlamaPane() {
  const engines = useLocal((s) => s.engines)
  const hardware = useLocal((s) => s.hardware)
  const progress = useLocal((s) => s.progress)
  const runners = useLocal((s) => s.runners)
  const setEngines = useLocal((s) => s.setEngines)
  const [flavour, setFlavour] = useState<EngineFlavour>('prism')
  const [backend, setBackend] = useState<EngineBackend>(PLATFORM_BACKENDS[0])
  const [checking, setChecking] = useState(false)
  const [own, setOwn] = useState('')
  const [savedOwn, setSavedOwn] = useState('')

  useSyncEffect(() => {
    if (!engines) return
    setFlavour(engines.current?.flavour ?? 'prism')
    setBackend(engines.current?.backend ?? hardware?.recommendedBackend ?? PLATFORM_BACKENDS[0])
    const ours = new Set(engines.installed.map((b) => b.path))
    const custom = [...new Set((runners ?? []).filter((r) => r.serverPath && !ours.has(r.serverPath)).map((r) => r.serverPath!))]
    setOwn(custom.length === 1 ? custom[0] : '')
    setSavedOwn(custom.length === 1 ? custom[0] : '')
    if (!engines.latest) void check(false)
  }, [!engines])

  const check = async (loud: boolean) => {
    setChecking(true)
    const e = loud ? await attempt(() => api.runs.checkEngines()) : await api.runs.checkEngines().catch(warned('checking engines'))
    if (e) setEngines(e)
    setChecking(false)
  }

  if (!engines) return null
  const { cur, build, update } = engineStatus(engines)
  const latest = engines.latest?.[flavour]
  const offered = PLATFORM_BACKENDS.filter((b) => !latest || latest.sizes[b] !== undefined)
  const downloading = engineProgress(progress, flavour)
  const curDownload = cur ? engineProgress(progress, cur.flavour) : null
  const shownDownload = curDownload ?? downloading

  const builds = engines.installed.filter((b) => b.flavour === flavour && b.backend === backend).sort((a, b) => buildNumber(b.tag) - buildNumber(a.tag))
  const others = builds.filter((b) => b.path !== build?.path)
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
    if (!(await confirmAction(`Remove llama.cpp ${shortTag(b.tag)} (${BACKEND[b.backend]}) from disk?`, { title: 'Remove engine build?', confirmLabel: 'Remove', danger: true }))) return
    const e = await attempt(() => api.runs.removeEngine(b.path))
    if (e) setEngines(e)
  }
  const useOwn = async (typed: string) => {
    const path = typed.trim()
    setOwn(path)
    if (path === savedOwn) return
    if (!path && !build) return useApp.getState().toast('Install a build first, then Cloth can go back to it.', 'error')
    const restarted = await moveModels(path || build!.path, path ? null : build!.flavour, engines, savedOwn || null)
    setSavedOwn(path)
    useApp.getState().toast(`${path ? `Models use ${path} now` : 'Models use the default build again'}${restarted.length ? `. Restarted ${restarted.join(', ')}.` : '.'}`, 'ok')
  }
  const serverFilters = window.cloth.platform === 'win32' ? [{ name: 'llama-server', extensions: ['exe'] }] : undefined

  return (
    <RuntimeCard icon={Cpu} name="llama.cpp" state={shownDownload ? 'Downloading a build' : savedOwn ? 'Your own build in use' : build ? 'Build in use' : 'No build installed'} tone={build || savedOwn ? 'ok' : 'off'}>
      {shownDownload && (
        <div className="border-t border-line py-3">
          <ProgressBar p={shownDownload} onCancel={() => void attempt(() => api.runs.cancelDownload(shownDownload.id))} />
        </div>
      )}
      <RuntimeRow label="Edition" stack>
        <div role="group" aria-label="Edition" className="flex gap-1.5">
          {(['prism', 'official'] as const).map((f) => (
            <button
              key={f}
              type="button"
              title={FLAVOUR[f].about}
              aria-pressed={flavour === f}
              onClick={() => setFlavour(f)}
              className={clsx('h-8 rounded-md border px-3 text-caption font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-11', flavour === f ? 'border-line-strong bg-elev-2 text-fg' : 'border-line text-muted hover:text-fg')}
            >
              {FLAVOUR[f].name}
            </button>
          ))}
        </div>
      </RuntimeRow>
      <RuntimeRow label="Runs on" htmlFor="engine-backend">
        <Select id="engine-backend" className="w-[210px]" value={backend} onChange={(e) => setBackend(PLATFORM_BACKENDS.find((b) => b === e.target.value) ?? backend)}>
          {offered.map((b) => (
            <option key={b} value={b}>
              {BACKEND[b]}
              {hardware?.recommendedBackend === b ? ' · recommended' : ''}
            </option>
          ))}
        </Select>
      </RuntimeRow>
      <RuntimeRow label="Installed build" value={build && cur ? `${FLAVOUR[cur.flavour].name} · ${BACKEND[cur.backend]} · ${build.tag === 'local' ? 'your own' : shortTag(build.tag)}` : undefined} note={!build ? 'None yet' : engines.checkedAt && !update ? `Checked ${ago(engines.checkedAt)}` : undefined}>
        <Button size="sm" loading={checking} onClick={() => void check(true)}>
          Check now
        </Button>
      </RuntimeRow>
      {offerLatest && latest && !downloading && (
        <RuntimeRow label={build ? 'Newest build' : 'Build to install'} value={`${FLAVOUR[flavour].name} · ${BACKEND[backend]} · ${shortTag(latest.tag)}`} note={`${ago(Date.parse(latest.publishedAt))}, ${fileSize(latest.sizes[backend]!)}`}>
          <Button size="sm" variant="ghost" icon={<ArrowSquareOut size={13} aria-hidden="true" />} onClick={() => void api.app.openExternal(latest.url)} aria-label={`Release notes for ${latest.tag}`} title="Release notes" />
          {update && cur?.flavour === flavour && cur.backend === backend ? (
            <Button size="sm" variant="primary" onClick={() => void updateEngine()}>
              Update
            </Button>
          ) : (
            <Button size="sm" variant="primary" onClick={() => void install()}>
              Install
            </Button>
          )}
        </RuntimeRow>
      )}
      {!offerLatest && !builds.length && (
        <p className="border-t border-line py-2.5 text-caption text-dim">
          {latest ? `No ${BACKEND[backend]} build in the latest release.` : checking ? 'Looking for builds…' : engines.checkError ? `The check failed: ${engines.checkError}.${/HTTP (403|429)/.test(engines.checkError) ? ' GitHub allows 60 checks an hour from one address, so try again later.' : ' Check your connection and try again.'}` : 'Check now to see the latest build.'}
        </p>
      )}
      {others.map((b) => (
        <RuntimeRow key={b.path} label="Also installed" value={`${FLAVOUR[b.flavour].name} · ${BACKEND[b.backend]} · ${b.tag === 'local' ? 'your own' : shortTag(b.tag)}`} note={ago(b.installedAt)}>
          {b.tag !== 'local' && (
            <Button size="sm" variant="ghost" onClick={() => void remove(b)}>
              Remove
            </Button>
          )}
          <Button size="sm" onClick={() => void use(b)}>
            Use
          </Button>
        </RuntimeRow>
      ))}
      <RuntimeRow label="Check for new builds every week">
        <Switch tone="ok" ariaLabel="Check for new builds every week" checked={engines.autoCheck} onChange={(v) => void attempt(() => api.runs.setEngineAutoCheck(v)).then((e) => e && setEngines(e))} />
      </RuntimeRow>
      <RuntimeRow label="Use your own llama-server" htmlFor="own-llama-server" stack>
        <div className="flex gap-2">
          <Input
            id="own-llama-server"
            className="min-w-0 flex-1 font-mono text-caption"
            placeholder="Default build"
            spellCheck={false}
            value={own}
            onChange={(e) => setOwn(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void useOwn(own)
            }}
          />
          {own.trim() !== savedOwn && <Button onClick={() => void useOwn(own)}>{own.trim() ? 'Use' : 'Use default'}</Button>}
          <Button onClick={() => void attempt(() => api.app.pickPaths({ title: 'Choose llama-server', filters: serverFilters })).then((p) => (p?.[0] ? useOwn(p[0]) : undefined))}>Choose…</Button>
        </div>
      </RuntimeRow>
    </RuntimeCard>
  )
}
