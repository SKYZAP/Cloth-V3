import { absentSync } from '@shared/failures'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { finishPendingRestore } from './restore-swap'

const MARKER = 'reset-pending.json'
export const MODEL_DIRS = ['models', 'runtimes']
const NEVER = new Set([MARKER, 'lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket'])

export function scheduleReset(dataDir: string, opts: { keepModels: boolean }): void {
  writeFileSync(join(dataDir, MARKER), JSON.stringify({ keep: opts.keepModels ? MODEL_DIRS : [], at: Date.now() }))
}

export function runPendingReset(dataDir: string, opts: { also?: string[] } = {}): { removed: string[]; failed: string[] } | null {
  finishPendingRestore(dataDir)
  const marker = join(dataDir, MARKER)
  if (!existsSync(marker)) return null
  const saved = absentSync(() => JSON.parse(readFileSync(marker, 'utf8')) as { keep?: unknown }, null, 'reading the reset marker')
  const keep = Array.isArray(saved?.keep) ? saved.keep.map(String).filter((k) => MODEL_DIRS.includes(k)) : []
  const removed: string[] = []
  const failed: string[] = []
  for (const name of readdirSync(dataDir)) {
    if (NEVER.has(name) || keep.includes(name)) continue
    try {
      rmSync(join(dataDir, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
      removed.push(name)
    } catch {
      failed.push(name)
    }
  }
  for (const dir of opts.also ?? []) {
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir)) {
      try {
        rmSync(join(dir, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
        removed.push(join(dir, name))
      } catch {
        failed.push(join(dir, name))
      }
    }
  }
  rmSync(marker, { force: true })
  return { removed, failed }
}
