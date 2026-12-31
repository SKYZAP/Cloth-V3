import { readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { isSecretName } from '@shared/secret-fields'
import { stripJsonComments } from './config-files'
import { json, tx, type Db } from './db'
import { mapSecrets, mapUrlSecrets } from './secret-fields'

const HERE_ONLY_KV = ['mcpToken', 'mcpApps', 'mcp.appKeys', 'mcp.appKeysMoved', 'remoteDevices', 'sent.allowed']
const DROP_KV = ['mcp.secrets', 'backup.settings', ...HERE_ONLY_KV]
const OAUTH_KV = 'mcp.oauth.'
const BOARD_KV = 'boards.connection'
const BOARDS_KV = 'boards.connections'
const SECRET_KEY = /^(.*token|.*secret|.*api[-_]?key|.*password|authorization|credentials?)$/i
const SECRET_FLAG = /^--?[\w-]*(token|key|secret|password|auth)[\w-]*$/i
const SECRET_FLAG_VALUE = /^(--?[\w-]*(?:token|key|secret|password|auth)[\w-]*=).+/i
const isRef = (v: string) => /^\$\{secret:[^}]+\}$/.test(v)
const blank = (v: string) => (isRef(v) ? v : '')

type Bag = Record<string, unknown>
const isBag = (v: unknown): v is Bag => !!v && typeof v === 'object' && !Array.isArray(v)

function cleanHeaders(value: unknown): unknown {
  if (isBag(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, isSecretName(k) && typeof v === 'string' ? blank(v) : v]))
  if (typeof value !== 'string') return value
  const parsed = json<unknown>(value, null)
  if (isBag(parsed)) return JSON.stringify(cleanHeaders(parsed))
  return value.trim() ? '{}' : value
}

function cleanArgs(args: unknown[]): unknown[] {
  return args.map((a, i) => {
    if (typeof a !== 'string') return a
    const before = args[i - 1]
    if (typeof before === 'string' && SECRET_FLAG.test(before) && !a.startsWith('-')) return blank(a)
    return a.replace(SECRET_FLAG_VALUE, '$1')
  })
}

export function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecrets)
  if (!isBag(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => {
      if (k === 'headers' || k === 'env') return [k, cleanHeaders(v)]
      if (k === 'args' && Array.isArray(v)) return [k, cleanArgs(v)]
      if (typeof v === 'string') {
        if (SECRET_KEY.test(k)) return [k, blank(v)]
        return [k, /^https?:\/\//.test(v) ? mapUrlSecrets(v, blank) : v]
      }
      return [k, withoutSecrets(v)]
    })
  )
}

