import { useEffect, useState } from 'react'
import clsx from 'clsx'
import type { Provider, ProviderPreset } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Field, Input, Modal } from '@/components/ui'

/** Connect a cloud account (or a server on this PC): pick a kind, fill in where and the key, test and add. */
export function AddProvider({ open, onClose, onAdded, preset: initial }: { open: boolean; onClose(): void; onAdded(p: Provider): void; preset?: string }) {
  const [presets, setPresets] = useState<ProviderPreset[]>([])
  const [preset, setPreset] = useState<ProviderPreset | null>(null)
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const choose = (p: ProviderPreset) => {
    setPreset(p)
    setName(p.label)
    setBaseUrl(p.baseUrl)
  }
  useEffect(() => {
    if (!open) return
    setApiKey('')
    void api.providers.presets().then((list) => {
      setPresets(list)
      const first = (initial && list.find((p) => p.id === initial || p.label.toLowerCase() === initial.toLowerCase())) || list[0]
      if (first) choose(first)
    })
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const add = async () => {
    if (!preset) return
    setBusy(true)
    const p = await attempt(() => api.providers.create({ name, kind: preset.kind, baseUrl, apiKey: apiKey || undefined }))
    if (p) {
      // Listing its models is the test: a wrong key or address fails here.
      const refreshed = await api.providers.refreshModels(p.id).catch((err) => {
        useApp.getState().toast(`Added, but listing its models failed: ${err instanceof Error ? err.message : err}`, 'error')
        return p
      })
      onAdded(refreshed)
      onClose()
    }
    setBusy(false)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a provider"
      width={560}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!preset || !name.trim() || !baseUrl.trim() || (preset.needsKey && !apiKey)} onClick={() => void add()}>
            Test and add
          </Button>
        </>
      }
    >
      <div className="grid gap-3.5">
        <p className="text-caption text-dim">Connect a cloud account. Its models appear in the library once the connection works.</p>
        <div role="group" aria-label="Kind" className="grid grid-cols-3 gap-2 mobile:grid-cols-2">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={preset?.id === p.id}
              title={p.hint}
              onClick={() => choose(p)}
              className={clsx(
                'min-h-10 rounded-lg border px-2 py-1 text-caption leading-tight transition-colors [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                preset?.id === p.id ? 'border-crimson-line bg-crimson-soft text-fg' : 'border-line bg-bg text-muted hover:border-line-strong hover:text-fg'
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        {preset && (
          <>
            <Field label="Name">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Address" hint={preset.kind === 'anthropic' ? 'Without /v1' : 'Including /v1'}>
              <Input className="font-mono" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
            </Field>
            <Field label={preset.needsKey ? 'API key' : 'API key (optional)'} hint="Saved in the system keychain, never in Cloth's settings file.">
              <Input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={preset.needsKey ? 'Paste your key' : 'Not needed for servers on this PC'} />
            </Field>
          </>
        )}
      </div>
    </Modal>
  )
}
