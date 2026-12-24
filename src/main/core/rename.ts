import { renameSync } from 'node:fs'
import { rename } from 'node:fs/promises'

const HELD = new Set(['EPERM', 'EACCES', 'EBUSY'])
const WAITS_MS = [20, 50, 100, 200, 400, 800]

const held = (err: unknown) => HELD.has((err as NodeJS.ErrnoException).code ?? '')
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

export function renameWhenFree(from: string, to: string, run: (from: string, to: string) => void = renameSync): void {
  for (const ms of WAITS_MS) {
    try {
      return run(from, to)
    } catch (err) {
      if (!held(err)) throw err
      pause(ms)
    }
  }
  run(from, to)
}

export async function renameSoon(from: string, to: string, run: (from: string, to: string) => Promise<void> = rename): Promise<void> {
  for (const ms of WAITS_MS) {
    try {
      return await run(from, to)
    } catch (err) {
      if (!held(err)) throw err
      await new Promise((r) => setTimeout(r, ms))
    }
  }
  await run(from, to)
}
