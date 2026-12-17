export interface ContainerSettings {
  image: string
  network: boolean
}

export const DEFAULT_CONTAINER: ContainerSettings = { image: 'node:22', network: true }

export interface ContainerStatus {
  available: boolean
  version: string | null
  error: string | null
}

export interface ContainerChange {
  path: string
  kind: 'create' | 'modify' | 'delete'
  diff: string
  added: number
  removed: number
  conflict: boolean
  binary?: boolean
}

export interface ContainerChanges {
  folder: string | null
  changes: ContainerChange[]
}

export interface ContainerPort {
  port: number
  hostPort: number | null
  url: string | null
  error?: string
}
