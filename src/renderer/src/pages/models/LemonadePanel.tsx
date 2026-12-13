import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { ArrowClockwise, CloudArrowDown, Cpu, Play, Plus, Stop, Trash } from '@phosphor-icons/react'
import type { LemonadeEvent, LemonadeModel, LemonadeStatus, LemonadeSystemInfo } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Switch } from '@/components/ui'
import { ProgressBar, type Progress } from '../run/shared'

type ModelFilter = 'downloaded' | 'all'

export function LemonadePanel() {
  const loadProviders = useApp((s) => s.loadProviders)
  const [status, setStatus] = useState<LemonadeStatus | null>(null)
  const [models, setModels] = useState<LemonadeModel[]>([])
  const [sysInfo, setSysInfo] = useState<LemonadeSystemInfo | null>(null)
  const [logs, setLogs] = useState<string[]>([])
  const [filter, setFilter] = useState<ModelFilter>('downloaded')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [installProgress, setInstallProgress] = useState<Progress | null>(null)
  const [pullProgress, setPullProgress] = useState<Record<string, Progress>>({})
  const [portInput, setPortInput] = useState('13305')
  const [autoStart, setAutoStart] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customCheckpoint, setCustomCheckpoint] = useState('')
  const [customRecipe, setCustomRecipe] = useState('llamacpp')
  const [showCustom, setShowCustom] = useState(false)
  const [showLogs, setShowLogs] = useState(false)

  const running = status?.state === 'running' || status?.state === 'external'

  const refresh = async () => {
    const [st, cfg, logLines] = await Promise.all([api.lemonade.refreshStatus(), api.lemonade.config(), api.lemonade.logs()])
    setStatus(st)
    setPortInput(String(cfg.port))
    setAutoStart(cfg.autoStart)
    setLogs(logLines)
    if (st.state === 'running' || st.state === 'external') {
      const [list, info] = await Promise.all([api.lemonade.models(true).catch(() => []), api.lemonade.systemInfo().catch(() => null)])
      setModels(list)
      setSysInfo(info)
    } else {
      setModels([])
      setSysInfo(null)
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  useEvent('lemonade', (e: LemonadeEvent) => {
    if (e.type === 'status') {
      const wasRunning = status?.state === 'running' || status?.state === 'external'
      const nowRunning = e.status.state === 'running' || e.status.state === 'external'
      setStatus(e.status)
      if (wasRunning !== nowRunning) {
        void loadProviders().catch(() => undefined)
        if (nowRunning) {
          void api.lemonade.models(true).then(setModels, () => undefined)
          void api.lemonade.systemInfo().then(setSysInfo, () => undefined)
        }
      }
    } else if (e.type === 'log') {
      setLogs((prev) => [...prev, ...e.lines].slice(-2000))
    } else if (e.type === 'progress') {
      const prog: Progress = {
        type: 'progress',
        kind: e.kind === 'install' ? 'runtime' : 'model',
        id: e.id,
        file: e.file,
        received: e.received,
        total: e.total,
        state: e.state,
        error: e.error
      }
      if (e.kind === 'install') {
        setInstallProgress(e.state === 'done' || e.state === 'cancelled' ? null : prog)
      } else {
        setPullProgress((prev) => {
          const next = { ...prev }
          if (e.state === 'done' || e.state === 'cancelled') delete next[e.id]
          else next[e.id] = prog
          return next
        })
        if (e.state === 'done') {
          void api.lemonade.models(true).then(setModels, () => undefined)
          void loadProviders().catch(() => undefined)
        }
      }
    }
  })

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return models.filter((m) => {
      if (filter === 'downloaded' && !m.downloaded && !m.loaded) return false
      if (!q) return true
      return `${m.id} ${m.checkpoint ?? ''} ${m.recipe ?? ''} ${m.labels.join(' ')}`.toLowerCase().includes(q)
    })
  }, [models, filter, query])

  const handleInstall = async () => {
    setBusy('install')
    await attempt(() => api.lemonade.install())
    await refresh()
    setBusy(null)
  }

  const handleStart = async () => {
    setBusy('start')
    await attempt(() => api.lemonade.start())
    await refresh()
    await loadProviders().catch(() => undefined)
    setBusy(null)
  }

  const handleStop = async () => {
    setBusy('stop')
    await attempt(() => api.lemonade.stop())
    await refresh()
    await loadProviders().catch(() => undefined)
    setBusy(null)
  }

  const handleSaveConfig = async () => {
    const port = Number(portInput)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      useApp.getState().toast('Port must be between 1 and 65535', 'error')
      return
    }
    await attempt(() => api.lemonade.configure({ port, autoStart }))
    useApp.getState().toast('Saved Lemonade Server settings', 'info')
  }

  const handlePull = async (m: LemonadeModel) => {
    setBusy(`pull:${m.id}`)
    await attempt(() => api.lemonade.pull({ modelName: m.id }))
    setBusy(null)
  }

  const handleCustomPull = async () => {
    if (!customName.trim()) return
    setBusy('pull-custom')
    await attempt(() =>
      api.lemonade.pull({
        modelName: customName.trim(),
        ...(customCheckpoint.trim() ? { checkpoint: customCheckpoint.trim() } : {}),
        recipe: customRecipe
      })
    )
    setCustomName('')
    setCustomCheckpoint('')
    setShowCustom(false)
    await refresh()
    setBusy(null)
  }

  const handleLoad = async (modelName: string) => {
    setBusy(`load:${modelName}`)
    await attempt(() => api.lemonade.load({ modelName }))
    await refresh()
    await loadProviders().catch(() => undefined)
    setBusy(null)
  }

  const handleUnload = async (modelName?: string) => {
    setBusy(`unload:${modelName ?? 'all'}`)
    await attempt(() => api.lemonade.unload(modelName))
    await refresh()
    await loadProviders().catch(() => undefined)
    setBusy(null)
  }

  const handleDelete = async (modelName: string) => {
    setBusy(`del:${modelName}`)
    await attempt(() => api.lemonade.deleteModel(modelName))
    await refresh()
    await loadProviders().catch(() => undefined)
    setBusy(null)
  }

  const dotColor =
    status?.state === 'running' || status?.state === 'external'
      ? 'bg-ok'
      : status?.state === 'starting'
        ? 'bg-warn animate-pulse'
        : status?.state === 'error'
          ? 'bg-danger'
          : 'bg-line-strong'

  return (
    <div className="grid gap-4">
      {/* Status & Lifecycle Bar */}
      <section className="grid gap-3 rounded-[12px] border border-line bg-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <span className={clsx('h-2.5 w-2.5 shrink-0 rounded-full', dotColor)} />
            <div>
              <div className="flex items-center gap-2 text-ui font-semibold text-fg">
                <span>Lemonade Server</span>
                {status?.version && (
                  <span className="rounded bg-card px-1.5 py-0.5 font-mono text-micro text-dim" translate="no">
                    {status.version}
                  </span>
                )}
                <span className="rounded bg-card px-1.5 py-0.5 text-micro text-muted">
                  {status?.state === 'external' ? 'Running externally' : status?.state ?? 'checking…'}
                </span>
              </div>
              <div className="mt-0.5 text-caption text-dim">
                Unified multi-backend local server (llama.cpp, ONNX/NPU, MLX, Stable Diffusion) ·{' '}
                <span className="font-mono">{status?.url ?? 'http://127.0.0.1:13305/api/v1'}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!status?.installed && !running && (
              <Button size="sm" variant="primary" loading={busy === 'install'} icon={<CloudArrowDown size={14} />} onClick={() => void handleInstall()}>
                Install Lemonade Server
              </Button>
            )}
            {status?.installed && !running && (
              <Button size="sm" variant="primary" loading={busy === 'start'} icon={<Play size={14} />} onClick={() => void handleStart()}>
                Start server
              </Button>
            )}
            {running && (
              <Button size="sm" variant="outline" loading={busy === 'stop'} icon={<Stop size={14} />} onClick={() => void handleStop()}>
                {status?.managed ? 'Stop server' : 'Disconnect'}
              </Button>
            )}
            <Button size="sm" variant="ghost" icon={<ArrowClockwise size={14} />} onClick={() => void refresh()}>
              Refresh
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setShowLogs((v) => !v)}>
              {showLogs ? 'Hide logs' : 'Logs'}
            </Button>
          </div>
        </div>

        {status?.error && <p className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-caption text-danger-hi">{status.error}</p>}

        {installProgress && (
          <div className="grid gap-1">
            <ProgressBar p={installProgress} onCancel={() => void api.lemonade.cancelInstall()} />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-4 border-t border-line pt-3 text-caption">
          <div className="flex items-center gap-2">
            <span className="text-muted">Port</span>
            <Input className="h-7 w-24 font-mono tabular-nums" value={portInput} onChange={(e) => setPortInput(e.target.value)} />
          </div>
          <div className="flex items-center gap-2">
            <Switch checked={autoStart} onChange={setAutoStart} ariaLabel="Start Lemonade automatically" />
            <span className="text-muted">Auto-start with Cloth</span>
          </div>
          <Button size="sm" variant="ghost" onClick={() => void handleSaveConfig()}>
            Save
          </Button>
          {sysInfo?.processor && (
            <span className="ml-auto inline-flex items-center gap-1.5 text-dim">
              <Cpu size={13} />
              <span>
                {sysInfo.processor}
                {sysInfo.physicalMemory ? ` · ${sysInfo.physicalMemory}` : ''}
              </span>
            </span>
          )}
        </div>
      </section>

      {showLogs && (
        <section className="overflow-hidden rounded-[12px] border border-line bg-panel">
          <div className="border-b border-line px-3.5 py-2 text-caption font-medium text-muted">Lemonade Server logs</div>
          <pre className="max-h-64 overflow-y-auto bg-card p-3 font-mono text-micro text-dim">
            {logs.length ? logs.join('\n') : 'No log output yet.'}
          </pre>
        </section>
      )}

      {/* Loaded models strip */}
      {running && status && status.loadedModels.length > 0 && (
        <section className="grid gap-2 rounded-[12px] border border-line bg-panel p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-ui font-semibold text-fg">Loaded in memory ({status.loadedModels.length})</h3>
            <Button size="sm" variant="ghost" loading={busy === 'unload:all'} onClick={() => void handleUnload()}>
              Unload all
            </Button>
          </div>
          <div className="grid gap-2">
            {status.loadedModels.map((lm) => (
              <div key={lm.model_name} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-card px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate font-mono text-caption font-medium text-fg">{lm.model_name}</div>
                  <div className="text-micro text-dim">
                    {[lm.recipe, lm.device, lm.type].filter(Boolean).join(' · ') || 'Active'}
                  </div>
                </div>
                <Button size="sm" variant="outline" loading={busy === `unload:${lm.model_name}`} onClick={() => void handleUnload(lm.model_name)}>
                  Unload
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Model Catalog & Pull/Load Manager */}
      <section className="grid gap-3 rounded-[12px] border border-line bg-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-[8px] border border-line bg-card p-0.5">
            {(['downloaded', 'all'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={clsx(
                  'h-7 rounded-[6px] px-3 text-caption font-medium transition-colors',
                  filter === tab ? 'bg-elev-2 text-fg' : 'text-muted hover:text-fg'
                )}
              >
                {tab === 'downloaded' ? `Downloaded (${models.filter((m) => m.downloaded || m.loaded).length})` : `Catalog (${models.length})`}
              </button>
            ))}
          </div>

          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            <Input
              className="h-8 max-w-[260px]"
              placeholder="Search models, recipes, labels…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {running && (
              <Button size="sm" variant="outline" icon={<Plus size={13} />} onClick={() => setShowCustom((v) => !v)}>
                Pull Hugging Face model
              </Button>
            )}
          </div>
        </div>

        {showCustom && running && (
          <div className="grid grid-cols-[1fr_1.4fr_140px_auto] items-end gap-2 rounded-lg border border-line bg-card p-3 max-[800px]:grid-cols-1">
            <label className="grid gap-1">
              <span className="text-micro text-muted">Model name (alias)</span>
              <Input placeholder="user.Qwen3-8B" value={customName} onChange={(e) => setCustomName(e.target.value)} />
            </label>
            <label className="grid gap-1">
              <span className="text-micro text-muted">Hugging Face checkpoint (repo:quant)</span>
              <Input className="font-mono" placeholder="unsloth/Qwen3-8B-GGUF:Q4_K_M" value={customCheckpoint} onChange={(e) => setCustomCheckpoint(e.target.value)} />
            </label>
            <label className="grid gap-1">
              <span className="text-micro text-muted">Recipe</span>
              <Input className="font-mono" value={customRecipe} onChange={(e) => setCustomRecipe(e.target.value)} />
            </label>
            <Button size="sm" variant="primary" loading={busy === 'pull-custom'} disabled={!customName.trim()} onClick={() => void handleCustomPull()}>
              Pull
            </Button>
          </div>
        )}

        {!running ? (
          <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-caption text-dim">
            {status?.installed
              ? 'Start Lemonade Server above to browse, download, load, and run models in Cloth chats.'
              : 'Install Lemonade Server above (or start an existing lemond instance on port 13305) to manage local GPU/NPU/CPU models here.'}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-caption text-dim">
            {filter === 'downloaded' ? 'No downloaded Lemonade models yet. Switch to Catalog or pull a Hugging Face GGUF checkpoint.' : 'No matching models.'}
          </div>
        ) : (
          <div className="grid gap-2">
            {filtered.map((m) => {
              const dl = pullProgress[m.id]
              return (
                <div key={m.id} className="grid gap-2 rounded-lg border border-line bg-card px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-ui font-medium text-fg">{m.id}</span>
                        {m.loaded && <span className="rounded bg-ok/15 px-1.5 py-0.5 text-micro font-medium text-ok">Loaded</span>}
                        {m.recipe && <span className="rounded bg-panel px-1.5 py-0.5 font-mono text-micro text-dim">{m.recipe}</span>}
                        {m.sizeGB !== undefined && <span className="text-micro tabular-nums text-dim">{m.sizeGB.toFixed(1)} GB</span>}
                        {m.labels.map((l) => (
                          <span key={l} className="rounded bg-elev-2 px-1.5 py-0.5 text-micro text-muted">
                            {l}
                          </span>
                        ))}
                      </div>
                      {m.checkpoint && <div className="mt-0.5 truncate font-mono text-micro text-dim">{m.checkpoint}</div>}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {!m.downloaded && !dl && (
                        <Button size="sm" variant="primary" loading={busy === `pull:${m.id}`} onClick={() => void handlePull(m)}>
                          Pull
                        </Button>
                      )}
                      {m.downloaded && !m.loaded && (
                        <Button size="sm" variant="primary" loading={busy === `load:${m.id}`} onClick={() => void handleLoad(m.id)}>
                          Load
                        </Button>
                      )}
                      {m.loaded && (
                        <Button size="sm" variant="outline" loading={busy === `unload:${m.id}`} onClick={() => void handleUnload(m.id)}>
                          Unload
                        </Button>
                      )}
                      {m.downloaded && (
                        <Button size="sm" variant="ghost" loading={busy === `del:${m.id}`} icon={<Trash size={13} />} onClick={() => void handleDelete(m.id)} />
                      )}
                    </div>
                  </div>
                  {dl && <ProgressBar p={dl} onCancel={() => void api.lemonade.cancelPull(m.id)} />}
                </div>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
