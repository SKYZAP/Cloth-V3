export interface RemoteDevice {
  id: string
  name: string
  platform: string
  createdAt: number
  lastSeenAt: number | null
  /** Paired but has not connected yet (the QR code is still valid). */
  pending: boolean
  connected: boolean
}

export interface RemoteHostAddress {
  address: string
  /** 'Wi-Fi / LAN', 'Tailscale', or the adapter name. */
  label: string
  kind: 'lan' | 'tailscale' | 'other'
}

export interface RemoteStatus {
  enabled: boolean
  running: boolean
  port: number
  error: string | null
  hosts: RemoteHostAddress[]
  devices: RemoteDevice[]
  keepAwake: boolean
}

export interface RemotePairing {
  deviceId: string
  /** cloth://pair?d=… — encoded in the QR code. */
  link: string
  expiresAt: number
  hosts: RemoteHostAddress[]
}

export interface RemoteDirEntry {
  name: string
  path: string
  dir: boolean
  size?: number
}
