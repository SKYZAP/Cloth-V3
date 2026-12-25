import { useEffect, useState } from 'react'
import clsx from 'clsx'
import type { DetectedProvider, Provider, ProviderEvent, ProviderPreset } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Field, Input, Modal } from '@/components/ui'
import { ON_HERE } from './words'

const GROUPS: { label: string; categories: NonNullable<ProviderPreset['category']>[] }[] = [
  { label: 'Cloud', categories: ['cloud'] },
  { label: 'On your network', categories: ['local', 'gateway'] }
]

export function AddProvider({ open, onClose, onAdded, preset: initial }: { open: boolean; onClose(): void; onAdded(p: Provider): void; preset?: string }) {
  const [presets, setPresets] = useState<ProviderPreset[]>([])
  const [detected, setDetected] = useState<DetectedProvider[]>([])
  const [preset, setPreset] = useState<ProviderPreset | null>(null)
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [oauthBusy, setOauthBusy] = useState(false)
  const [oauthNote, setOauthNote] = useState<string | null>(null)
  const [oauthUrl, setOauthUrl] = useState<string | null>(null)
  const [oauthPrompt, setOauthPrompt] = useState<{ id: string; message: string; placeholder?: string; secret?: boolean; options?: { id: string; label: string }[] } | null>(null)
  const [oauthInput, setOauthInput] = useState('')

  const choose = (p: ProviderPreset) => {
    setPreset(p)
    setName(p.label)
    setBaseUrl(p.baseUrl)
    setOauthNote(null)
    setOauthUrl(null)
    setOauthPrompt(null)
  }

  useEffect(() => {
    if (!open) return
    setApiKey('')
    setOauthNote(null)
    setOauthUrl(null)
    setOauthPrompt(null)
    setOauthInput('')
    void api.providers.presets().then((list) => {
      setPresets(list)
      const first = (initial && list.find((p) => p.id === initial || p.label.toLowerCase() === initial.toLowerCase())) || list[0]
      if (first) choose(first)
    })
    void api.providers.detect().then((found) => setDetected(found.filter((d) => !d.alreadyConnected)), () => setDetected([]))
  }, [open])

  useEvent('providers', (e: ProviderEvent) => {
    if (!open || e.type !== 'oauth') return
    if (e.status === 'device_code' && e.userCode) {
      if (e.verificationUri) setOauthUrl(e.verificationUri)
      setOauthNote(`Enter the code ${e.userCode} in your browser.`)
    } else if (e.status === 'auth_url') {
      if (e.url) setOauthUrl(e.url)
      setOauthNote(e.message || 'Complete sign-in in your browser…')
    } else if (e.status === 'progress' || e.status === 'info') {
      if (e.message) setOauthNote(e.message)
    } else if (e.status === 'prompt' && e.promptId) {
      setOauthPrompt({ id: e.promptId, message: e.message || 'Paste sign-in code', placeholder: e.placeholder, secret: e.secret, options: e.options })
    } else if (e.status === 'done' || e.status === 'error') {
      setOauthPrompt(null)
      setOauthUrl(null)
      if (e.status === 'error' && e.message) setOauthNote(e.message)
    }
  })

  const add = async () => {
    if (!preset) return
    setBusy(true)
    const p = await attempt(() => api.providers.create({ name, kind: preset.kind, baseUrl, apiKey: apiKey || undefined }))
    if (p) {
      const refreshed = await api.providers.refreshModels(p.id).catch((err) => {
        useApp.getState().toast(`Added, but listing its models failed: ${err instanceof Error ? err.message : err}`, 'error')
        return p
      })
      onAdded(refreshed)
      onClose()
    }
    setBusy(false)
  }

  const quickConnect = async (d: DetectedProvider) => {
    setBusy(true)
    const p = await attempt(() => api.providers.create({ name: d.name, kind: d.kind, baseUrl: d.baseUrl }))
    if (p) {
      const refreshed = await api.providers.refreshModels(p.id).catch(() => p)
      onAdded(refreshed)
      onClose()
    }
    setBusy(false)
  }

  const signInOAuth = async () => {
    if (!preset?.builtinProviderId) return
    setOauthBusy(true)
    setOauthUrl(null)
    setOauthNote('Opening browser for sign-in…')
    const p = await attempt(() => api.providers.loginOAuth(preset.builtinProviderId!))
    setOauthBusy(false)
    if (p) {
      onAdded(p)
      onClose()
    }
  }

  const submitPrompt = async (value = oauthInput.trim()) => {
    if (!oauthPrompt || !value) return
    await attempt(() => api.providers.submitOAuthInput(oauthPrompt.id, value))
    setOauthPrompt(null)
    setOauthInput('')
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (oauthBusy && preset?.builtinProviderId) void api.providers.cancelOAuth(preset.builtinProviderId)
        onClose()
      }}
      title="Add a provider"
      width={620}
      footer={
        <>
          <Button
            variant="ghost"
            onClick={() => {
              if (oauthBusy && preset?.builtinProviderId) void api.providers.cancelOAuth(preset.builtinProviderId)
              onClose()
            }}
          >
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={oauthBusy || !preset || !name.trim() || !baseUrl.trim() || (preset.needsKey && !apiKey)} onClick={() => void add()}>
            Test and add
          </Button>
        </>
      }
    >
      <div className="grid gap-3.5">
        {detected.length > 0 && (
          <div className="grid gap-1.5 rounded-lg border border-line bg-card p-2.5">
            <span className="text-micro font-medium text-muted">{ON_HERE}</span>
            <div className="grid gap-1.5">
              {detected.slice(0, 4).map((d) => (
                <div key={`${d.source}:${d.id}`} className="flex items-center justify-between gap-2 text-caption">
                  <span className="min-w-0 truncate">
                    <span className="font-medium text-fg">{d.name}</span> <span className="text-dim">{d.detail}</span>
                  </span>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void quickConnect(d)}>
                    Connect
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid gap-3">
          {GROUPS.map((g) => (
            <div key={g.label} role="group" aria-label={g.label} className="grid gap-1.5">
              <span className="text-caption font-medium text-muted">{g.label}</span>
              <div className="grid grid-cols-4 gap-1.5 mobile:grid-cols-2">
                {presets
                  .filter((p) => g.categories.includes(p.category ?? 'cloud'))
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={preset?.id === p.id}
                      title={p.hint}
                      onClick={() => choose(p)}
                      className={clsx(
                        'min-h-9 rounded-lg mobile:min-h-11 border px-2 py-1 text-caption leading-tight transition-colors [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                        preset?.id === p.id ? 'border-crimson-line bg-crimson-soft text-fg' : 'border-line bg-bg text-muted hover:border-line-strong hover:text-fg'
                      )}
                    >
                      {p.label}
                    </button>
                  ))}
              </div>
            </div>
          ))}
        </div>

        {preset && (
          <>
            {preset.oauth && preset.builtinProviderId && (
              <div className="grid gap-2 rounded-lg border border-line bg-card p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-caption text-muted">
                    Use your <span className="font-medium text-fg">{preset.label}</span> account.
                  </div>
                  <Button size="sm" variant="primary" loading={oauthBusy} onClick={() => void signInOAuth()}>
                    Sign in with {preset.label}
                  </Button>
                </div>
                {oauthNote && <p className="font-mono text-micro text-dim">{oauthNote}</p>}
                {oauthUrl && (
                  <div>
                    <Button size="sm" variant="outline" onClick={() => void api.app.openExternal(oauthUrl)}>
                      Open in browser
                    </Button>
                  </div>
                )}
                {oauthPrompt && (
                  oauthPrompt.options?.length ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {oauthPrompt.options.map((opt) => (
                        <Button key={opt.id} size="sm" variant="outline" onClick={() => void submitPrompt(opt.id)}>
                          {opt.label}
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Input
                        type={oauthPrompt.secret ? 'password' : 'text'}
                        value={oauthInput}
                        onChange={(e) => setOauthInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            void submitPrompt()
                          }
                        }}
                        placeholder={oauthPrompt.placeholder || oauthPrompt.message}
                      />
                      <Button size="sm" variant="primary" onClick={() => void submitPrompt()}>
                        Continue
                      </Button>
                    </div>
                  )
                )}
              </div>
            )}

            <Field label="Name">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Address" hint={preset.kind === 'anthropic' ? 'Without /v1' : preset.kind === 'google' ? 'Gemini v1beta endpoint' : 'Including /v1'}>
              <Input className="font-mono" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
            </Field>
            <Field label={preset.needsKey ? 'API key' : 'API key (optional)'} hint="Kept in the system keychain.">
              <Input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={preset.needsKey ? 'Paste your key' : ''} />
            </Field>
          </>
        )}
      </div>
    </Modal>
  )
}
