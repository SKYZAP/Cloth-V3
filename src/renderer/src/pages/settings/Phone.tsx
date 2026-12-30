import { useState } from 'react'
import { create } from 'zustand'
import clsx from 'clsx'
import { CaretRight, CheckCircle, DeviceMobile, PencilSimple } from '@phosphor-icons/react'
import type { RemoteDevice, RemoteHostAddress, RemotePairing } from '@shared/types'
import { api, useAsync, useEvent } from '@/lib/api'
import { timeAgo } from '@/lib/format'
import { useSyncEffect } from '@/lib/hooks'
import { closeSettingsView, openSettingsView, useSettingsPlace } from '@/lib/settings-place'
import { attempt, useApp } from '@/lib/store'
import { Button, CopyButton, IconButton, Input, Switch, confirmAction } from '@/components/ui'
import { Line, NumberInput, Row, useSettings } from './parts'

const usePairing = create<{ pairing: RemotePairing | null }>(() => ({ pairing: null }))

function useRemote() {
  const { data, setData } = useAsync(() => api.remote.status(), [], 'remote:status')
  useEvent('remote', setData)
  return { status: data, setStatus: setData }
}

async function startPairing(): Promise<void> {
  const pairing = await attempt(() => api.remote.pair())
  if (!pairing) return
  usePairing.setState({ pairing })
  openSettingsView('pair')
  void useApp.getState().loadSettings()
}

export function RemoteEnabledRow() {
  const [s, update] = useSettings()
  const { status } = useRemote()
  const problem = s.remoteEnabled && status && !status.running ? (status.error ?? 'Not running') : null
  return (
    <Row id="remoteEnabled" hint={problem && <span className="text-danger-hi">{problem}</span>}>
      <Switch checked={s.remoteEnabled} onChange={(remoteEnabled) => update({ remoteEnabled })} />
    </Row>
  )
}

export function RemoteKeepAwakeRow() {
  const [s, update] = useSettings()
  return (
    <Row id="remoteKeepAwake">
      <Switch checked={s.remoteKeepAwake} onChange={(remoteKeepAwake) => update({ remoteKeepAwake })} />
    </Row>
  )
}

export function PhonesRow() {
  const { status, setStatus } = useRemote()
  const devices = status?.devices.filter((d) => !d.pending && d.kind !== 'editor') ?? []
  const unpair = async (d: RemoteDevice) => {
    if (!(await confirmAction(`${d.name} will be disconnected and will need to scan a new code to connect again.`, { title: 'Unpair this phone?', confirmLabel: 'Unpair', danger: true }))) return
    const next = await attempt(() => api.remote.revoke(d.id))
    if (next) setStatus(next)
  }
  const rename = async (d: RemoteDevice, name: string) => {
    if (!name.trim() || name === d.name) return
    const next = await attempt(() => api.remote.rename(d.id, name))
    if (next) setStatus(next)
  }
  return (
    <>
      <Row id="phones">
        {!devices.length && <span className="text-ui text-muted">None</span>}
        <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => void startPairing()}>
          Pair a phone
        </Button>
      </Row>
      {devices.map((d) => (
        <Device key={d.id} device={d} onUnpair={() => void unpair(d)} onRename={(name) => void rename(d, name)} />
      ))}
    </>
  )
}

function Device({ device: d, onUnpair, onRename }: { device: RemoteDevice; onUnpair(): void; onRename(name: string): void }) {
  const [editing, setEditing] = useState(false)
  const done = (name: string) => {
    setEditing(false)
    onRename(name)
  }
  return (
    <Line
      name={
        <>
          <DeviceMobile size={17} weight={d.connected ? 'fill' : 'regular'} className={clsx('shrink-0', d.connected ? 'text-ok' : 'text-dim')} aria-hidden="true" />
          {editing ? (
            <Input
              autoFocus
              aria-label="Phone name"
              defaultValue={d.name}
              className="w-52"
              onBlur={(e) => done(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key !== 'Escape') return
                e.stopPropagation()
                setEditing(false)
              }}
            />
          ) : (
            d.name
          )}
        </>
      }
      hint={d.connected ? 'Connected now' : `Last seen ${timeAgo(d.lastSeenAt)}`}
    >
      <IconButton aria-label={`Rename ${d.name}`} title="Rename" onClick={() => setEditing(true)}>
        <PencilSimple size={15} />
      </IconButton>
      <Button size="sm" variant="danger" onClick={onUnpair}>
        Unpair
      </Button>
    </Line>
  )
}

