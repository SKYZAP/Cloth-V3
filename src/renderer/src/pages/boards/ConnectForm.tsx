import { useState } from 'react'
import { TRACKER_NAMES, type BoardOverview, type TrackerKind } from '@shared/boards'
import { api } from '@/lib/api'
import { useApp } from '@/lib/store'
import { Button, Field, Input, SecretInput } from '@/components/ui'

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
}

export function ConnectForm({ kind, current, onConnected }: { kind: Exclude<TrackerKind, 'cloth'>; current?: TrackerKind; onConnected(o: BoardOverview): void }) {
  const [baseUrl, setBaseUrl] = useState('')
  const [workspace, setWorkspace] = useState('')
  const [email, setEmail] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = TRACKER_NAMES[kind]
  const ready = !!baseUrl.trim() && !!token.trim() && (kind === 'plane' ? !!workspace.trim() : !!email.trim())
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      const o = await api.boards.connect({
        kind,
        baseUrl: normalizeUrl(baseUrl),
        workspace: workspace.trim(),
        email: email.trim(),
        token: token.trim()
      })
      useApp.getState().toast(`Connected ${name}`, 'ok')
      onConnected(o)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-3.5">
      <Field label={kind === 'plane' ? 'Plane address' : 'Jira site'}>
        <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={kind === 'plane' ? 'https://plane.example.com' : 'https://your-team.atlassian.net'} autoFocus />
      </Field>
      {kind === 'plane' ? (
        <Field label="Workspace" hint="The workspace name in your Plane links.">
          <Input value={workspace} onChange={(e) => setWorkspace(e.target.value)} placeholder="my-team" />
        </Field>
      ) : (
        <Field label="Account email">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        </Field>
      )}
      <Field label="API token" hint={kind === 'plane' ? 'Make one in Plane: Profile settings, API tokens.' : 'Make one at id.atlassian.com: Security, API tokens.'}>
        <SecretInput value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
      </Field>
      {current && current !== kind && <p className="text-caption text-muted">Agents working on your {TRACKER_NAMES[current]} tickets stop. {current === 'cloth' ? 'The tickets stay on this computer.' : `The tickets stay in ${TRACKER_NAMES[current]}.`}</p>}
      {error && <p role="alert" className="text-caption text-danger-hi">{error}</p>}
      <Button type="submit" variant="primary" className="justify-self-end" disabled={!ready} loading={busy}>Connect {name}</Button>
    </form>
  )
}
