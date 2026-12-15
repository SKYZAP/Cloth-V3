import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { stopTree } from '../src/main/web/process'

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
// A server that stays up for a while after it is asked to stop (or never stops when `ignore`).
const server = (ignore: boolean) =>
  spawn(process.execPath, ['-e', `process.on('SIGTERM', () => { ${ignore ? '' : 'setTimeout(() => process.exit(0), 300)'} }); setInterval(() => {}, 1000)`], { detached: true, stdio: 'ignore' })

describe.skipIf(process.platform === 'win32')('stopTree', () => {
  it('waits for a server that takes a moment to shut down', async () => {
    const child = server(false)
    await new Promise((r) => setTimeout(r, 200))
    const started = Date.now()
    await stopTree(child.pid!, 5000)
    expect(alive(child.pid!)).toBe(false)
    expect(Date.now() - started).toBeGreaterThanOrEqual(250)
  })

  it('forces a server that ignores the request to stop', async () => {
    const child = server(true)
    await new Promise((r) => setTimeout(r, 200))
    await stopTree(child.pid!, 300)
    await new Promise((r) => setTimeout(r, 100))
    expect(alive(child.pid!)).toBe(false)
  })
})