export function RemotePortRow() {
  const [s, update] = useSettings()
  return (
    <Row id="remotePort">
      <NumberInput value={s.remotePort} min={1024} max={65535} onCommit={(remotePort) => update({ remotePort })} />
    </Row>
  )
}

function reachable(hosts: RemoteHostAddress[]): RemoteHostAddress[] {
  const good = hosts.filter((h) => h.kind !== 'other')
  return good.length ? good : hosts
}

const pairOpen = () => useApp.getState().settingsOpen && useSettingsPlace.getState().view === 'pair'

export function PairView() {
  const pairing = usePairing((s) => s.pairing)
  const { status } = useRemote()
  const [now, setNow] = useState(Date.now())
  const { data: qr } = useAsync(
    async () => (pairing ? (await import('qrcode')).default.toDataURL(pairing.link, { margin: 1, width: 560, errorCorrectionLevel: 'M', color: { dark: '#09090c', light: '#ffffff' } }) : undefined),
    [pairing]
  )
  useSyncEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearInterval(t)
      const waiting = usePairing.getState().pairing
      if (!waiting || pairOpen()) return
      usePairing.setState({ pairing: null })
      void attempt(() => api.remote.cancelPairing(waiting.deviceId))
    }
  }, [])

  const device = status?.devices.find((d) => d.id === pairing?.deviceId)
  const done = !!device && !device.pending
  useSyncEffect(() => {
    if (done) usePairing.setState({ pairing: null })
    if (done) setPaired(device.name)
  }, [done])
  const [paired, setPaired] = useState<string | null>(null)

  if (paired)
    return (
      <div className="flex flex-col items-center gap-3 py-12 text-center">
        <CheckCircle size={44} weight="fill" className="text-ok" />
        <p className="text-section font-semibold">{paired} is connected</p>
        <Button variant="primary" onClick={closeSettingsView}>
          Done
        </Button>
      </div>
    )
  const left = pairing ? Math.max(0, Math.round((pairing.expiresAt - now) / 1000)) : 0
  if (!pairing || !left)
    return (
      <div className="flex flex-wrap items-center gap-3 py-6">
        <p className="text-ui text-muted">{pairing ? 'This code expired.' : 'Make a code to scan with your phone.'}</p>
        <Button variant="primary" onClick={() => void startPairing()}>
          New code
        </Button>
      </div>
    )
  return (
    <div className="flex flex-wrap items-start gap-6 pt-1">
      <div className="h-[220px] w-[220px] shrink-0 overflow-hidden rounded-[10px] bg-white p-2">{qr && <img src={qr} alt="Pairing QR code" className="h-full w-full [image-rendering:pixelated]" />}</div>
      <div className="min-w-[240px] flex-1 space-y-4 text-ui">
        <ol className="list-decimal space-y-2 pl-4 text-muted">
          <li>Install the Cloth app on your Android phone.</li>
          <li>
            Tap <b className="font-semibold text-fg">Scan pairing code</b> and point it at this code.
          </li>
          <li>Keep both on the same Wi-Fi. Away from home, use Tailscale on both.</li>
        </ol>
        <p role="status" className="flex items-center gap-2 text-muted">
          <span className="pulse-crimson h-1.5 w-1.5 rounded-full bg-crimson" aria-hidden="true" />
          Waiting for your phone, {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} left
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <CopyButton text={pairing.link} label="Copy code" />
          <span className="text-caption text-dim">No camera? Paste it into the app.</span>
        </div>
        <ul className="space-y-1 text-caption text-dim">
          {reachable(pairing.hosts).map((h) => (
            <li key={h.address}>
              {h.label}: <span className="selectable">{h.address}</span>
            </li>
          ))}
          {!pairing.hosts.length && <li className="text-danger-hi">This computer isn’t on a network. Connect it to Wi-Fi first.</li>}
        </ul>
      </div>
    </div>
  )
}
