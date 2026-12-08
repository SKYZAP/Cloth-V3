import { useEffect } from 'react'
import { api } from '@/lib/api'
import { useApp } from '@/lib/store'
import { BACKEND, FLAVOUR, engineProgress, engineStatus, shortTag } from '../run/Engine'
import { live, message } from '../run/shared'
import { ensureLocal, useLocal } from './local'
import { useModelsUi } from './ui'

const WEEK = 7 * 24 * 60 * 60 * 1000
const NOTIFIED = 'cloth.llama.notified'

/**
 * Update the llama.cpp in use to its newest build. Models running on it stop and start again on the new
 * build once it's installed (the main process moves their server path; a running one needs a restart).
 */
export async function updateEngine(): Promise<void> {
  const { engines, statuses, runners } = useLocal.getState()
  const cur = engines?.current
  if (!cur) return
  const running = (runners ?? []).filter((r) => live(statuses[r.id] ?? { id: r.id, state: 'stopped' }))
  const before = new Map(running.map((r) => [r.id, r.serverPath]))
  try {
    useLocal.getState().setEngines(await api.runs.installEngine(cur.flavour, cur.backend))
  } catch (err) {
    if (!/cancel|abort/i.test(message(err))) useApp.getState().toast(message(err), 'error')
    return
  }
  const after = await api.runs.list()
  useLocal.setState({ runners: after })
  const restart = after.filter((r) => before.has(r.id) && before.get(r.id) !== r.serverPath)
  for (const r of restart) {
    await api.runs.stop(r.id).catch(() => undefined)
    await api.runs.start(r.id).catch((err) => useApp.getState().toast(`${r.name} didn't start again: ${message(err)}`, 'error'))
  }
  const tag = useLocal.getState().engines?.latest?.[cur.flavour]?.tag
  useApp.getState().toast(`llama.cpp is on ${tag ? shortTag(tag) : 'the newest build'}${restart.length ? `. Restarted ${restart.map((r) => r.name).join(', ')}.` : '.'}`, 'ok')
}

/** Open the llama.cpp dialog on the Models page. */
export function seeVersions(): void {
  const app = useApp.getState()
  if (!['providers', 'run', 'arena', 'evals'].includes(app.page)) app.setPage('providers')
  useModelsUi.getState().open('engine')
}

/**
 * Mounted once by the app: looks for a new llama.cpp build once a week (when allowed) and posts it to the
 * notification log once per release, with Update now, See versions and Later.
 */
export function EngineUpdateWatcher() {
  const engines = useLocal((s) => s.engines)
  useEffect(ensureLocal, [])

  useEffect(() => {
    if (!engines?.autoCheck || !engines.installed.length) return
    if (engines.checkedAt && Date.now() - engines.checkedAt < WEEK) return
    void api.runs.checkEngines().then((e) => useLocal.getState().setEngines(e), () => undefined)
  }, [engines?.autoCheck, engines?.checkedAt, engines?.installed.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const { cur, build, update } = engineStatus(engines)
  useEffect(() => {
    if (!update || !build || !cur) return
    let seen: string | null = null
    try {
      seen = localStorage.getItem(NOTIFIED)
    } catch {
      /* storage unavailable */
    }
    if (seen === update.tag) return
    try {
      localStorage.setItem(NOTIFIED, update.tag)
    } catch {
      /* storage unavailable */
    }
    const app = useApp.getState()
    const done = () => {
      const n = useApp.getState().notifications.find((x) => (x as { key?: string }).key === 'llama-update')
      if (n) useApp.getState().dismissNotification(n.id)
    }
    app.notify({
      key: 'llama-update',
      title: 'llama.cpp update available',
      text: `${shortTag(update.tag)} is out. You're on ${shortTag(build.tag)} (${FLAVOUR[cur.flavour].name}, ${BACKEND[cur.backend]}). Running models restart when you update.`,
      actions: [
        { label: 'Update now', primary: true, run: () => (done(), void updateEngine()) },
        { label: 'See versions', run: seeVersions },
        { label: 'Later', run: done }
      ]
    })
  }, [update?.tag]) // eslint-disable-line react-hooks/exhaustive-deps

  return null
}

/** The toast while llama.cpp updates: how far it got, and which running models restart after. */
export function EngineUpdateToast() {
  const engines = useLocal((s) => s.engines)
  const progress = useLocal((s) => s.progress)
  const runners = useLocal((s) => s.runners)
  const statuses = useLocal((s) => s.statuses)
  const { cur } = engineStatus(engines)
  const p = cur ? engineProgress(progress, cur.flavour) : null
  if (!p || !cur) return null
  const pct = p.total ? Math.floor((p.received / p.total) * 100) : 0
  const tag = engines?.latest?.[cur.flavour]?.tag
  const restarting = (runners ?? []).filter((r) => statuses[r.id]?.state === 'running').map((r) => r.name)
  return (
    <div role="status" className="pointer-events-auto grid gap-2 rounded-lg border border-line-strong bg-elev px-3.5 py-3 text-ui shadow-xl shadow-black/50">
      <div className="flex justify-between gap-3">
        <span>{p.state === 'extracting' ? 'Unpacking llama.cpp…' : `Updating llama.cpp${tag ? ` to ${shortTag(tag)}` : ''}`}</span>
        <span className="font-mono text-caption tabular-nums text-dim">{p.state === 'extracting' ? '' : `${pct}%`}</span>
      </div>
      <div className="h-[5px] overflow-hidden rounded-full bg-line" role="progressbar" aria-label="llama.cpp update" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div className="h-full rounded-full bg-crimson transition-[width] motion-reduce:transition-none" style={{ width: `${p.state === 'extracting' ? 100 : pct}%` }} />
      </div>
      {restarting.length > 0 && <p className="text-caption text-dim">{restarting.join(', ')} {restarting.length === 1 ? 'restarts' : 'restart'} when this finishes.</p>}
    </div>
  )
}
