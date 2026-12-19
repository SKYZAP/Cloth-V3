import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TITLE, plan } from '../bench/alert.mjs'
import { changes, fileLines, markStart, quality } from '../bench/quality.mjs'

const dirs: string[] = []
const repo = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-q-'))
  dirs.push(dir)
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir })
  writeFileSync(join(dir, 'seed.mjs'), 'export const a = 1\n')
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'seed')
  markStart(dir)
  return { dir, git }
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('what a benchmark run changed', () => {
  it('includes work the agent committed as well as work it left uncommitted', () => {
    const { dir, git } = repo()
    writeFileSync(join(dir, 'committed.mjs'), 'export const b = 2\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'agent work')
    writeFileSync(join(dir, 'loose.mjs'), 'export const c = 3\n')
    const { patch, numstat } = changes(dir)
    expect(numstat.map((f) => f.path).sort()).toEqual(['committed.mjs', 'loose.mjs'])
    expect(patch).toContain('+export const b = 2')
    expect(patch).toContain('+export const c = 3')
  })

  it('leaves nothing staged behind', () => {
    const { dir, git } = repo()
    writeFileSync(join(dir, 'loose.mjs'), 'x\n')
    changes(dir)
    expect(git('diff', '--cached', '--name-only').toString()).toBe('')
  })
})

const patchOf = (files: Record<string, string[]>) =>
  Object.entries(files)
    .map(([path, lines]) => [`diff --git a/${path} b/${path}`, '--- /dev/null', `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join('\n'))
    .join('\n')

describe('how the code a run wrote is graded', () => {
  it('splits added lines into code, tests and docs', () => {
    const q = quality(patchOf({ 'src/a.ts': ['a', 'b'], 'test/a.test.ts': ['t'], 'README.md': ['r', 's', 't'], 'package.json': ['{}'] }))
    expect([q.codeLines, q.testLines, q.docLines]).toEqual([2, 1, 3])
  })

  it('counts each slop marker and adds them up', () => {
    const q = quality(
      patchOf({
        'src/a.ts': ['// why', '/** doc */', 'try { x() } catch {}', 'p.catch(() => {})', 'let v: any = 1', 'const w = v as unknown as string', '// @ts-ignore'],
        'src/b.py': ['# note', '#!/usr/bin/env python'],
        'test/a.test.ts': ['await sleep(100)', 'setTimeout(done, 50)']
      })
    )
    expect(q).toMatchObject({ comments: 4, emptyCatch: 2, any: 1, doubleCasts: 1, tsIgnore: 1, fixedSleeps: 2 })
    expect(q.slop).toBe(11)
  })

  it('finds nothing in clean code', () => {
    const q = quality(patchOf({ 'src/a.ts': ['export const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0)', 'const p = 2 * 3'] }))
    expect(q.slop).toBe(0)
  })

  it('reports the longest changed source file', () => {
    const { dir } = repo()
    writeFileSync(join(dir, 'big.mjs'), 'x\n'.repeat(40))
    writeFileSync(join(dir, 'small.mjs'), 'x\n')
    const q = quality(patchOf({ 'big.mjs': ['x'], 'small.mjs': ['x'], 'notes.md': ['y'] }), fileLines(dir))
    expect(q.largestFile).toBe(41)
  })
})

describe('the failing-benchmark issue', () => {
  const url = 'https://example.test/run/1'

  it('opens one when a run fails and none is open', () => {
    expect(plan('failure', undefined, url)).toMatchObject({ action: 'open', title: TITLE })
  })

  it('comments on the open one when a run fails again', () => {
    expect(plan('failure', { number: 7 }, url)).toEqual({ action: 'comment', number: 7, body: `Failed again: ${url}` })
  })

  it('closes the open one after a run passes', () => {
    expect(plan('success', { number: 7 }, url)).toMatchObject({ action: 'close', number: 7 })
  })

  it('does nothing when a run passes and none is open', () => {
    expect(plan('success', undefined, url)).toEqual({ action: 'none' })
  })
})
