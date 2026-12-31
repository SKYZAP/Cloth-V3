export type RemoteDeviceKind = 'phone' | 'editor' | 'copy'

export interface RemoteDevice {
  id: string
  kind: RemoteDeviceKind
  name: string
  platform: string
  createdAt: number
  lastSeenAt: number | null
  pending: boolean
  connected: boolean
}

export interface RemoteHostAddress {
  address: string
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
