import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export function takeLock(dataDir: string): DatabaseSync | null {
  const lock = new DatabaseSync(join(dataDir, 'engine.lock'))
  try {
    lock.exec('BEGIN EXCLUSIVE')
    return lock
  } catch (err) {
    lock.close()
    if ((err as { errcode?: number }).errcode === 5) return null
    throw err
  }
}
