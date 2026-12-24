import { errorMessage, warn } from '@shared/failures'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, openSync, fsyncSync, closeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { renameWhenFree } from './rename'

const JOURNAL = 'restore-pending.json'
const FAILED = 'restore-failed.json'
export const RESTORE_DIR = 'restore'
export const PREVIOUS = 'previous.json'

export interface SwapItem {
  target: string
  staged: string | null
  old: string
}

export interface PreviousData {
  id: string
  at: number
  items: SwapItem[]
}

interface Journal {
  id: string
  at: number
  phase: 'swap' | 'undo'
  items: SwapItem[]
  remember: boolean
}

function writeDurably(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(value))
  const fd = openSync(tmp, 'r+')
  fsyncSync(fd)
  closeSync(fd)
  renameWhenFree(tmp, path)
}

function discard(path: string): void {
  const gone = `${path}.gone`
  if (existsSync(path)) {
    rmSync(gone, { recursive: true, force: true })
    renameWhenFree(path, gone)
  }
  rmSync(gone, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
}

function move(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true })
  try {
    renameWhenFree(from, to)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
    const part = `${to}.part`
    rmSync(part, { recursive: true, force: true })
    cpSync(from, part, { recursive: true, preserveTimestamps: true })
    renameWhenFree(part, to)
    discard(from)
  }
}

function swapIn({ target, staged, old }: SwapItem): void {
  if (staged && !existsSync(staged)) return
  if (existsSync(target)) {
    if (existsSync(old)) discard(target)
    else move(target, old)
  }
  if (staged) move(staged, target)
}

function swapBack({ target, staged, old }: SwapItem): void {
  if (staged && !existsSync(staged) && existsSync(target)) move(target, staged)
  if (!existsSync(old)) return
  discard(target)
  move(old, target)
}

export function scheduleSwap(dataDir: string, swap: { id: string; items: SwapItem[]; remember: boolean }): void {
  writeDurably(join(dataDir, JOURNAL), { ...swap, at: Date.now(), phase: 'swap' } satisfies Journal)
}

export function finishPendingRestore(dataDir: string): 'restored' | 'undone' | null {
  const file = join(dataDir, JOURNAL)
  if (!existsSync(file)) return null
  const journal = JSON.parse(readFileSync(file, 'utf8')) as Journal
  if (journal.phase === 'swap') {
    try {
      for (const item of journal.items) swapIn(item)
      if (journal.remember) writeDurably(join(dataDir, RESTORE_DIR, PREVIOUS), { id: journal.id, at: journal.at, items: journal.items } satisfies PreviousData)
      else rmSync(join(dataDir, RESTORE_DIR, PREVIOUS), { force: true })
      rmSync(file)
      return 'restored'
    } catch (err) {
      warn('restoring a backup', err)
      writeDurably(join(dataDir, FAILED), { error: errorMessage(err), at: Date.now() })
      writeDurably(file, { ...journal, phase: 'undo' } satisfies Journal)
    }
  }
  try {
    for (const item of [...journal.items].reverse()) swapBack(item)
  } catch (err) {
    throw new Error(`Cloth could not finish putting your data back after a restore: ${errorMessage(err)}. Nothing is lost: free the file it names, then open Cloth again.`, { cause: err })
  }
  rmSync(file)
  return 'undone'
}

export function takeRestoreFailure(dataDir: string): string | null {
  const file = join(dataDir, FAILED)
  if (!existsSync(file)) return null
  const saved = JSON.parse(readFileSync(file, 'utf8')) as { error?: string }
  rmSync(file, { force: true })
  return saved.error ?? 'Something went wrong'
}

export function previousData(dataDir: string): PreviousData | null {
  const file = join(dataDir, RESTORE_DIR, PREVIOUS)
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8')) as PreviousData
}
