export type AskBeforeSending = 'never' | 'chat' | 'each'

export type SentKind = 'model' | 'web' | 'app' | 'cloth'

export type SentFilter = 'all' | 'chats' | 'cloth'

export interface SentEntry {
  id: string
  at: number
  host: string
  what: string
  why: string
  kind: SentKind
  network: 'internet' | 'lan'
  chatId: string | null
  chatTitle: string | null
  times: number
  bytes: number
}

export interface SentSummary {
  chats: number
  total: number
  since: number | null
}

export interface BackupStatus {
  folder: string
  last: { path: string; at: number; bytes: number; leftOut?: string[] } | null
  previous: { at: number } | null
  failure: string | null
}

export interface BackupPreview {
  path: string
  createdAt: number
  appVersion: string
  locked: boolean
  bytes: number
  chats: number
  projects: number
  agents: number
  skills: number
  memories: number
  automations: number
}
