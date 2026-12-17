import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { plainSecrets } from '../src/main/core/context'
import { createServices } from '../src/main/services'
import type { DockerRun } from '../src/main/agent/containers'
import type { PtySpawn } from '../src/main/panel/terminals'

export const REPO = resolve(__dirname, '..')

export function makeServices(extra: { docker?: DockerRun; pty?: PtySpawn; openUrl?: (url: string) => void } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'cloth-test-'))
  const events: { channel: string; payload: unknown }[] = []
  const services = createServices({
    dataDir,
    secrets: plainSecrets,
    emit: (channel, payload) => events.push({ channel, payload }),
    dbFile: ':memory:',
    sidecarsDir: join(REPO, 'sidecars'),
    examplesDir: join(REPO, 'resources', 'examples'),
    docker: extra.docker,
    pty: extra.pty,
    openUrl: extra.openUrl
  })
  services.settings.update({ aiTitles: false })
  return { services, events, dataDir }
}

export async function until<T>(check: () => T | Promise<T>, { timeout = 15_000, every = 50 } = {}): Promise<T> {
  const end = Date.now() + timeout
  for (;;) {
    const v = await check()
    if (v) return v
    if (Date.now() > end) throw new Error(`until: still false after ${timeout} ms: ${check.toString().slice(0, 120)}`)
    await new Promise((r) => setTimeout(r, every))
  }
}
