import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { DownloadSimple, WarningCircle } from '@phosphor-icons/react'
import { contextIsGuess, type Provider, type ProviderTestResult } from '@shared/types'
import type { EvalSuiteReport } from '@shared/evals'
import { api } from '@/lib/api'
import { attempt, sameRef, useApp } from '@/lib/store'
import { Button, Field, Input, Modal, Switch, Textarea, confirmAction } from '@/components/ui'
import { DEFAULT_CASES } from '../Evals'
import { ProgressBar, active, message, progressKey } from '../run/shared'
import { ConfigureDialog } from './Configure'
import { ImagePlayground, PriceCell } from './extras'
import { useLocal } from './local'
import { CAPS, CAP_HINT, CAP_LABEL, CAP_TONE, capsLabel, ctxLabel, isRunning, priceLabel, type Row } from './rows'
import { priceCell, providerName, sameModel } from './table'
import { useModelsUi } from './ui'

type DetailDialog = 'default' | 'compare' | 'eval' | 'conn' | 'configure' | null

export function Details({ row, rows, evals, onEvalsChanged }: { row: Row; rows: Row[]; evals: EvalSuiteReport[]; onEvalsChanged(): void }) {
  const settings = useApp((s) => s.settings)
  const [dialog, setDialog] = useState<DetailDialog>(null)
  const [playground, setPlayground] = useState(false)
  const lastEval = useMemo(() => {
    for (const rep of evals) {
      const s = rep.summary.find((x) => sameRef(x.model, row.ref))
      if (s) return `${rep.name}, ${s.passed}/${s.total}`
    }
    return 'None yet'
  }, [evals, row.ref])
  const role = [
    sameRef(settings?.defaultModel, row.ref) && 'default',
    sameRef(settings?.embeddingModel, row.ref) && 'default for embeddings',
    sameRef(settings?.imageModel, row.ref) && 'default for images'
  ].filter(Boolean)
  const offers = sameModel(rows, row)
  const missing = CAPS.filter((c) => !row.caps.includes(c))

  return (
    <div className="grid content-start gap-5 p-5">
      <div className="min-w-0">
        <div className="break-all font-mono text-title font-medium" translate="no">
          {row.id}
        </div>
        {role.length > 0 && <div className="mt-1 text-ui text-crimson-text">{role.join(', ').replace(/^./, (c) => c.toUpperCase())}</div>}
      </div>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-card border border-line bg-line">
        <div className="bg-card p-3">
          <dt className="text-caption text-dim">Context</dt>
          <dd className="mt-1 font-mono text-section tabular-nums">{row.ctx ? (row.model && contextIsGuess(row.model) ? 'Not reported' : ctxLabel(row.ctx)) : '—'}</dd>
        </div>
        <div className="bg-card p-3">
          <dt className="text-caption text-dim">{row.price ? 'Per 1M, in / out' : 'Price'}</dt>
          <dd className={clsx('mt-1 tabular-nums', row.price ? 'font-mono text-section' : 'text-ui')}>{row.kind === 'cloud' && row.provider && row.model ? <PriceEdit row={row} /> : priceLabel(row)}</dd>
        </div>
      </dl>
      <div>
        <h3 className="mb-1 text-ui font-medium text-muted">Capabilities</h3>
        <ul>
          {row.caps.map((c) => (
            <li key={c} className="flex items-center gap-2.5 border-b border-line/60 py-2.5">
              <span className={clsx('shrink-0 rounded-[5px] px-1.5 text-micro leading-5', CAP_TONE[c])}>{CAP_LABEL[c]}</span>
              <span className="text-ui text-muted">{CAP_HINT[c]}</span>
            </li>
          ))}
          {missing.length > 0 && (
            <li className="flex items-center gap-2.5 py-2.5 text-ui text-dim">
              <span className="shrink-0 rounded-[5px] border border-line px-1.5 text-micro leading-5">Not included</span>
              {capsLabel(missing)}
            </li>
          )}
        </ul>
      </div>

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
          Compare in Arena
        </Button>
        <Button className="h-[34px]" onClick={() => setDialog('eval')} disabled={!!row.model?.embedding || !!row.model?.image}>
          Run an eval suite
        </Button>
        {row.model?.image && (
          <Button className="h-[34px]" onClick={() => setPlayground(true)}>
            Generate an image
          </Button>
        )}
      </div>

      <p className="text-caption text-dim">Last eval: {lastEval}</p>

      {row.provider && (
        <button type="button" onClick={() => setDialog('conn')} className="w-fit rounded py-1 text-left text-ui text-crimson-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
          Edit {row.provider.name} connection
        </button>
      )}
      {row.runner && !row.runner.builtin && <DeleteRunner row={row} />}

      <DefaultDialog open={dialog === 'default'} row={row} onClose={() => setDialog(null)} />
      <CompareDialog open={dialog === 'compare'} row={row} rows={rows} onClose={() => setDialog(null)} />
      <EvalDialog open={dialog === 'eval'} row={row} evals={evals} onDone={onEvalsChanged} onClose={() => setDialog(null)} />
      {row.provider && <ConnectionDialog open={dialog === 'conn'} provider={row.provider} onClose={() => setDialog(null)} />}
      {row.runner && <ConfigureDialog open={dialog === 'configure'} runner={row.runner} onClose={() => setDialog(null)} />}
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
  const download = useLocal((s) => active(s.progress[progressKey('model', runner.id)]))
  const logsFor = useModelsUi((s) => s.logsFor)
  const setLogsFor = useModelsUi((s) => s.setLogsFor)
  const openDialog = useModelsUi((s) => s.open)
  const [busy, setBusy] = useState(false)
  const [downloadingNow, setDownloadingNow] = useState(false)
  const running = isRunning(status)
  const ready = !!runner.serverPath && !!runner.modelPath
  const logs = logsFor === runner.id
  const canDownloadNow = !!runner.builtin && !runner.modelPath && !download

  const { dot, label } = download
    ? { dot: 'bg-info', label: `Downloading, ${download.total ? Math.floor((download.received / download.total) * 100) : 0}%` }
    : status?.state === 'running'
      ? { dot: 'bg-ok', label: 'Running' }
      : status?.state === 'starting'
        ? { dot: 'bg-warn animate-pulse motion-reduce:animate-none', label: 'Starting' }
        : status?.state === 'error'
          ? { dot: 'bg-danger', label: 'Stopped with an error' }
          : !runner.modelPath
            ? { dot: 'bg-line-strong', label: runner.builtin ? 'Ready to download' : 'No model file yet' }
            : !runner.serverPath
              ? { dot: 'bg-line-strong', label: 'Needs llama.cpp' }
              : { dot: 'bg-line-strong', label: 'Stopped' }

  const toggle = async () => {
    setBusy(true)
    await attempt(() => (running ? api.runs.stop(runner.id) : api.runs.start(runner.id)))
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

  return (
    <div className="grid gap-3 rounded-card border border-line bg-bg p-3">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className={clsx('h-2 w-2 shrink-0 rounded-full', dot)} />
        <span className="min-w-0 flex-1 text-ui" aria-live="polite">
          {label}
        </span>
        {canDownloadNow ? (
          <Button size="sm" variant="primary" icon={<DownloadSimple size={13} />} loading={downloadingNow} onClick={() => void startDownload()}>
            Download now
          </Button>
        ) : download ? (
          <Button size="sm" variant="ghost" onClick={() => void attempt(() => api.runs.cancelDownload(runner.id))}>
            Cancel
          </Button>
        ) : !runner.serverPath ? (
          <Button size="sm" onClick={() => openDialog('engine')}>
            Set up
          </Button>
        ) : (
          <Button size="sm" loading={busy} disabled={!running && !ready} onClick={() => void toggle()}>
            {running ? 'Stop' : 'Start'}
          </Button>
        )}
      </div>
      {download && <ProgressBar p={download} label={runner.source ? `${runner.source.quant} from ${runner.source.repo}` : runner.name} onCancel={() => void attempt(() => api.runs.cancelDownload(runner.id))} />}
      {!runner.modelPath && runner.builtin && runner.source && !download && (
        <p className="text-caption text-dim">
          Downloads <span className="font-mono text-muted">{runner.source.quant}</span> from <span className="font-mono text-muted">{runner.source.repo}</span> using Cloth&apos;s optimized llama.cpp preset.
          {!runner.serverPath && (
            <>
              {' '}
              <button type="button" onClick={() => openDialog('engine')} className="text-crimson-text hover:underline">
                Install llama.cpp
              </button>
            </>
          )}
        </p>
      )}
      {status?.state === 'error' && status.error && <p className="selectable line-clamp-4 whitespace-pre-wrap break-words text-caption text-danger-hi">{status.error}</p>}
      <div className="flex gap-2">
        <Button size="sm" variant="outline" className="h-[30px] flex-1" onClick={onConfigure}>
          Configure
        </Button>
        <Button size="sm" variant="outline" aria-pressed={logs} className={clsx('h-[30px] flex-1', logs && 'bg-elev-2 text-fg')} onClick={() => setLogsFor(logs ? null : runner.id)}>
          {logs ? 'Hide logs' : 'Show logs'}
        </Button>
      </div>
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
      className="w-fit rounded py-1 text-ui text-dim hover:text-danger-hi disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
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
  const kind = row.model?.image ? 'images' : row.model?.embedding || row.runner?.mode === 'embedding' ? 'embeddings' : 'chat'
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
              await updateSettings(kind === 'images' ? { imageModel: row.ref } : kind === 'embeddings' ? { embeddingModel: row.ref } : { defaultModel: row.ref })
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
        ) : kind === 'embeddings' ? (
          <li>New knowledge collections index with it. Existing ones keep their model.</li>
        ) : (
          <li>Chats that make pictures use it.</li>
        )}
        {row.runner && <li>It answers only while it runs on this PC.</li>}
      </ul>
    </Modal>
  )
}

