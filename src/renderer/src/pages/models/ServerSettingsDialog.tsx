import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { CaretDown, CaretRight, CloudArrowDown, Play, Stop } from '@phosphor-icons/react'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Modal } from '@/components/ui'
import { BACKEND, FLAVOUR, engineStatus, shortTag } from '../run/Engine'
import { ProgressBar } from '../run/shared'
import { EngineDialog } from './EngineDialog'
import { Field, Pair, ToggleRow } from './inspector'
import { isUp, useLemonade } from './lemonade'
import { useLocal } from './local'

/**
 * Local server settings dialog: manages Lemonade Server (primary local engine) with an expandable
 * Advanced section for Cloth's managed PrismML ternary runtime (used automatically for Bonsai 2 / 2.5).
 */
export function ServerSettingsDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const status = useLemonade((s) => s.status)
  const config = useLemonade((s) => s.config)
  const installProgress = useLemonade((s) => s.installProgress)
  const engines = useLocal((s) => s.engines)
  const runners = useLocal((s) => s.runners)

  const [port, setPort] = useState(String(config?.port ?? 13305))
  const [maxLoaded, setMaxLoaded] = useState(config?.maxLoadedModels ? String(config.maxLoadedModels) : '')
  const [autoStart, setAutoStart] = useState(!!config?.autoStart)
  const [busy, setBusy] = useState<string | null>(null)
  const [showPrism, setShowPrism] = useState(false)
  const [prismDialogOpen, setPrismDialogOpen] = useState(false)

  useEffect(() => {
    setPort(String(config?.port ?? 13305))
    setMaxLoaded(config?.maxLoadedModels ? String(config.maxLoadedModels) : '')
    setAutoStart(!!config?.autoStart)
  }, [config, open])

  useEffect(() => {
    if (open) {
      void useLemonade.getState().refresh()
      const hasPrismModel = (runners ?? []).some((r) => !!r.modelPath)
      setShowPrism(hasPrismModel)
    }
  }, [open, runners])

  const up = isUp(status)
  const dirty =
    port !== String(config?.port ?? 13305) ||
    maxLoaded !== (config?.maxLoadedModels ? String(config.maxLoadedModels) : '') ||
    autoStart !== !!config?.autoStart

  const { cur, build, update } = engineStatus(engines)
  const prismBuild = engines?.installed.find((b) => b.flavour === 'prism') ?? (cur?.flavour === 'prism' ? build : null)

  const runAction = async (key: 'install' | 'start' | 'stop') => {
    setBusy(key)
    await attempt(() => (key === 'install' ? api.lemonade.install() : key === 'start' ? api.lemonade.start() : api.lemonade.stop()))
    await useLemonade.getState().refresh()
    await useApp.getState().loadProviders().catch(() => undefined)
    setBusy(null)
  }

  const save = async () => {
    const p = Number(port)
    const m = maxLoaded.trim() ? Number(maxLoaded) : undefined
    if (!Number.isInteger(p) || p < 1 || p > 65535) return void useApp.getState().toast('Port must be a whole number from 1 to 65535.', 'error')
    if (m !== undefined && (!Number.isInteger(m) || m < 1)) return void useApp.getState().toast('Models loaded at once must be 1 or more.', 'error')
    setBusy('save')
    await attempt(async () => {
      await api.lemonade.configure({ port: p, autoStart, ...(m !== undefined ? { maxLoadedModels: m } : {}) })
      await useLemonade.getState().refresh()
      useApp.getState().toast(status?.managed ? 'Saved. Lemonade uses these next time it starts.' : 'Saved Lemonade settings', 'ok')
    })
    setBusy(null)
  }

  return (
    <>
      <Modal
        open={open && !prismDialogOpen}
        onClose={onClose}
        width={560}
        title={
          <span>
            Local server settings
            <span className="mt-0.5 block text-caption font-normal text-dim">Shared across all local models.</span>
          </span>
        }
      >
        <div className="grid gap-4">
          {/* Primary: Lemonade Server */}
          <div className="grid gap-3 rounded-[10px] border border-line bg-card p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span aria-hidden="true" className={clsx('h-2 w-2 rounded-full', up ? 'bg-ok' : status?.state === 'error' ? 'bg-danger' : 'bg-line-strong')} />
                <span className="text-ui font-semibold text-fg">Lemonade Server</span>
                {status?.version && (
                  <span className="font-mono text-caption text-dim" translate="no">
                    {status.version}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {status && !up && !status.installed && (
                  <Button size="sm" variant="primary" icon={<CloudArrowDown size={13} />} loading={busy === 'install'} onClick={() => void runAction('install')}>
                    Install Lemonade
                  </Button>
                )}
                {status?.installed && !up && status.state !== 'starting' && (
                  <Button size="sm" variant="primary" icon={<Play size={13} />} loading={busy === 'start'} onClick={() => void runAction('start')}>
                    Start
                  </Button>
                )}
                {up && (
                  <Button size="sm" variant="outline" icon={<Stop size={13} />} loading={busy === 'stop'} onClick={() => void runAction('stop')}>
                    {status?.managed ? 'Stop' : 'Disconnect'}
                  </Button>
                )}
              </div>
            </div>

            {installProgress && <ProgressBar p={installProgress} label="Installing Lemonade Server" onCancel={() => void api.lemonade.cancelInstall()} />}
            {status?.error && (
              <p role="alert" className="rounded-[8px] border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
                {status.error}
              </p>
            )}

            <Pair>
              <Field label="Port" htmlFor="srv-lem-port">
                <Input id="srv-lem-port" type="number" inputMode="numeric" autoComplete="off" className="font-mono tabular-nums" value={port} onChange={(e) => setPort(e.target.value)} />
              </Field>
              <Field label="Models loaded at once" htmlFor="srv-lem-max">
                <Input id="srv-lem-max" type="number" inputMode="numeric" min={1} autoComplete="off" className="font-mono tabular-nums" value={maxLoaded} placeholder="Lemonade’s default…" onChange={(e) => setMaxLoaded(e.target.value)} />
              </Field>
            </Pair>

            <ToggleRow title="Start automatically with Cloth" hint="Keeps local chat, vision, embedding, and image models ready." checked={autoStart} onChange={setAutoStart} />

            {dirty && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
                <span className="text-caption text-dim">{status?.managed ? 'Port and max-loaded apply next time Lemonade starts.' : 'Saved for when Cloth starts Lemonade.'}</span>
                <Button size="sm" variant="primary" loading={busy === 'save'} onClick={() => void save()}>
                  Save settings
                </Button>
              </div>
            )}
          </div>

          {/* Secondary collapsible: PrismML Ternary Runtime */}
          <div className="rounded-[10px] border border-line bg-card">
            <button
              type="button"
              onClick={() => setShowPrism((v) => !v)}
              aria-expanded={showPrism}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-ui font-medium text-fg hover:bg-elev focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
            >
              <span className="flex items-center gap-1.5">
                {showPrism ? <CaretDown size={13} aria-hidden="true" /> : <CaretRight size={13} aria-hidden="true" />}
                Advanced: PrismML Ternary Runtime (Bonsai 2 / 2.5)
              </span>
              <span className={clsx('text-caption', prismBuild ? 'text-ok' : 'text-dim')}>
                {prismBuild ? 'Ready' : 'Installed on demand'}
              </span>
            </button>
            {showPrism && (
              <div className="grid gap-3 border-t border-line px-3.5 py-3 text-caption text-muted">
                <p>
                  Used automatically only for PrismML 1-bit ternary models (<span className="font-mono text-fg">PTQ1_0</span> / <span className="font-mono text-fg">PQ2_0</span>). All standard GGUFs, embeddings, and image models run through Lemonade Server.
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-line bg-panel px-3 py-2">
                  <span className="min-w-0 truncate font-mono text-fg" translate="no">
                    {prismBuild
                      ? `${prismBuild.tag === 'local' ? FLAVOUR.prism.name : shortTag(prismBuild.tag)} · ${BACKEND[prismBuild.backend]}`
                      : 'Not installed yet (auto-installs when you download Bonsai)'}
                  </span>
                  <div className="flex items-center gap-2">
                    {update && <span className="text-warn">Update available</span>}
                    <Button size="sm" variant="outline" onClick={() => setPrismDialogOpen(true)}>
                      Manage builds…
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </Modal>

      <EngineDialog open={prismDialogOpen} onClose={() => setPrismDialogOpen(false)} />
    </>
  )
}
