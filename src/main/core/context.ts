import { randomUUID } from 'node:crypto'
import type { Db } from './db'
import { Kv } from './db'

export interface Secrets {
  encrypt(plain: string): Uint8Array
  decrypt(data: Uint8Array): string
}

export type EventChannel = 'chat' | 'workflow' | 'ingest' | 'mcp' | 'skills' | 'tools' | 'web' | 'remote' | 'export' | 'terminal' | 'mcpClients' | 'agents' | 'mcpCalls' | 'containers' | 'runs' | 'computer' | 'updates' | 'boards' | 'swatches' | 'themes' | 'languageServers' | 'formatters' | 'settings' | 'panel' | 'providers' | 'lemonade'

export interface Ctx {
  db: Db
  kv: Kv
  dataDir: string
  configDir: string
  skillsDir: string
  sidecarsDir: string
  examplesDir: string
  secrets: Secrets
  emit(channel: EventChannel, payload: unknown): void
  log(scope: string, ...args: unknown[]): void
}

export const plainSecrets: Secrets = {
  encrypt: (plain) => new TextEncoder().encode(plain),
  decrypt: (data) => new TextDecoder().decode(data)
}

export const newId = (prefix = ''): string => prefix + randomUUID().replace(/-/g, '').slice(0, 16)

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') return (err as { message: string }).message
  return typeof err === 'string' ? err : JSON.stringify(err)
}
