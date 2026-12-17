export interface ContainerSettings {
  /** Docker image, e.g. node:22 or python:3.12. */
  image: string
  /** Let commands reach the internet (package installs). */
  network: boolean
}

export const DEFAULT_CONTAINER: ContainerSettings = { image: 'node:22', network: true }

/** Docker on this PC, as Cloth sees it. */
export interface ContainerStatus {
  available: boolean
  /** Docker Engine version when it is running. */
  version: string | null
  /** Why containers can't run right now (not installed, not started, …). */
  error: string | null
}

/** A file that differs between a chat's container copy and the real folder. */
export interface ContainerChange {
  path: string
  kind: 'create' | 'modify' | 'delete'
  diff: string
  added: number
  removed: number
  /** The real folder's file also changed since the copy was made: applying would overwrite that. */
  conflict: boolean
  binary?: boolean
}

export interface ContainerChanges {
  /** The real folder the copy came from (null = the chat has no folder; nothing to apply to). */
  folder: string | null
  changes: ContainerChange[]
}

/** A server listening inside a chat's container, opened on this PC. */
export interface ContainerPort {
  /** Port inside the container. */
  port: number
  /** Port on this PC's 127.0.0.1 (null when it couldn't be opened). */
  hostPort: number | null
  url: string | null
  error?: string
}
