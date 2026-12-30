import { useState } from 'react'
import type { RemoteDevice, RemotePairing } from '@shared/types'
import { api, useAsync, useEvent } from '@/lib/api'
import { timeAgo } from '@/lib/format'
import { attempt } from '@/lib/store'
import { Button, CopyButton, confirmAction } from '@/components/ui'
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
