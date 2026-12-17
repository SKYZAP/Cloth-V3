import { mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { absent, warned } from '../src/main/core/failures'

const dir = mkdtempSync(join(tmpdir(), 'cloth-failures-'))
afterEach(() => vi.restoreAllMocks())

describe('failure handlers', () => {
  it('returns the fallback quietly when a file is missing', async () => {
    const say = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await readFile(join(dir, 'nope.txt'), 'utf8').catch(absent(null))).toBeNull()
    expect(await readFile(join(dir, 'nope', 'deeper.txt'), 'utf8').catch(absent(''))).toBe('')
    expect(say).not.toHaveBeenCalled()
  })

  it('logs any other error before returning the fallback', async () => {
    const say = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await readFile(dir, 'utf8').catch(absent(null, 'reading the notes'))).toBeNull()
    expect(say).toHaveBeenCalledWith(expect.stringMatching(/^\[cloth\] reading the notes failed: .*EISDIR/))
  })

  it('logs best-effort work that failed and carries on', async () => {
    const say = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await Promise.reject(new Error('container is gone')).catch(warned('removing the container'))).toBeUndefined()
    expect(await Promise.reject(new Error('offline')).catch(warned('listing skills', []))).toEqual([])
    expect(say.mock.calls.map((c) => c[0])).toEqual(['[cloth] removing the container failed: container is gone', '[cloth] listing skills failed: offline'])
  })
})

process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
