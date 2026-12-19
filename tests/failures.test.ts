import { mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { absent, absentSync, jsonOrNull, warned, warnedSync } from '../src/shared/failures'
import { readFileSync } from 'node:fs'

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

describe('synchronous failure handlers', () => {
  it('reads with a quiet fallback for a missing file and a logged one otherwise', () => {
    const say = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(absentSync(() => readFileSync(join(dir, 'nope.txt'), 'utf8'), 'none')).toBe('none')
    expect(say).not.toHaveBeenCalled()
    expect(absentSync(() => JSON.parse('{oops') as unknown, null, 'reading meta.json')).toBeNull()
    expect(say).toHaveBeenCalledWith(expect.stringMatching(/^\[cloth\] reading meta.json failed:/))
  })

  it('logs work that threw and returns the fallback', () => {
    const say = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(warnedSync(() => { throw new Error('pty gone') }, 'resizing the terminal')).toBeUndefined()
    expect(warnedSync(() => 3, 'adding')).toBe(3)
    expect(say.mock.calls.map((c) => c[0])).toEqual(['[cloth] resizing the terminal failed: pty gone'])
  })

  it('parses JSON or gives null', () => {
    expect(jsonOrNull<{ a: number }>('{"a":1}')).toEqual({ a: 1 })
    expect(jsonOrNull('not json')).toBeNull()
  })
})

process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