const MAX_ARENA = 3

function CompareDialog({ open, row, rows, onClose }: { open: boolean; row: Row; rows: Row[]; onClose(): void }) {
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
  useEffect(() => {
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
          <span className="mt-0.5 block text-caption font-normal text-dim">Pick up to {MAX_ARENA} models. The Arena opens with them side by side.</span>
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
            Open Arena with {picked.length} models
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
                  <span className="shrink-0 text-caption text-dim">{can ? r.source : r.runner ? 'Start it first' : 'Provider is off'}</span>
                </label>
              </li>
            )
          })}
        </ul>
      </div>
    </Modal>
  )
}

function EvalDialog({ open, row, evals, onDone, onClose }: { open: boolean; row: Row; evals: EvalSuiteReport[]; onDone(): void; onClose(): void }) {
  const providers = useApp((s) => s.providers)
  const suites = [{ name: 'Core quality suite', cases: DEFAULT_CASES }]
  const [suite, setSuite] = useState(suites[0].name)
  const callable = row.runner ? providers.some((p) => p.runnerId === row.runner!.id) : !!row.provider?.enabled
  const lastRun = (name: string) => evals.find((e) => e.name === name)
  const run = () => {
    const s = suites.find((x) => x.name === suite)!
    onClose()
    useApp.getState().toast(`Running ${s.name} on ${row.id}…`, 'info')
    void api.evals.runSuite({ name: s.name, models: [row.ref], cases: s.cases }).then(
      (rep) => {
        onDone()
        const sum = rep.summary[0]
        useApp.getState().notify({
          title: 'Eval finished',
          text: `${s.name}: ${row.id} passed ${sum?.passed ?? 0} of ${sum?.total ?? s.cases.length}.`,
          kind: 'ok',
          actions: [{ label: 'Open Evals', primary: true, run: () => useApp.getState().setPage('evals') }]
        })
        useApp.getState().toast(`${s.name} finished: ${sum?.passed ?? 0} of ${sum?.total ?? s.cases.length} passed`, 'ok', { label: 'Open Evals', run: () => useApp.getState().setPage('evals') })
      },
      (err) => useApp.getState().toast(`${s.name} failed: ${message(err)}`, 'error')
    )
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      width={540}
      title={
        <span>
          Run an eval suite on <span translate="no">{row.id}</span>
          <span className="mt-0.5 block text-caption font-normal text-dim">Choose which suite to run.</span>
        </span>
      }
      footer={
        <Footer onCancel={onClose}>
          <Button variant="primary" disabled={!callable} title={callable ? undefined : row.runner ? 'Start it first' : 'Turn its provider on first'} onClick={run}>
            Run suite
          </Button>
        </Footer>
      }
    >
      <fieldset className="grid gap-2">
        <legend className="sr-only">Suite</legend>
        {suites.map((s) => {
          const last = lastRun(s.name)
          return (
            <label key={s.name} className={clsx('flex items-center gap-2.5 rounded-card border px-3 py-2.5', suite === s.name ? 'border-line-strong' : 'border-line')}>
              <input type="radio" name="suite" checked={suite === s.name} onChange={() => setSuite(s.name)} className="h-4 w-4 accent-[var(--color-crimson)]" />
              <span>
                <span className="block text-ui">{s.name}</span>
                <span className="mt-0.5 block text-caption text-dim">
                  {s.cases.length} cases, {last ? `last run ${new Date(last.finishedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : 'never run'}
                </span>
              </span>
            </label>
          )
        })}
        {!callable && (
          <p className="flex items-center gap-1.5 text-caption text-warn">
            <WarningCircle size={13} aria-hidden="true" />
            {row.runner ? 'Start the model first: evals call it while it runs.' : 'Its provider is off.'}
          </p>
        )}
        <p className="text-caption text-dim">Results open in the Evals tab when the run finishes. Make and edit suites there.</p>
      </fieldset>
    </Modal>
  )
}

function ConnectionDialog({ open, provider, onClose }: { open: boolean; provider: Provider; onClose(): void }) {
  const loadProviders = useApp((s) => s.loadProviders)
  const [name, setName] = useState(provider.name)
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl)
  const [apiKey, setApiKey] = useState('')
  const [enabled, setEnabled] = useState(provider.enabled)
  const [headers, setHeaders] = useState('')
  const [test, setTest] = useState<ProviderTestResult | null>(null)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!open) return
    setName(provider.name)
    setBaseUrl(provider.baseUrl)
    setApiKey('')
    setEnabled(provider.enabled)
    setHeaders(Object.keys(provider.headers).length ? JSON.stringify(provider.headers, null, 2) : '')
    setTest(null)
  }, [open, provider.id])

  const save = async (): Promise<boolean> => {
    let parsed: Record<string, string>
    try {
      parsed = headers.trim() ? JSON.parse(headers) : {}
    } catch {
      useApp.getState().toast('Extra headers must be JSON, like {"X-Org": "abc"}', 'error')
      return false
    }
    setSaving(true)
    const ok = await attempt(() => api.providers.update(provider.id, { name, baseUrl, enabled, headers: parsed, apiKey: apiKey || undefined }))
    setSaving(false)
    if (!ok) return false
    setApiKey('')
    await loadProviders()
    return true
  }
  const runTest = async () => {
    setTesting(true)
    if (await save()) setTest(await api.providers.test(provider.id))
    setTesting(false)
  }
  const remove = async () => {
    if (!(await confirmAction(`Chats using ${provider.name} will need a new model.`, { title: `Remove ${provider.name}?`, confirmLabel: 'Remove', danger: true }))) return
    if (await attempt(() => api.providers.remove(provider.id).then(() => true))) {
      await loadProviders()
      useModelsUi.getState().setSource({ kind: 'all' })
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
          <Input
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={provider.hasApiKey ? 'Saved in the system keychain. Paste to replace.' : 'None saved. Paste one if the server needs it.'}
          />
        </Field>
        <details className="group">
          <summary className="w-fit cursor-default rounded text-caption text-muted hover:text-fg">Extra headers{Object.keys(provider.headers).length ? ` (${Object.keys(provider.headers).length})` : ''}</summary>
          <Textarea rows={3} className="mt-2 font-mono text-caption" placeholder='{"X-Org": "abc"}' value={headers} onChange={(e) => setHeaders(e.target.value)} />
        </details>
        <Switch checked={enabled} onChange={setEnabled} label="Use this provider" />
        {test && (
          <p className={clsx('flex items-center gap-1.5 text-caption', test.ok ? 'text-ok' : 'text-danger-hi')} role="status">
            {test.ok ? `Answered in ${test.latencyMs}ms.` : test.message}
          </p>
        )}
        {provider.models.length > 0 && <p className="text-caption text-dim">{provider.models.length} models listed. Refresh above the list fetches them again.</p>}
      </div>
    </Modal>
  )
}
