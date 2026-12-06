import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatMergeConfidence, mergeConfidence, parsePatch } from '../src/main/agent/merge-confidence'

function repo(): { dir: string; g: (...args: string[]) => string } {
  const dir = mkdtempSync(join(tmpdir(), 'cloth-mc-'))
  const g = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' }).toString()
  g('init', '-b', 'main')
  g('config', 'user.email', 'test@example.com')
  g('config', 'user.name', 'Test')
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src', 'pricing.ts'), 'export const price = (n: number) => n * 2\n'.repeat(5))
  writeFileSync(join(dir, 'src', 'cart.ts'), "import { price } from './pricing'\nexport const total = price(3)\n")
  g('add', '-A')
  // An old commit: the lines the change replaces are years old.
  execFileSync('git', ['commit', '-m', 'first'], { cwd: dir, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' } })
  return { dir, g }
}

describe('merge confidence', () => {
  it('parses a unified diff into files, line counts and the old lines it replaces', () => {
    const files = parsePatch(['diff --git a/x.ts b/x.ts', '--- a/x.ts', '+++ b/x.ts', '@@ -3,2 +3 @@', '-a', '-b', '+c', 'diff --git a/n.ts b/n.ts', 'new file mode 100644', '@@ -0,0 +1 @@', '+d'].join('\n'))
    expect(files).toEqual([
      expect.objectContaining({ path: 'x.ts', added: 1, removed: 2, oldRanges: [[3, 4]], isNew: false }),
      expect.objectContaining({ path: 'n.ts', added: 1, removed: 0, oldRanges: [], isNew: true })
    ])
  })

  it('scores a branch against main with every signal explained', async () => {
    const { dir, g } = repo()
    g('checkout', '-b', 'feature')
    writeFileSync(join(dir, 'src', 'pricing.ts'), 'export const price = (n: number) => n * 3\n'.repeat(30))
    writeFileSync(join(dir, 'package.json'), '{"name":"x"}\n')
    g('add', '-A')
    g('commit', '-m', 'change pricing')
    writeFileSync(join(dir, 'src', 'extra.ts'), 'export const x = 1\n')

    const m = await mergeConfidence(dir, { base: 'main' })
    expect(m.subject).toMatch(/^main\.\.\.HEAD/)
    expect(m.summary).toMatchObject({ files: 3, commits: 1 })
    const by = Object.fromEntries(m.signals.map((s) => [s.key, s]))
    expect(Object.keys(by).sort()).toEqual(['blast', 'ci', 'legacy', 'revert', 'review', 'risky', 'size', 'spec', 'spread', 'tests'])
    // Every replaced line is from 2020, it has no tests, and it changes dependencies.
    expect(by.legacy.penalty).toBe(10)
    expect(by.tests.penalty).toBe(15)
    expect(by.risky.detail).toContain('dependencies')
    expect(by.blast.detail).toMatch(/1 other file/)
    expect(by.revert.detail).toMatch(/merges cleanly/i)
    expect(m.score).toBe(100 - m.signals.reduce((n, s) => n + s.penalty, 0))
    expect(m.verdict).toBe(m.score >= 80 ? 'high' : m.score >= 60 ? 'medium' : 'low')
    expect(formatMergeConfidence(m)).toContain(`${m.score}/100`)
  }, 30_000)

  it('says there is nothing to score when nothing changed', async () => {
    const { dir } = repo()
    const m = await mergeConfidence(dir, { base: 'main' })
    expect(m.score).toBe(100)
    expect(formatMergeConfidence(m)).toMatch(/nothing to score/)
  }, 30_000)
})
