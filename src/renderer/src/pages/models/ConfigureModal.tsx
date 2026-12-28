import { useRef, useState } from 'react'
import clsx from 'clsx'
import { warned } from '@shared/failures'
import type { LemonadeConfig } from '@shared/types'
import { api } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { attempt } from '@/lib/store'
import { Button, Input, Modal, Segmented, Switch } from '@/components/ui'
import { ProgressBar, fileSize, live, stopped } from '../run/shared'
import { LlamaPane } from './LlamaPane'
import { LogDock } from './LogDock'
import { ToggleRow } from './inspector'
import { isUp, useLemonade } from './lemonade'
import { useLocal } from './local'
import { installLemonade, switchLemonade } from './localActions'
import { useModelsUi, type ConfigureTab } from './ui'

const TABS: { value: ConfigureTab; label: string }[] = [
  { value: 'lemonade', label: 'Lemonade' },
  { value: 'llama', label: 'llama.cpp' },
  { value: 'log', label: 'Log' }
]

export function ConfigureModal({ open, onClose }: { open: boolean; onClose(): void }) {
  const first = useModelsUi((s) => s.configureTab)
  const [tab, setTab] = useState<ConfigureTab>(first)
  useSyncEffect(() => {
    if (!open) return
    setTab(first)
    void useLemonade.getState().refresh().catch(warned('reading the Lemonade state'))
  }, [open, first])
  return (
    <Modal open={open} onClose={onClose} title="Configure" width={600}>
      <div className="grid min-h-[min(520px,60vh)] content-start gap-5">
        <div>
          <Segmented label="Runtimes" value={tab} onChange={setTab} items={TABS} />
        </div>
        {tab === 'lemonade' ? <LemonadePane /> : tab === 'llama' ? <LlamaPane /> : <LogPane />}
      </div>
    </Modal>
  )
}

function LogPane() {
  const runners = useLocal((s) => s.runners)
  const statuses = useLocal((s) => s.statuses)
  const status = useLemonade((s) => s.status)
  const running = (runners ?? []).find((r) => live(statuses[r.id] ?? stopped(r.id))) ?? (runners ?? []).find((r) => statuses[r.id]?.state === 'error') ?? null
  return <LogDock runner={running ? { id: running.id, name: running.name } : null} prefer={running ? 'runner' : 'lemonade'} lemonade={isUp(status) || !!status?.installed} lemonadeExternal={status?.state === 'external'} />
}

const versionOf = (v: string | null | undefined) => v?.replace(/^v/, '') ?? null

