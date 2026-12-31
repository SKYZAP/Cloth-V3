import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { contextIsGuess, type Provider, type ProviderTestResult } from '@shared/types'
import type { EvalSuiteReport } from '@shared/evals'
import { api } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { attempt, sameRef, useApp } from '@/lib/store'
import { Button, Field, Input, Modal, SecretInput, Switch, Textarea, confirmAction } from '@/components/ui'
import { AgentCheckPanel } from './CheckPanel'
import { ImagePlayground, PriceCell } from './extras'
import { useLocal } from './local'
import { ctxLabel, isRunning, priceLabel, type Row } from './rows'
import { priceCell, providerName, sameModel } from './table'
import { useModelsUi } from './ui'
import { HERE, ON_HERE } from './words'

type DetailDialog = 'default' | 'compare' | 'conn' | null

export function Details({ row, rows, evals }: { row: Row; rows: Row[]; evals: EvalSuiteReport[] }) {
  const settings = useApp((s) => s.settings)
  const [dialog, setDialog] = useState<DetailDialog>(null)
  const [playground, setPlayground] = useState(false)
  const lastEval = useMemo(() => {
    for (const rep of evals) {
      const s = rep.summary.find((x) => sameRef(x.model, row.ref))
      if (s) return `${rep.name}, passed ${s.passed} of ${s.total}`
    }
    return null
  }, [evals, row.ref])
  const role = [
    sameRef(settings?.defaultModel, row.ref) && 'default',
    sameRef(settings?.embeddingModel, row.ref) && 'default for document search',
    sameRef(settings?.imageModel, row.ref) && 'default for images'
  ].filter(Boolean)
  const offers = sameModel(rows, row)

  return (
    <div className="grid content-start gap-5 px-5 pb-5 pt-1">
      <div className="min-w-0">
        {row.id !== row.name && (
          <div className="break-all font-mono text-ui text-muted" translate="no">
            {row.id}
          </div>
        )}
        {role.length > 0 && <div className="mt-1 text-ui text-crimson-text">{role.join(', ').replace(/^./, (c) => c.toUpperCase())}</div>}
      </div>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-card border border-line bg-line">
        <div className="bg-card p-3">
          <dt className="text-caption text-dim">Remembers</dt>
          <dd className="mt-1 font-mono text-section tabular-nums">{row.ctx ? (row.model && contextIsGuess(row.model) ? 'Not reported' : ctxLabel(row.ctx)) : '—'}</dd>
        </div>
        <div className="bg-card p-3">
          <dt className="text-caption text-dim">{row.price ? 'Per 1M tokens, in / out' : 'Price'}</dt>
          <dd className={clsx('mt-1 tabular-nums', row.price ? 'font-mono text-section' : 'text-ui')}>{row.kind === 'cloud' && row.provider && row.model ? <PriceEdit row={row} /> : priceLabel(row)}</dd>
        </div>
      </dl>
      {offers.length > 1 && (
        <div>
          <h3 className="mb-1 text-ui font-medium text-muted">Available from</h3>
          <ul aria-label="Available from">
            {offers.map((o) => (
              <li key={o.key} className="border-b border-line/60">
                <button
                  type="button"
                  aria-pressed={o.key === row.key}
                  onClick={() => useModelsUi.getState().select(o.key)}
                  className={clsx('flex w-full items-center gap-3 rounded py-2 text-left text-ui hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line', o.key === row.key ? 'font-medium text-fg' : 'text-muted')}
                >
                  <span className="min-w-0 flex-1 truncate">{providerName(o)}</span>
                  <span className="tabular-nums text-dim">{o.free || !o.price ? priceCell(o, 'input') : `${priceCell(o, 'input')} / ${priceCell(o, 'output')}`}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {row.runner && (
        <RunBox
          row={row}
          onConfigure={() => {
            useModelsUi.getState().select(`r:${row.runner!.id}`)
            useApp.getState().setPage('run')
          }}
        />
      )}

      <div className="grid gap-2">
        <Button className="h-[34px]" onClick={() => setDialog('default')} disabled={role.length > 0}>
          {role.length ? 'Default model' : 'Make default'}
        </Button>
        <Button className="h-[34px]" onClick={() => setDialog('compare')} disabled={!!row.model?.embedding || !!row.model?.image}>
          Compare answers
        </Button>
        <Button className="h-[34px]" onClick={() => {
            useModelsUi.getState().setArenaSeed([row.ref])
            useApp.getState().setPage('evals')
          }} disabled={!!row.model?.embedding || !!row.model?.image}>
          Run a test set
        </Button>
        {row.model?.image && (
          <Button className="h-[34px]" onClick={() => setPlayground(true)}>
            Generate an image
          </Button>
        )}
      </div>

      {lastEval && <p className="text-caption text-dim">Last test: {lastEval}.</p>}
      {row.kind !== 'runner' && row.model && !row.model.embedding && !row.model.image && <AgentCheckPanel model={row.ref} disabled={row.provider?.enabled ? undefined : 'Its provider is turned off'} />}

      {row.provider && (
        <button type="button" onClick={() => setDialog('conn')} className="w-fit rounded py-1 text-left text-ui text-crimson-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
          Edit {row.provider.name} connection
        </button>
      )}
      {row.runner && !row.runner.builtin && (
        <div className="border-t border-line pt-3">
          <DeleteRunner row={row} />
        </div>
      )}

      <DefaultDialog open={dialog === 'default'} row={row} onClose={() => setDialog(null)} />
      <CompareDialog open={dialog === 'compare'} row={row} rows={rows} onClose={() => setDialog(null)} />
      {row.provider && <ConnectionDialog open={dialog === 'conn'} provider={row.provider} onClose={() => setDialog(null)} />}
      <ImagePlayground model={playground ? row.ref : null} onClose={() => setPlayground(false)} />
    </div>
  )
}

function PriceEdit({ row }: { row: Row }) {
  const loadProviders = useApp((s) => s.loadProviders)
  const p = row.provider!
  return (
    <span className="flex items-center gap-2">
      <span>{priceLabel(row)}</span>
      <PriceCell
        value={row.model?.pricing ?? null}
        onChange={async (pricing) => {
          await attempt(() => api.providers.setModels(p.id, p.models.map((x) => (x.id === row.model!.id ? { ...x, pricing } : x))))
          await loadProviders()
        }}
      />
    </span>
  )
}

function RunBox({ row, onConfigure }: { row: Row; onConfigure(): void }) {
  const runner = row.runner!
  const status = useLocal((s) => s.statuses[runner.id])
  const [busy, setBusy] = useState(false)
  const running = isRunning(status)
  const label = status?.state === 'running' ? 'In use' : status?.state === 'starting' ? 'Loading' : status?.state === 'error' ? 'It stopped with an error' : runner.modelPath ? 'Ready' : 'Not downloaded yet'
  const toggle = async () => {
    setBusy(true)
    await attempt(() => (running ? api.runs.stop(runner.id) : api.runs.start(runner.id)))
    setBusy(false)
  }
  return (
    <div className="grid gap-3 rounded-card border border-line bg-bg p-3">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className={clsx('h-2 w-2 shrink-0 rounded-full', status?.state === 'running' ? 'bg-ok' : status?.state === 'starting' ? 'bg-warn' : status?.state === 'error' ? 'bg-danger' : 'bg-line-strong')} />
        <span className="min-w-0 flex-1 text-ui" aria-live="polite">
          {label}
        </span>
        {runner.modelPath && (
          <Button size="sm" loading={busy} onClick={() => void toggle()}>
            {running ? 'Unload' : 'Load'}
          </Button>
        )}
      </div>
      {status?.state === 'error' && status.error && <p className="selectable line-clamp-4 whitespace-pre-wrap break-words text-caption text-danger-hi">{status.error}</p>}
      <Button size="sm" variant="outline" onClick={onConfigure}>
        Open in {ON_HERE}
      </Button>
    </div>
  )
}

function DeleteRunner({ row }: { row: Row }) {
  const runner = row.runner!
  const status = useLocal((s) => s.statuses[runner.id])
  return (
    <button
      type="button"
      disabled={isRunning(status)}
      title={isRunning(status) ? 'Stop it first' : undefined}
      className="w-fit rounded px-2 py-1 text-ui text-danger-hi hover:bg-danger-soft disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
      onClick={async () => {
        if (!(await confirmAction('Its settings and log go too. The model file stays on disk.', { title: `Delete ${runner.name}?`, confirmLabel: 'Delete', danger: true }))) return
        if (await attempt(() => api.runs.remove(runner.id).then(() => true))) {
          useLocal.getState().removed(runner.id)
          useModelsUi.getState().select(null)
        }
      }}
    >
      Delete model
    </button>
  )
}

function Footer({ onCancel, children }: { onCancel(): void; children: React.ReactNode }) {
  return (
    <>
      <Button variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      {children}
    </>
  )
}

function DefaultDialog({ open, row, onClose }: { open: boolean; row: Row; onClose(): void }) {
  const updateSettings = useApp((s) => s.updateSettings)
  const kind = row.model?.image ? 'images' : row.model?.embedding || row.runner?.mode === 'embedding' ? 'document search' : 'chat'
  return (
    <Modal
      open={open}
      onClose={onClose}
      width={540}
      title={
        <span>
          Make <span translate="no">{row.id}</span> the default{kind === 'chat' ? '' : ` for ${kind}`}?
          <span className="mt-0.5 block text-caption font-normal text-dim">This changes the model Cloth reaches for when nothing else is set.</span>
        </span>
      }
      footer={
        <Footer onCancel={onClose}>
          <Button
            variant="primary"
            onClick={async () => {
              await updateSettings(kind === 'images' ? { imageModel: row.ref } : kind === 'document search' ? { embeddingModel: row.ref } : { defaultModel: row.ref })
              onClose()
            }}
          >
            Make default
          </Button>
        </Footer>
      }
    >
      <ul className="list-disc space-y-1 pl-5 text-ui text-muted">
        {kind === 'chat' ? (
          <>
            <li>New chats start on it.</li>
            <li>Agents without their own model use it.</li>
            <li>Existing chats keep the model they have.</li>
          </>
        ) : kind === 'document search' ? (
          <li>New knowledge collections index with it. Existing ones keep their model.</li>
        ) : (
          <li>Chats that make pictures use it.</li>
        )}
        {row.runner && <li>It answers only while it runs on {HERE}.</li>}
      </ul>
    </Modal>
  )
}

const MAX_ARENA = 4

export function CompareDialog({ open, row, rows, onClose }: { open: boolean; row: Row; rows: Row[]; onClose(): void }) {
  const setPage = useApp((s) => s.setPage)
  const providers = useApp((s) => s.providers)
  const starred = useApp((s) => s.settings?.starredModels)
  const defaultModel = useApp((s) => s.settings?.defaultModel)
  const [picked, setPicked] = useState<string[]>([])
  const [q, setQ] = useState('')
  const callable = (r: Row) => !r.model?.embedding && !r.model?.image && (r.runner ? providers.some((p) => p.runnerId === r.runner!.id) : r.provider?.enabled)
  const candidates = useMemo(() => {
    const stars = new Set(starred ?? [])
    const rank = (r: Row) => (r.key === row.key ? 0 : sameRef(defaultModel, r.ref) ? 1 : stars.has(r.starKey) ? 2 : 3)
    return rows.filter((r) => !r.model?.embedding && !r.model?.image && r.runner?.mode !== 'embedding').sort((a, b) => rank(a) - rank(b))
  }, [rows, row.key, starred, defaultModel])
  useSyncEffect(() => {
    if (!open) return
    setQ('')
    setPicked(candidates.filter(callable).slice(0, MAX_ARENA).map((r) => r.key))
  }, [open])
  const shown = candidates.filter((r) => !q || `${r.id} ${r.source}`.toLowerCase().includes(q.toLowerCase())).slice(0, 40)
  const toggle = (key: string) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : p.length >= MAX_ARENA ? p : [...p, key]))
  return (
    <Modal
      open={open}
      onClose={onClose}
      width={540}
      title={
        <span>
          Compare <span translate="no">{row.id}</span>
          <span className="mt-0.5 block text-caption font-normal text-dim">Pick up to {MAX_ARENA} models. Test models opens with them side by side.</span>
        </span>
      }
      footer={
        <Footer onCancel={onClose}>
          <Button
            variant="primary"
            disabled={picked.length < 2}
            onClick={() => {
              useModelsUi.getState().setArenaSeed(picked.map((k) => rows.find((r) => r.key === k)!.ref))
              onClose()
              setPage('arena')
            }}
          >
            Compare {picked.length} models
          </Button>
        </Footer>
      }
    >
      <div className="grid gap-2">
        {candidates.length > 8 && <Input type="search" aria-label="Filter models" placeholder="Filter models…" value={q} onChange={(e) => setQ(e.target.value)} />}
        <ul className="grid gap-0.5">
          {shown.map((r) => {
            const on = picked.includes(r.key)
            const can = callable(r)
            return (
              <li key={r.key}>
                <label className={clsx('flex items-center gap-2.5 rounded-lg px-2.5 py-2', on ? 'bg-elev-2' : 'hover:bg-elev', !can && 'opacity-60')}>
                  <input type="checkbox" checked={on} disabled={!can || (!on && picked.length >= MAX_ARENA)} onChange={() => toggle(r.key)} className="h-4 w-4 accent-[var(--color-crimson)]" />
                  <span className="min-w-0 flex-1 truncate font-mono text-ui" translate="no">
                    {r.id}
                  </span>
                  <span className="shrink-0 text-caption text-dim">{can ? r.source : r.runner ? 'Load it first' : 'Provider is off'}</span>
                </label>
              </li>
            )
          })}
        </ul>
      </div>
    </Modal>
  )
}

export function ConnectionDialog({ open, provider, onClose }: { open: boolean; provider: Provider; onClose(): void }) {
  const loadProviders = useApp((s) => s.loadProviders)
  const [name, setName] = useState(provider.name)
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl)
  const [apiKey, setApiKey] = useState('')
  const [enabled, setEnabled] = useState(provider.enabled)
  const [headers, setHeaders] = useState('')
  const [headersOpen, setHeadersOpen] = useState(false)
  const [headersError, setHeadersError] = useState<string | null>(null)
  const [test, setTest] = useState<ProviderTestResult | null>(null)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  useSyncEffect(() => {
    if (!open) return
    setName(provider.name)
    setBaseUrl(provider.baseUrl)
    setApiKey('')
    setEnabled(provider.enabled)
    const hasHeaders = Object.keys(provider.headers).length > 0
    setHeaders(hasHeaders ? JSON.stringify(provider.headers, null, 2) : '')
    setHeadersOpen(false)
    setHeadersError(null)
    setTest(null)
  }, [open, provider.id])

  const parseHeaders = (): Record<string, string> | null => {
    try {
      const parsed = headers.trim() ? JSON.parse(headers) : {}
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('object')
      setHeadersError(null)
      return parsed as Record<string, string>
    } catch {
      setHeadersOpen(true)
      setHeadersError('Extra headers must be a JSON object, like {"X-Org": "abc"}')
      return null
    }
  }
  const save = async (): Promise<boolean> => {
    const parsed = parseHeaders()
    if (!parsed) return false
    setSaving(true)
    const ok = await attempt(() => api.providers.update(provider.id, { name: name.trim(), baseUrl: baseUrl.trim(), enabled, headers: parsed, apiKey: apiKey.trim() || undefined }))
    setSaving(false)
    if (!ok) return false
    setApiKey('')
    await loadProviders()
    return true
  }
  const runTest = async () => {
    const parsed = parseHeaders()
    if (!parsed) return
    setTesting(true)
    const res = await attempt(() =>
      api.providers.check({
        id: provider.id,
        name: name.trim() || provider.name,
        kind: provider.kind,
        baseUrl: baseUrl.trim(),
        headers: parsed,
        apiKey: apiKey.trim() || undefined
      })
    )
    if (res) setTest(res)
    setTesting(false)
  }
  const remove = async () => {
    if (!(await confirmAction(`Chats using ${provider.name} will need a new model.`, { title: `Remove ${provider.name}?`, confirmLabel: 'Remove', danger: true }))) return
    if (await attempt(() => api.providers.remove(provider.id).then(() => true))) {
      await loadProviders()
      onClose()
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={540}
      title={
        <span>
          Edit {provider.name} connection
          <span className="mt-0.5 block text-caption font-normal text-dim">Where Cloth sends requests for these models.</span>
        </span>
      }
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" className="!text-danger-hi hover:!bg-danger-soft" onClick={() => void remove()}>
            Remove provider
          </Button>
          <span className="flex gap-2">
            <Button loading={testing} onClick={() => void runTest()}>
              Test connection
            </Button>
            <Button variant="primary" loading={saving} onClick={() => void save().then((ok) => ok && onClose())}>
              Save
            </Button>
          </span>
        </div>
      }
    >
      <div className="grid gap-3">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Address" hint={provider.kind === 'anthropic' ? 'Without /v1' : 'Including /v1'}>
          <Input className="font-mono" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
        </Field>
        <Field label="API key">
          <SecretInput
            autoComplete="off"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={provider.hasApiKey ? 'Saved in the system keychain. Paste to replace.' : 'None saved. Paste one if the server needs it.'}
          />
        </Field>
        <details open={headersOpen} onToggle={(e) => setHeadersOpen(e.currentTarget.open)} className="group">
          <summary className="w-fit cursor-default rounded text-caption text-muted hover:text-fg">Extra headers{Object.keys(provider.headers).length ? ` (${Object.keys(provider.headers).length})` : ''}</summary>
          <Textarea
            rows={3}
            className="mt-2 font-mono text-caption"
            placeholder='{"X-Org": "abc"}'
            value={headers}
            onChange={(e) => {
              setHeaders(e.target.value)
              if (headersError) setHeadersError(null)
            }}
          />
          {headersError && <p role="alert" className="mt-1 text-caption text-danger-hi">{headersError}</p>}
        </details>
        <Switch checked={enabled} onChange={setEnabled} label="Use this provider" />
        {test && (
          <p className={clsx('flex items-center gap-1.5 text-caption', test.ok ? 'text-ok' : 'text-danger-hi')} role="status">
            {test.ok ? `Answered in ${test.latencyMs}ms.` : test.message}
          </p>
        )}
        {provider.models.length > 0 && <p className="text-caption text-dim">{provider.models.length} models listed. Refresh lists fetches them again.</p>}
      </div>
    </Modal>
  )
}
