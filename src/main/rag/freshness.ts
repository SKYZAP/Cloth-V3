import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { sep } from 'node:path'
import { absent, warned } from '@shared/failures'
import type { CollectionFreshness } from '@shared/types'
import type { Ctx } from '../core/context'
import type { Kv } from '../core/db'
import { expandPaths, extractFile } from './extract'
import type { RagService } from './rag'

interface Root {
  path: string
  at: number
}

type FileRow = {
  id: string
  source: string
  hash: string | null
  updated_at: number
}

const HASH_LIMIT = 60

export const rootsKey = (collectionId: string) => `rag.roots.${collectionId}`

export async function rememberRoots(kv: Pick<Kv, 'get' | 'set'>, collectionId: string, paths: string[]): Promise<void> {
  const roots = new Map(kv.get<Root[]>(rootsKey(collectionId), []).map((r) => [r.path, r]))
  const before = roots.size
  let touched = false
  for (const path of paths) {
    const info = await stat(path).catch(absent(null))
    if (!info?.isDirectory()) continue
    roots.set(path, { path, at: Date.now() })
    touched = true
  }
  if (touched || roots.size !== before) kv.set(rootsKey(collectionId), [...roots.values()])
}

const inside = (file: string, root: string) => file.startsWith(root.endsWith(sep) ? root : root + sep)

async function scan(ctx: Ctx, collectionId: string): Promise<{ changed: string[]; missing: FileRow[]; added: string[] }> {
  const rows = ctx.db
    .prepare("SELECT id, source, hash, updated_at FROM documents WHERE collection_id = ? AND source_type = 'file' AND status = 'ready' AND hash IS NOT NULL")
    .all(collectionId) as FileRow[]
  const changed: string[] = []
  const missing: FileRow[] = []
  let hashed = 0
  for (const row of rows) {
    const info = await stat(row.source).catch(absent(null))
    if (!info) {
      missing.push(row)
      continue
    }
    if (info.mtimeMs <= row.updated_at) continue
    if (hashed++ < HASH_LIMIT) {
      const text = await extractFile(row.source).then((e) => e.text, warned(`reading ${row.source}`, null))
      if (text !== null && createHash('sha1').update(text).digest('hex') === row.hash) continue
    }
    changed.push(row.source)
  }

  const every = new Set((ctx.db.prepare('SELECT source FROM documents WHERE collection_id = ?').all(collectionId) as { source: string }[]).map((r) => r.source))
  const added = new Set<string>()
  for (const root of ctx.kv.get<Root[]>(rootsKey(collectionId), [])) {
    if (![...every].some((s) => inside(s, root.path))) continue
    for (const file of await expandPaths([root.path]).catch(absent<string[]>([]))) {
      if (every.has(file)) continue
      const info = await stat(file).catch(absent(null))
      if (info && Math.max(info.mtimeMs, info.ctimeMs, info.birthtimeMs) > root.at) added.add(file)
    }
  }
  return { changed, missing, added: [...added] }
}

export async function checkFreshness(ctx: Ctx, collectionId: string): Promise<CollectionFreshness> {
  const { changed, missing, added } = await scan(ctx, collectionId)
  return { collectionId, changed: changed.length, missing: missing.length, added: added.length, checkedAt: Date.now() }
}

export async function updateChanged(ctx: Ctx, rag: RagService, collectionId: string): Promise<{ removed: number; queued: number }> {
  const { changed, missing, added } = await scan(ctx, collectionId)
  for (const row of missing) rag.deleteDocument(row.id)
  const files = [...changed, ...added]
  const queued = files.length ? (await rag.ingestPaths(collectionId, files)).queued : 0
  return { removed: missing.length, queued }
}
