import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { ConfigFiles } from '../src/main/core/config-files'

const held = vi.hoisted(() => ({ times: 0 }))

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const renameSync: typeof fs.renameSync = (from, to) => {
    if (held.times-- > 0) throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
    fs.renameSync(from, to)
  }
  return { ...fs, renameSync }
})

const dir = mkdtempSync(join(tmpdir(), 'cloth-held-'))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('saves the settings when another program holds the file for a moment', () => {
  const files = new ConfigFiles(dir)
  files.writeJson('settings.json', { theme: 'light' })
  held.times = 2
  files.writeJson('settings.json', { theme: 'dark' })
  expect(files.readJson('settings.json')).toEqual({ theme: 'dark' })
  expect(readdirSync(dir)).toEqual(['settings.json'])
})