function LemonadePane() {
  const status = useLemonade((s) => s.status)
  const config = useLemonade((s) => s.config)
  const installing = useLemonade((s) => s.installProgress)
  const [busy, setBusy] = useState<string | null>(null)
  const [newest, setNewest] = useState<{ version: string; bytes: number } | null>(null)
  const up = isUp(status)
  const version = versionOf(status?.version)
  const outside = status?.state === 'external'
  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what)
    await fn()
    setBusy(null)
  }
  const save = async (patch: Partial<LemonadeConfig>) => {
    if (await attempt(() => api.lemonade.configure(patch))) await useLemonade.getState().refresh()
  }
  const word = !status ? 'Checking…' : outside ? 'Running, started outside Cloth' : up ? 'Running' : status.state === 'starting' ? 'Starting…' : status.installed ? 'Off' : 'Not installed'
  return (
    <div className="space-y-5">
      <section aria-label="Server and updates">
        <h3 className="mb-2 px-1 text-micro font-semibold uppercase tracking-wider text-muted">Server &amp; updates</h3>
        <div className="grid gap-4 rounded-xl border border-line bg-card p-4">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-ui font-semibold text-fg">Lemonade server</div>
              <div className={clsx('text-caption', up ? 'text-ok' : 'text-dim')} aria-live="polite">
                {word}
              </div>
            </div>
            {status && !status.installed && !up ? (
              !installing && (
                <Button size="sm" variant="primary" loading={busy === 'install'} onClick={() => void run('install', installLemonade)}>
                  Install
                </Button>
              )
            ) : (
              <Switch ariaLabel="Run the Lemonade server" checked={up || status?.state === 'starting'} disabled={!status || status.state === 'starting' || busy === 'switch'} onChange={(on) => void run('switch', () => switchLemonade(on))} />
            )}
          </div>
          {installing && <ProgressBar p={installing} label="Installing Lemonade" onCancel={() => void api.lemonade.cancelInstall()} />}
          {status?.error && (
            <p role="alert" className="break-words text-caption text-danger-hi">
              {status.error}
            </p>
          )}
          {version && (
            <div className="flex min-h-9 flex-wrap items-center gap-3 border-t border-line pt-3">
              <span className="min-w-0 flex-1 text-ui font-semibold text-fg">
                Version{' '}
                <span className="ml-1 font-mono text-caption font-normal text-muted" translate="no">
                  {version}
                </span>
              </span>
              {newest && <span className="text-caption text-dim">{newest.version === version ? 'This is the newest' : `${newest.version} is out${newest.bytes ? `, ${fileSize(newest.bytes)}` : ''}`}</span>}
              {newest && newest.version !== version && !outside ? (
                <Button size="sm" variant="primary" loading={busy === 'install'} onClick={() => void run('install', installLemonade)}>
                  Update
                </Button>
              ) : (
                !newest && (
                  <Button size="sm" loading={busy === 'check'} onClick={() => void run('check', async () => setNewest((await attempt(() => api.lemonade.installInfo())) ?? null))}>
                    Check for an update
                  </Button>
                )
              )}
            </div>
          )}
        </div>
      </section>

      <section aria-label="Startup and limits">
        <h3 className="mb-2 px-1 text-micro font-semibold uppercase tracking-wider text-muted">Startup &amp; limits</h3>
        <div className="grid gap-4 rounded-xl border border-line bg-card p-4">
          <ToggleRow title="Start with Cloth" checked={!!config?.autoStart} onChange={(autoStart) => void save({ autoStart })} />
          <div className="grid gap-4 border-t border-line pt-3">
            <NumberRow
              id="lemonade-port"
              label="Port"
              range="1–65,535"
              value={config?.port ?? 13305}
              min={1}
              max={65535}
              required
              onSave={(n) => save({ port: n ?? 13305 })}
            />
            <NumberRow
              id="lemonade-loaded"
              label="Models loaded at once"
              range="1+"
              placeholder="Default"
              value={config?.maxLoadedModels ?? null}
              min={1}
              onSave={(n) => save({ maxLoadedModels: n ?? 0 })}
            />
            {status?.managed && <p className="text-caption text-dim">Port and number of models change the next time Lemonade starts.</p>}
          </div>
        </div>
      </section>
    </div>
  )
}

function NumberRow({
  id,
  label,
  range,
  value,
  min,
  max,
  required,
  placeholder,
  onSave
}: {
  id: string
  label: string
  range: string
  value: number | null
  min: number
  max?: number
  required?: boolean
  placeholder?: string
  onSave(n: number | null): Promise<void> | void
}) {
  const saved = value === null ? '' : String(value)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const parse = (raw: string): { ok: true; value: number | null } | { ok: false; message: string } => {
    const clean = raw.replace(/[,\s]/g, '')
    if (!clean) return required ? { ok: false, message: `Enter a whole number (${range}).` } : { ok: true, value: null }
    const n = Number(clean)
    if (!Number.isInteger(n) || n < min || (max !== undefined && n > max)) return { ok: false, message: `Enter a whole number (${range}).` }
    return { ok: true, value: n }
  }
  const commit = async () => {
    if (draft === null) return
    const res = parse(draft)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setError(null)
    if (draft.replace(/[,\s]/g, '') !== saved) await onSave(res.value)
    setDraft(null)
  }
  const flushRef = useRef<() => void>(() => undefined)
  flushRef.current = () => {
    if (draft === null) return
    const res = parse(draft)
    if (res.ok && draft.replace(/[,\s]/g, '') !== saved) void onSave(res.value)
  }
  useSyncEffect(() => () => flushRef.current(), [])
  return (
    <div className="grid gap-1">
      <div className="flex items-center gap-3">
        <label htmlFor={id} className="min-w-0 flex-1 text-ui font-medium text-fg">
          {label}
          <span className="ml-2 text-caption font-normal text-dim">{range}</span>
        </label>
        <Input
          id={id}
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={!!error}
          className="w-[110px] font-mono tabular-nums"
          placeholder={placeholder}
          value={draft ?? saved}
          onChange={(e) => {
            setDraft(e.target.value)
            if (error) setError(null)
          }}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape' && draft !== null) {
              e.preventDefault()
              e.stopPropagation()
              setDraft(null)
              setError(null)
            }
          }}
        />
      </div>
      {error && (
        <p role="alert" className="text-right text-caption text-danger-hi">
          {error}
        </p>
      )}
    </div>
  )
}