function rewrite(db: Db, table: string, id: string, column: string): void {
  const rows = db.prepare(`SELECT ${id} AS id, ${column} AS value FROM ${table}`).all() as { id: string; value: string | null }[]
  const save = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${id} = ?`)
  for (const r of rows) {
    if (!r.value) continue
    const parsed = json<unknown>(r.value, undefined)
    if (!parsed || typeof parsed !== 'object') continue
    const clean = JSON.stringify(withoutSecrets(parsed))
    if (clean !== JSON.stringify(parsed)) save.run(clean, r.id)
  }
}

export function removeSecrets(file: string): void {
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA journal_mode = DELETE; PRAGMA secure_delete = ON;')
    tx(db, () => {
      db.exec('UPDATE providers SET api_key = NULL')
      db.exec('DELETE FROM provider_credentials')
      const providers = db.prepare('SELECT id, base_url, headers FROM providers').all() as { id: string; base_url: string; headers: string }[]
      const save = db.prepare('UPDATE providers SET base_url = ?, headers = ? WHERE id = ?')
      for (const p of providers) save.run(mapUrlSecrets(p.base_url, () => ''), JSON.stringify(mapSecrets(json<Record<string, string>>(p.headers, {}), () => '')), p.id)
      for (const key of DROP_KV) db.prepare('DELETE FROM kv WHERE key = ?').run(key)
      db.prepare("DELETE FROM kv WHERE key LIKE ? || '%'").run(OAUTH_KV)
      rewrite(db, 'kv', 'key', 'value')
      rewrite(db, 'tools', 'id', 'config')
      rewrite(db, 'workflows', 'id', 'graph')
      rewrite(db, 'workflow_versions', 'id', 'snapshot')
    })
    db.exec('VACUUM')
  } finally {
    db.close()
  }
}

export function removeFileSecrets(file: string): void {
  writeFileSync(file, `${JSON.stringify(withoutSecrets(JSON.parse(stripJsonComments(readFileSync(file, 'utf8')) || '{}')), null, 2)}\n`)
}

type ProviderRow = { id: string; base_url: string; api_key: Uint8Array | null; headers: string }

const kvOf = (db: Db, key: string): string | null => (db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
const setKv = (db: Db, key: string, value: string) => db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)

export function keepKeysOfThisComputer(current: Db, stagedFile: string, mcp: { current: unknown; staged: unknown }): void {
  const staged = new DatabaseSync(stagedFile)
  try {
    tx(staged, () => {
      const rows = (db: Db) => db.prepare('SELECT id, base_url, api_key, headers FROM providers').all() as ProviderRow[]
      const here = new Map(rows(current).map((p) => [p.id, p]))
      const incoming = rows(staged)
      const save = staged.prepare('UPDATE providers SET api_key = ?, headers = ? WHERE id = ?')
      for (const p of incoming) {
        const mine = here.get(p.id)
        if (mine?.base_url === p.base_url) save.run(mine.api_key, mine.headers, p.id)
      }
      if (incoming.every((p) => here.get(p.id)?.base_url === p.base_url)) {
        const saveCredential = staged.prepare('INSERT OR REPLACE INTO provider_credentials (provider_id, credential, updated_at) VALUES (?, ?, ?)')
        for (const c of current.prepare('SELECT provider_id, credential, updated_at FROM provider_credentials').all() as { provider_id: string; credential: Uint8Array; updated_at: number }[]) saveCredential.run(c.provider_id, c.credential, c.updated_at)
      }
      for (const key of HERE_ONLY_KV) {
        const value = kvOf(current, key)
        if (value !== null) setKv(staged, key, value)
        else staged.prepare('DELETE FROM kv WHERE key = ?').run(key)
      }
      const board = json<Bag>(kvOf(current, BOARD_KV), {})
      const nextBoard = json<Bag>(kvOf(staged, BOARD_KV), {})
      if (board.token && JSON.stringify({ ...board, token: '' }) === JSON.stringify({ ...nextBoard, token: '' })) setKv(staged, BOARD_KV, JSON.stringify(board))
      const boards = json<Bag>(kvOf(current, BOARDS_KV), {})
      const nextBoards = json<Bag>(kvOf(staged, BOARDS_KV), {})
      const conn = (all: Bag, kind: string): Bag => (isBag(all[kind]) && isBag((all[kind] as Bag).conn) ? ((all[kind] as Bag).conn as Bag) : {})
      const kept = Object.fromEntries(
        Object.entries(nextBoards).map(([kind, next]) => {
          const mine = conn(boards, kind)
          return [kind, isBag(next) && mine.token && JSON.stringify({ ...mine, token: '' }) === JSON.stringify({ ...conn(nextBoards, kind), token: '' }) ? { ...next, conn: mine } : next]
        })
      )
      if (Object.keys(kept).length) setKv(staged, BOARDS_KV, JSON.stringify(kept))
      keepAppKeys(current, staged, mcp)
    })
  } finally {
    staged.close()
  }
}

function keepAppKeys(current: Db, staged: Db, mcp: { current: unknown; staged: unknown }): void {
  const servers = (file: unknown): Bag => (isBag(file) && isBag(file.mcpServers) ? file.mcpServers : {})
  const here = servers(mcp.current)
  const next = servers(mcp.staged)
  const same = Object.keys(next).filter((name) => JSON.stringify(withoutSecrets(here[name])) === JSON.stringify(withoutSecrets(next[name])))
  const secrets = json<Record<string, string>>(kvOf(current, 'mcp.secrets'), {})
  setKv(staged, 'mcp.secrets', JSON.stringify(Object.fromEntries(Object.entries(secrets).filter(([key]) => same.some((name) => key.startsWith(`${name}.`) && !Object.keys(next).some((other) => other.length > name.length && key.startsWith(`${other}.`) && !same.includes(other)))))))
  const idsHere = json<Record<string, string>>(kvOf(current, 'mcp.ids'), {})
  const idsNext = json<Record<string, string>>(kvOf(staged, 'mcp.ids'), {})
  for (const name of same) {
    const id = idsNext[name]
    const token = id && id === idsHere[name] ? kvOf(current, `${OAUTH_KV}${id}`) : null
    if (token !== null) setKv(staged, `${OAUTH_KV}${id}`, token)
  }
}
