import { useState } from 'react'
import type { RemoteDevice, RemotePairing } from '@shared/types'
import { api, useAsync, useEvent } from '@/lib/api'
import { timeAgo } from '@/lib/format'
import { attempt } from '@/lib/store'
import { Button, CopyButton, Modal, Switch, confirmAction } from '@/components/ui'
import { Line, Row } from './parts'

export function EditorsRow() {
  const { data: status, setData } = useAsync(() => api.remote.status(), [], 'remote:status')
  useEvent('remote', setData)
  const [pairing, setPairing] = useState<RemotePairing | null>(null)
  const editors = status?.devices.filter((d) => d.kind === 'editor') ?? []
  const waiting = editors.some((d) => d.pending && d.id === pairing?.deviceId)
  const connect = async () => {
    const made = await attempt(() => api.remote.connectEditor())
    if (made) setPairing(made)
  }
  const disconnect = async (d: RemoteDevice) => {
    if (!(await confirmAction('Its chats stay in Cloth. You can connect it again at any time.', { title: `Disconnect ${d.name}?`, confirmLabel: 'Disconnect', danger: true }))) return
    const next = await attempt(() => api.remote.revoke(d.id))
    if (next) setData(next)
  }
  return (
    <>
      <Row
        id="editors"
        below={
          waiting &&
          pairing && (
            <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-2 text-caption text-muted">
              <span className="min-w-[180px] flex-1">VS Code should open and ask to connect. If it doesn’t, open Cloth in VS Code and paste a code.</span>
              <CopyButton text={pairing.link} label="Copy code" />
            </div>
          )
        }
      >
        <Button size="sm" onClick={() => void connect()}>
          Connect VS Code
        </Button>
      </Row>
      {editors
        .filter((d) => !d.pending)
        .map((d) => (
          <Line key={d.id} name={d.name} hint={d.connected ? 'Connected now' : `Last seen ${timeAgo(d.lastSeenAt)}`}>
            <Button size="sm" variant="danger" onClick={() => void disconnect(d)}>
              Disconnect
            </Button>
          </Line>
        ))}
    </>
  )
}

export function CopySettingsRow() {
  const [open, setOpen] = useState(false)
  return (
    <Row id="editorSettings">
      <Button size="sm" onClick={() => setOpen(true)}>
        Copy settings
      </Button>
      {open && <CopySettings onClose={() => setOpen(false)} />}
    </Row>
  )
}

function CopySettings({ onClose }: { onClose(): void }) {
  const { data: status, setData } = useAsync(() => api.remote.status(), [], 'remote:status')
  useEvent('remote', setData)
  const [withKeys, setWithKeys] = useState(false)
  const [offer, setOffer] = useState<RemotePairing | null>(null)
  const waiting = !!offer && !!status?.devices.some((d) => d.id === offer.deviceId)
  const copy = async () => {
    const made = await attempt(() => api.remote.copyToEditor(withKeys))
    if (made) setOffer(made)
  }
  const cancel = () => {
    if (waiting) void attempt(() => api.remote.cancelPairing(offer.deviceId))
    onClose()
  }
  return (
    <Modal
      open
      onClose={cancel}
      title="Copy settings to VS Code"
      footer={
        <>
          <Button onClick={cancel}>{offer && !waiting ? 'Close' : 'Cancel'}</Button>
          {!offer && (
            <Button variant="primary" onClick={() => void copy()}>
              Copy to VS Code
            </Button>
          )}
        </>
      }
    >
      {offer ? (
        <div role="status" className="flex flex-col items-start gap-3 text-ui">
          <p>{waiting ? 'VS Code should open and ask to copy the settings. If it doesn’t, open Cloth in VS Code, click Copy settings from the Cloth app and paste the code.' : 'The code is used or no longer works. VS Code says what was copied.'}</p>
          {waiting && <CopyButton text={offer.link} label="Copy code" />}
        </div>
      ) : (
        <div className="flex flex-col gap-3 text-ui">
          <p>Copies your model providers, agents, MCP servers, coding rules, and the settings for chats, helper agents, code and the web.</p>
          <p className="text-muted">Chats, memories and projects stay here. In VS Code you sign in to your accounts again.</p>
          <Switch checked={withKeys} onChange={setWithKeys} label="Include API keys" />
          <p className="text-caption text-muted">VS Code keeps the keys encrypted on this computer.</p>
        </div>
      )}
    </Modal>
  )
}
