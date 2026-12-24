import { useState } from 'react'
import { Desktop } from '@phosphor-icons/react'
import { TRACKER_NAMES, type BoardOverview, type TrackerKind } from '@shared/boards'
import { api } from '@/lib/api'
import { useApp } from '@/lib/store'
import { Button, Field, Input, Segmented } from '@/components/ui'

export function ConnectForm({ onConnected, initialKind = 'cloth', current }: { onConnected(o: BoardOverview): void; initialKind?: TrackerKind; current?: TrackerKind }) {
  const toast = useApp((s) => s.toast)
  const [kind, setKind] = useState<TrackerKind>(initialKind)
  const [baseUrl, setBaseUrl] = useState('')
  const [workspace, setWorkspace] = useState('')
  const [email, setEmail] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const o = await api.boards.connect(kind === 'cloth' ? { kind } : { kind, baseUrl, workspace, email, token })
      toast(kind === 'cloth' ? 'Opened the Cloth board' : `Connected ${TRACKER_NAMES[kind]}`, 'ok')
      onConnected(o)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="flex w-full flex-col gap-3.5">
      <Segmented<TrackerKind> value={kind} onChange={(k) => { setKind(k); setError(null) }} items={[{ value: 'cloth', label: 'Cloth board' }, { value: 'plane', label: 'Plane' }, { value: 'jira', label: 'Jira' }]} />
      {kind === 'cloth' ? (
        <div className="flex items-start gap-2.5 rounded-[10px] border border-line bg-card p-3 text-[12.5px] leading-relaxed text-muted">
          <Desktop size={16} className="mt-0.5 shrink-0 text-dim" />
          <div>
            <div className="font-semibold text-fg">Offline, on this computer</div>
            Projects and tickets live in Cloth, with no account or token. Agents still use the models you pick. By default nothing is committed: the changes stay in their own copy of your code until you apply them.
          </div>
        </div>
      ) : (
        <>
          <Field label={kind === 'plane' ? 'Plane address' : 'Jira site'}>
            <Input id="board-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={kind === 'plane' ? 'https://plane.example.com' : 'https://your-team.atlassian.net'} autoFocus />
          </Field>
          {kind === 'plane' ? (
            <Field label="Workspace" hint="The workspace slug from your Plane links.">
              <Input id="board-ws" value={workspace} onChange={(e) => setWorkspace(e.target.value)} placeholder="my-team" />
            </Field>
          ) : (
            <Field label="Account email">
              <Input id="board-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </Field>
          )}
          <Field label="API token" hint={kind === 'plane' ? 'Make one in Plane under Profile settings → API tokens.' : 'Make one at id.atlassian.com → Security → API tokens.'}>
            <Input id="board-token" type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
          </Field>
        </>
      )}
      {current && current !== kind && (
        <div className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-caption text-muted">
          {current === 'cloth'
            ? `Switching closes the Cloth board, and agents working on its tickets stop. Its tickets stay on this computer for when you open it again.`
            : `Switching disconnects ${TRACKER_NAMES[current]}, and agents working on ${TRACKER_NAMES[current]} tickets stop. The tickets stay in ${TRACKER_NAMES[current]}.`}
        </div>
      )}
      {error && <div className="text-caption text-danger-hi">{error}</div>}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={busy}>{kind === 'cloth' ? 'Use the Cloth board' : `Connect ${TRACKER_NAMES[kind]}`}</Button>
      </div>
    </form>
  )
}
