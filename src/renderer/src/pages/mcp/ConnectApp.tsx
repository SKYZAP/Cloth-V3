import { useState } from 'react'
import { Plus } from '@phosphor-icons/react'
import type { AppAccess, McpKey, McpStatus } from '@shared/types'
import { SETUPS, appSetup, setupFor, type SetupFor } from '@shared/mcp-setup'
import { api } from '@/lib/api'
import { attempt } from '@/lib/store'
import { Button, Field, Input, Modal, Select, Switch } from '@/components/ui'
import { CopyIcon } from './CopyIcon'

export type ConnectWhat = { name?: string; id?: string }

const START: AppAccess = { read: true, run: true, change: false }

export const ABILITIES: { id: keyof AppAccess; label: string }[] = [
  { id: 'read', label: 'Search knowledge and skills' },
  { id: 'run', label: 'Run automations' },
  { id: 'change', label: 'Create or change agents and tools' }
]

export function AccessSwitches({ can, onChange, disabled }: { can: AppAccess; onChange(can: AppAccess): void; disabled?: boolean }) {
  return (
    <ul className="grid gap-2.5">
      {ABILITIES.map((a) => (
        <li key={a.id} className="flex items-center justify-between gap-3 text-ui">
          <span>{a.label}</span>
          <Switch checked={can[a.id]} disabled={disabled} ariaLabel={a.label} onChange={(v) => onChange({ ...can, [a.id]: v })} />
        </li>
      ))}
    </ul>
  )
}

export function ConnectApp({ what, url, onClose, onStatus }: { what: ConnectWhat; url: string; onClose(): void; onStatus(s: McpStatus): void }) {
  const [made, setMade] = useState<McpKey | null>(null)
  const [app, setApp] = useState<SetupFor>(() => (what.name ? setupFor(what.name) : 'claude-code'))
  const [typed, setTyped] = useState(() => (what.name && setupFor(what.name) === 'other' ? what.name : ''))
  const [can, setCan] = useState<AppAccess>(START)
  const [busy, setBusy] = useState(false)
  const setup = SETUPS.find((x) => x.id === app)!
  const name = what.id ? (what.name ?? '') : app === 'other' ? typed.trim() : setup.name

  const connect = async () => {
    setBusy(true)
    const key = await attempt(() => api.mcp.connectApp(what.id ? { name, id: what.id } : { name, can }))
    setBusy(false)
    if (!key) return
    setMade(key)
    onStatus(key.status)
  }

  return (
    <Modal
      open
      onClose={onClose}
      width={600}
      title={made ? `Set up ${name}` : what.id ? `Give ${name} a key` : 'Connect an app'}
      footer={
        made ? (
          <Button variant="primary" onClick={onClose}>
            I’ve added it
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" icon={<Plus size={13} />} loading={busy} disabled={!name} onClick={() => void connect()}>
              Make its key
            </Button>
          </>
        )
      }
    >
      <ConnectAppFields what={what} url={url} app={app} setApp={setApp} typed={typed} setTyped={setTyped} can={can} setCan={setCan} made={made} where={setup.where} />
    </Modal>
  )
}

export function ConnectAppBody({ what, url, onDone, onStatus }: { what: ConnectWhat; url: string; onDone(): void; onStatus(s: McpStatus): void }) {
  const [app, setApp] = useState<SetupFor>(() => (what.name ? setupFor(what.name) : 'claude-code'))
  const [typed, setTyped] = useState(() => (what.name && setupFor(what.name) === 'other' ? what.name : ''))
  const [can, setCan] = useState<AppAccess>(START)
  const [made, setMade] = useState<McpKey | null>(null)
  const [busy, setBusy] = useState(false)
  const setup = SETUPS.find((x) => x.id === app)!
  const name = what.id ? (what.name ?? '') : app === 'other' ? typed.trim() : setup.name

  const connect = async () => {
    setBusy(true)
    const key = await attempt(() => api.mcp.connectApp(what.id ? { name, id: what.id } : { name, can }))
    setBusy(false)
    if (!key) return
    setMade(key)
    onStatus(key.status)
  }

  return (
    <div className="grid gap-4">
      <div className="rounded-xl border border-line bg-card p-4">
        <ConnectAppFields what={what} url={url} app={app} setApp={setApp} typed={typed} setTyped={setTyped} can={can} setCan={setCan} made={made} where={setup.where} />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {made ? (
          <Button variant="primary" onClick={onDone}>
            I’ve added it
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onDone}>
              Cancel
            </Button>
            <Button variant="primary" icon={<Plus size={13} />} loading={busy} disabled={!name} onClick={() => void connect()}>
              Make its key
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

function ConnectAppFields({
  what,
  url,
  app,
  setApp,
  typed,
  setTyped,
  can,
  setCan,
  made,
  where
}: {
  what: ConnectWhat
  url: string
  app: SetupFor
  setApp(a: SetupFor): void
  typed: string
  setTyped(t: string): void
  can: AppAccess
  setCan(c: AppAccess): void
  made: McpKey | null
  where: string
}) {
  return (
    <div className="grid gap-4">
      <Field label="App">
        <Select value={app} onChange={(e) => setApp(SETUPS.find((x) => x.id === e.target.value)?.id ?? 'other')}>
          {SETUPS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </Select>
      </Field>
      {!made && !what.id && app === 'other' && (
        <Field label="Name">
          <Input value={typed} maxLength={60} onChange={(e) => setTyped(e.target.value)} placeholder="My script" />
        </Field>
      )}
      {!made && !what.id && (
        <div className="grid gap-2.5">
          <h3 className="text-ui font-semibold">What it can do</h3>
          <AccessSwitches can={can} onChange={setCan} />
        </div>
      )}
      {!made && what.id && <p className="text-ui text-muted">It keeps working as it does now until it first uses the key. After that, it always needs the key.</p>}
      {made && (
        <>
          <p role="status" className="rounded-card border border-warn/35 bg-warn/5 px-3 py-2 text-ui">
            Copy this now. Cloth shows the key once and keeps only a fingerprint of it.
          </p>
          <div className="grid gap-1.5">
            <p className="text-ui text-muted">{where}</p>
            <Copyable text={appSetup(app, url, made.key)} label="Copy setup" />
          </div>
          <div className="grid gap-1.5">
            <h3 className="text-ui font-semibold">Only the key</h3>
            <Copyable text={made.key} label="Copy key" />
          </div>
        </>
      )}
    </div>
  )
}

function Copyable({ text, label }: { text: string; label: string }) {
  return (
    <div className="relative">
      <pre className="selectable max-h-[220px] overflow-auto whitespace-pre-wrap break-all rounded-card border border-line bg-panel p-3 pr-11 font-mono text-caption leading-relaxed text-muted" translate="no">
        {text}
      </pre>
      <div className="absolute right-2 top-2">
        <CopyIcon text={text} label={label} />
      </div>
    </div>
  )
}
