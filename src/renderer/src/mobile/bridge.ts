import { create } from 'zustand'
import { RemoteClient, type RemoteInfo, type RemoteState } from '@shared/remote-client'
import { decodePairing, type PairingPayload } from '@shared/remote'
import { deviceName, getPref, native, onResume, openExternal, setPref, shareImage } from './native'

/**
 * The phone's window.cloth: the same invoke/onEvent bridge the desktop preload exposes, carried over
 * the encrypted remote connection instead of Electron IPC. installBridge() runs from the phone entry
 * (./install) before anything else loads.
 */

const PAIRING_KEY = 'cloth.pairing'
const PAIRINGS_KEY = 'cloth.pairings'
const HOST_KEY = 'cloth.lastHost'

export type ConnectionState = RemoteState | 'loading' | 'unconfigured'

interface Connection {
  state: ConnectionState
  pairing: PairingPayload | null
  /** All saved PC pairings on this phone so users can switch between machines without re-pairing. */
  pairings: PairingPayload[]
  info: RemoteInfo | null
  /** Bumped after a reconnect so views can refresh quietly without remounting or losing drafts. */
  generation: number
}

export const useConnection = create<Connection>(() => ({ state: 'loading', pairing: null, pairings: [], info: null, generation: 0 }))

async function loadSavedPairings(): Promise<PairingPayload[]> {
  const raw = await getPref(PAIRINGS_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as PairingPayload[]).filter((p) => p && typeof p.id === 'string' && typeof p.k === 'string') : []
  } catch {
    return []
  }
}

async function persistPairings(list: PairingPayload[], active: PairingPayload | null): Promise<void> {
  await setPref(PAIRINGS_KEY, list.length ? JSON.stringify(list) : null)
  await setPref(PAIRING_KEY, active ? JSON.stringify(active) : null)
}

const listeners = new Set<(channel: string, payload: unknown) => void>()
let client: RemoteClient | null = null
/** A call failed while the PC was unreachable, so what's on screen may be incomplete: reload when it's back. */
let missedCalls = false

/** Phone replacements for desktop-only calls, registered by UI hosts (folder picker, image viewer). */
export const mobileHooks: {
  pickPaths: ((opts: { directory?: boolean; multiple?: boolean; title?: string }) => Promise<string[]>) | null
  openImage: ((id: string) => void) | null
  notify: ((text: string, kind?: 'ok' | 'error' | 'info') => void) | null
} = { pickPaths: null, openImage: null, notify: null }

function start(pairing: PairingPayload, preferHost: string | null, name: string): RemoteClient {
  client?.close()
  const c = new RemoteClient(pairing, {
    name,
    platform: native ? 'android' : 'web',
    preferHost,
    onEvent: (channel, payload) => listeners.forEach((l) => l(channel, payload)),
    onState: (state, info) => {
      if (c !== client) return
      if (state === 'online' && info.host) void setPref(HOST_KEY, info.host)
      const reload = state === 'online' && (info.reconnected || missedCalls)
      if (state === 'online') missedCalls = false
      useConnection.setState((s) => ({ state, info: { ...info }, generation: reload ? s.generation + 1 : s.generation }))
    }
  })
  client = c
  useConnection.setState({ state: 'connecting' })
  c.connect()
  return c
}

export async function initConnection(): Promise<void> {
  const saved = await loadSavedPairings()
  const raw = await getPref(PAIRING_KEY)
  if (!raw && !saved.length) return useConnection.setState({ state: 'unconfigured', pairings: [] })
  try {
    const pairing = raw ? (JSON.parse(raw) as PairingPayload) : saved[0]
    const pairings = saved.some((p) => p.id === pairing.id) ? saved : [pairing, ...saved]
    if (pairings.length !== saved.length) await setPref(PAIRINGS_KEY, JSON.stringify(pairings))
    useConnection.setState({ pairing, pairings })
    start(pairing, await getPref(HOST_KEY), await deviceName())
  } catch {
    useConnection.setState({ state: 'unconfigured', pairings: saved })
  }
}

