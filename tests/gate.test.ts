import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_CODE_CHECKS } from '@shared/formatters'
import { runGate } from '../src/main/agent/gate'
import type { Runner } from '../src/main/agent/formatters'

const RULES = `id: no-console
language: TypeScript
severity: warning
message: Use the logger.
rule:
  pattern: console.log($$$ARGS)
---
id: no-todo-call
language: TypeScript
severity: hint
message: Finish it.
rule:
  pattern: todo()
`

function repo(files: Record<string, string>): { root: string; rules: string; base: string } {
  const root = mkdtempSync(join(tmpdir(), 'cloth-gate-'))
  const rules = mkdtempSync(join(tmpdir(), 'cloth-gate-rules-'))
  writeFileSync(join(rules, 'rules.yml'), RULES)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.email', 'gate@example.com')
  git('config', 'user.name', 'Gate')
  git('config', 'core.autocrlf', 'false')
  write(root, files)
  git('add', '-A')
  git('commit', '-qm', 'base', '--allow-empty')
  return { root, rules, base: git('rev-parse', '--short', 'HEAD') }
}

function write(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), text)
  }
}

const gate = (r: ReturnType<typeof repo>, run?: Runner) => runGate({ root: r.root, base: r.base, rulesDir: r.rules, checks: run ? { checks: { ...DEFAULT_CODE_CHECKS, when: 'agent' }, toolsDir: null } : null, run })

describe('the Done gate', () => {
  it('refuses a change that adds a warning, naming the file, line and rule', async () => {
    const r = repo({ 'a.ts': 'export const a = 1\n' })
    write(r.root, { 'a.ts': 'export const a = 1\nconsole.log(a)\n' })
    const g = await gate(r)
    expect(g.refusal).toContain('a.ts:2 [no-console, warning] Use the logger.')
  })

  it('passes a problem that was there at the base, or that moved to another file', async () => {
    const r = repo({ 'a.ts': 'console.log(1)\n' })
    write(r.root, { 'a.ts': 'console.log(1)\nexport const b = 2\n' })
    expect((await gate(r)).refusal).toBeNull()
    write(r.root, { 'a.ts': 'export const b = 2\n', 'b.ts': 'console.log(1)\n' })
    expect((await gate(r)).refusal).toBeNull()
  })

  it('lets hints move or go, and refuses a file whose hints rise above its limit', async () => {
    const r = repo({ 'a.ts': 'todo()\n', 'b.ts': 'export const b = 1\n' })
    write(r.root, { 'a.ts': 'export const a = 1\n', 'b.ts': 'todo()\n' })
    expect((await gate(r)).refusal).toBeNull()
    write(r.root, { 'a.ts': 'todo()\n', 'b.ts': 'todo()\n' })
    expect((await gate(r)).refusal).toContain('b.ts: no-todo-call has 1, over its limit of 0')
  })

  it('refuses a file over its recorded limit and lowers limits that improved', async () => {
    const limits = { version: 1, maxLines: 1000, limits: { 'no-todo-call': { 'a.ts': 1, 'b.ts': 2 } } }
    const r = repo({ '.cloth/limits.json': JSON.stringify(limits), 'a.ts': 'todo()\ntodo()\n', 'b.ts': 'todo()\ntodo()\n' })
    write(r.root, { 'a.ts': 'todo()\ntodo()\nexport {}\n' })
    expect((await gate(r)).refusal).toContain('a.ts: no-todo-call has 2, over its limit of 1')
    write(r.root, { 'a.ts': 'export {}\n', 'b.ts': 'todo()\n' })
    expect((await gate(r)).refusal).toBeNull()
    expect(JSON.parse(readFileSync(join(r.root, '.cloth/limits.json'), 'utf8')).limits).toEqual({ 'no-todo-call': { 'b.ts': 1 } })
  })

  it('puts back limits the agent raised', async () => {
    const limits = { version: 1, maxLines: 1000, limits: { 'no-todo-call': { 'a.ts': 1 } } }
    const r = repo({ '.cloth/limits.json': JSON.stringify(limits), 'a.ts': 'todo()\n' })
    write(r.root, { '.cloth/limits.json': JSON.stringify({ ...limits, limits: { 'no-todo-call': { 'a.ts': 9 } } }), 'a.ts': 'todo()\ntodo()\n' })
    const g = await gate(r)
    expect(g.refusal).toContain('over its limit of 1')
    expect(g.notes.join('\n')).toContain('Cloth put it back')
    expect(JSON.parse(readFileSync(join(r.root, '.cloth/limits.json'), 'utf8')).limits['no-todo-call']['a.ts']).toBe(1)
  })

  it('caps new files at 1,000 lines but lets a large file be split', async () => {
    const big = 'export const x = 1\n'.repeat(1180)
    const r = repo({ 'big.ts': big })
    write(r.root, { 'big.ts': 'export const x = 1\n'.repeat(600), 'part.ts': 'export const y = 1\n'.repeat(600) })
    expect((await gate(r)).refusal).toBeNull()
    write(r.root, { 'new.ts': 'export const z = 1\n'.repeat(1001) })
    expect((await gate(r)).refusal).toContain('new.ts: size/max-lines is 1001 lines, over its limit of 1000')
  })

  it('skips a match marked with ast-grep-ignore and lists the ignores the change added', async () => {
    const r = repo({ 'a.ts': 'export const a = 1\n' })
    write(r.root, { 'a.ts': 'export const a = 1\n// ast-grep-ignore: no-console\nconsole.log(a)\n' })
    const g = await gate(r)
    expect(g.refusal).toBeNull()
    expect(g.ignoresAdded).toEqual(['a.ts:2'])
  })

  it('refuses when a configured tool reports problems, and notes a missing one', async () => {
    const r = repo({ '.prettierrc': '{}', 'a.ts': 'export const a = 1\n' })
    write(r.root, { 'a.ts': 'export const a   = 2\n' })
    const failing: Runner = async () => ({ ok: false, output: 'a.ts: Code style issues found' })
    expect((await gate(r, failing)).refusal).toContain('Prettier found problems:')
    const passing: Runner = async () => ({ ok: true, output: '' })
    expect((await gate(r, passing)).refusal).toBeNull()
  })

  it('works in a folder inside the repository', async () => {
    const r = repo({ 'app/a.ts': 'export const a = 1\n' })
    write(r.root, { 'app/a.ts': 'export const a = 1\nconsole.log(a)\n' })
    const g = await runGate({ root: join(r.root, 'app'), base: r.base, rulesDir: r.rules, checks: null })
    expect(g.refusal).toContain('a.ts:2 [no-console, warning]')
    write(r.root, { 'app/a.ts': 'export const a = 2\n' })
    expect((await runGate({ root: join(r.root, 'app'), base: r.base, rulesDir: r.rules, checks: null })).refusal).toBeNull()
  })
})
