import type { BoardChoice, BoardProject, TrackerConnectInput, TrackerKind } from '@shared/boards'
import type { Kv } from '../core/db'
import type { TrackerConfig } from './trackers'

export const K_CONN = 'boards.connection'
export const K_CONNS = 'boards.connections'
const K_PROJECT = 'boards.project'
const K_LOCAL = 'boards.local'
export const KINDS: TrackerKind[] = ['cloth', 'plane', 'jira']

export interface StoredConn extends Omit<TrackerConfig, 'token' | 'kind'> {
  kind: TrackerKind
  token: string
}

export interface SavedBoard {
  conn: StoredConn
  projectId: string | null
  projects: BoardProject[]
}

type Saved = Partial<Record<TrackerKind, SavedBoard | null>>
type Store = Pick<Kv, 'get' | 'set'>

const LOCAL_CONN: StoredConn = { kind: 'cloth', baseUrl: '', token: '' }

export function adoptConnections(kv: Store): void {
  const saved = kv.get<Saved>(K_CONNS, {})
  const now = kv.get<StoredConn | null>(K_CONN, null)
  const next = { ...saved }
  if (now && JSON.stringify(saved[now.kind]?.conn) !== JSON.stringify(now)) next[now.kind] = { conn: now, projectId: kv.get<string | null>(K_PROJECT, null), projects: [] }
  const mine = kv.get<{ projects?: BoardProject[] }>(K_LOCAL, {}).projects ?? []
  if (next.cloth === undefined && mine.length) next.cloth = { conn: LOCAL_CONN, projectId: mine[0].id, projects: mine.map(({ id, name, key }) => ({ id, name, key })) }
  if (JSON.stringify(next) !== JSON.stringify(saved)) kv.set(K_CONNS, next)
}

export function savedBoard(kv: Store, kind: TrackerKind): SavedBoard | null {
  return kv.get<Saved>(K_CONNS, {})[kind] ?? null
}

export function saveBoard(kv: Store, kind: TrackerKind, board: SavedBoard | null): void {
  kv.set(K_CONNS, { ...kv.get<Saved>(K_CONNS, {}), [kind]: board })
}

export function activeKind(kv: Store): TrackerKind {
  return kv.get<StoredConn | null>(K_CONN, null)?.kind ?? 'cloth'
}

export function setActive(kv: Store, kind: TrackerKind | null): void {
  kv.set(K_CONN, kind ? (savedBoard(kv, kind)?.conn ?? null) : null)
}

export function boardChoices(kv: Store): BoardChoice[] {
  return KINDS.flatMap((kind) => (savedBoard(kv, kind)?.projects ?? []).map((p) => ({ kind, projectId: p.id, name: p.name })))
}

export function trackerConfig(input: TrackerConnectInput): TrackerConfig {
  if (input.kind === 'cloth') throw new Error('A Cloth board needs no address or token')
  const baseUrl = (input.baseUrl ?? '').trim()
  if (!/^https?:\/\//i.test(baseUrl)) throw new Error('Enter the full address, starting with https://')
  if (!input.token?.trim()) throw new Error('Enter the API token')
  if (input.kind === 'plane' && !input.workspace?.trim()) throw new Error('Enter the workspace slug (the part after the address in Plane links)')
  if (input.kind === 'jira' && !input.email?.trim()) throw new Error('Enter the email of the Jira account the token belongs to')
  return { kind: input.kind, baseUrl, workspace: input.workspace?.trim(), email: input.email?.trim(), token: input.token.trim() }
}