/** Pairs with the code from the desktop's QR. Resolves once connected; throws with the reason otherwise. */
export async function pairWith(text: string): Promise<void> {
  const prevPairing = useConnection.getState().pairing
  const pairing = decodePairing(text)
  const c = start(pairing, null, await deviceName())
  await new Promise<void>((resolve, reject) => {
    const unsub = useConnection.subscribe((s) => {
      if (c !== client) return
      if (s.state === 'online') {
        unsub()
        resolve()
      } else if (s.state === 'unpaired' || s.state === 'offline') {
        unsub()
        c.close()
        client = null
        if (prevPairing) {
          useConnection.setState({ pairing: prevPairing })
          void deviceName().then((name) => start(prevPairing, null, name))
        } else {
          useConnection.setState({ state: 'unconfigured', pairing: null })
        }
        reject(new Error(s.state === 'unpaired' ? 'Your PC refused this code — it may have expired. Make a new one in Settings → Phone.' : (s.info?.error ?? "Couldn't reach your PC")))
      }
    })
  })
  const cur = useConnection.getState().pairings
  const pairings = [pairing, ...cur.filter((p) => p.id !== pairing.id)]
  await persistPairings(pairings, pairing)
  useConnection.setState({ pairing, pairings })
}

/** Switch to another previously paired PC without losing saved credentials. */
export async function switchPairing(id: string): Promise<void> {
  const { pairings, pairing } = useConnection.getState()
  const target = pairings.find((p) => p.id === id)
  if (!target || target.id === pairing?.id) return
  await setPref(PAIRING_KEY, JSON.stringify(target))
  await setPref(HOST_KEY, null)
  useConnection.setState((s) => ({ pairing: target, info: null, generation: s.generation + 1 }))
  start(target, null, await deviceName())
}

export async function forgetPairing(id?: string): Promise<void> {
  const { pairings, pairing } = useConnection.getState()
  const targetId = id ?? pairing?.id
  const rest = targetId ? pairings.filter((p) => p.id !== targetId) : []
  if (!targetId || targetId === pairing?.id) {
    client?.close()
    client = null
    await setPref(HOST_KEY, null)
    const next = rest[0] ?? null
    await persistPairings(rest, next)
    if (next) {
      useConnection.setState((s) => ({ pairing: next, pairings: rest, info: null, generation: s.generation + 1 }))
      start(next, null, await deviceName())
    } else {
      useConnection.setState({ state: 'unconfigured', pairing: null, pairings: [], info: null })
    }
    return
  }
  await persistPairings(rest, pairing)
  useConnection.setState({ pairings: rest })
}

export function reconnectNow(): void {
  client?.nudge()
}

async function route(path: string, args: unknown[]): Promise<unknown> {
  switch (path) {
    case 'app.pickPaths':
      if (!mobileHooks.pickPaths) throw new Error('Folder picker unavailable')
      return mobileHooks.pickPaths((args[0] ?? {}) as { directory?: boolean })
    case 'app.openExternal':
      return openExternal(String(args[0]))
    case 'app.openPath':
      mobileHooks.notify?.('That opens on your PC — use Cloth there to see the folder.', 'info')
      return undefined
    case 'images.open':
      mobileHooks.openImage?.(String(args[0]))
      return undefined
    case 'images.saveAs': {
      const id = String(args[0])
      const img = (await call('remote.imageData', [id])) as { mime: string; data: string } | null
      if (!img) throw new Error('Image not found')
      await shareImage(img.data, img.mime, `cloth-${id}.${img.mime.split('/')[1] ?? 'png'}`)
      return null
    }
  }
  return call(path, args)
}

function call(path: string, args: unknown[]): Promise<unknown> {
  if (!client) return Promise.reject(new Error('Not paired with a PC'))
  return client.call(path, args)
}

export function installBridge(): void {
  window.cloth = {
    invoke: async (path, args) => {
      try {
        return { ok: true, value: await route(path, args ?? []) }
      } catch (err) {
        if (useConnection.getState().state !== 'online') missedCalls = true
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
    onEvent: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    platform: 'android',
    remote: true
  }
  document.documentElement.classList.add('mobile')
  onResume(() => client?.nudge())
}
