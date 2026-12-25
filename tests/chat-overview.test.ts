import { describe, expect, it } from 'vitest'
import type { FileChange, RagHit, ToolTrace, UiBlock, UiMessage } from '@shared/types'
import { chatOverview, checkKinds } from '../src/renderer/src/lib/overview'

let n = 0
const tool = (name: string, extra: Partial<ToolTrace> = {}): UiBlock => ({ type: 'tool', trace: { id: `t${n++}`, name, args: {}, status: 'ok', result: '', durationMs: null, references: [], ...extra } })
const run = (command: string, result = '', status: ToolTrace['status'] = 'ok') => tool('bash', { args: { command }, result, status })
const edit = (path: string, added: number, removed: number, undone?: boolean) => tool('edit', { changes: [{ path, kind: 'modify', diff: '', added, removed, undone } as FileChange] })
const text = (t: string): UiBlock => ({ type: 'text', text: t })
const reply = (...blocks: UiBlock[]): UiMessage => ({ id: `m${n++}`, role: 'assistant', blocks, createdAt: 0 })
const hit = (chunkId: string, docId: string, title: string, source: string): RagHit => ({ chunkId, docId, title, source, collectionId: 'c', sourceType: 'file', headingPath: '', text: '', score: 1, bm25Rank: null, vectorRank: null })

describe('the chat overview', () => {
  it('is empty for a new chat', () => {
    expect(chatOverview([])).toEqual({ files: [], added: 0, removed: 0, made: [], checks: [], sources: [] })
  })

  it('adds up the changes to each file, leaves out undone ones and counts a subagent’s', () => {
    const helper = tool('task', { subagent: { description: 'x', role: 'worker', blocks: [edit('b.ts', 5, 0)], running: false } as unknown as ToolTrace['subagent'] })
    const o = chatOverview([reply(edit('a.ts', 3, 1), edit('gone.ts', 9, 9, true)), reply(edit('a.ts', 2, 0), helper)])
    expect(o.files.map((f) => [f.path, f.added, f.removed])).toEqual([['a.ts', 5, 1], ['b.ts', 5, 0]])
    expect([o.added, o.removed]).toEqual([10, 1])
  })

  it('lists each swatch and plan once, newest first', () => {
    const swatch = (id: string, version: number) => tool('publish_swatch', { swatch: { id, title: `Page ${id} v${version}`, version, format: 'html' } })
    const o = chatOverview([reply(swatch('a', 1), tool('present_plan', { plan: { title: 'The plan', steps: [], file: 'p.md' } })), reply(swatch('a', 2))])
    expect(o.made.map((m) => [m.kind, m.title])).toEqual([['swatch', 'Page a v2'], ['plan', 'The plan']])
  })

  it('names pages it read and documents it cited, not every search hit', () => {
    const o = chatOverview([
      reply(tool('rag_search', { references: [hit('c1', 'd1', 'Orders API', '/k/orders.md'), hit('c2', 'd2', 'Unused', '/k/unused.md')] }), text('It uses an enum [1].')),
      reply(tool('web_fetch', { args: { url: 'https://example.com/enum' }, result: '# Enum types\nsource: https://example.com/enum\n\nx' }))
    ])
    expect(o.sources.map((s) => [s.kind, s.title])).toEqual([['page', 'Enum types'], ['document', 'Orders API']])
  })
})

describe('checks', () => {
  it('knows test, type and lint commands from others', () => {
    expect(checkKinds('npm test')).toEqual(['Tests'])
    expect(checkKinds('cd app && CI=1 npx vitest run tests/a.test.ts | tail -5')).toEqual(['Tests'])
    expect(checkKinds('npm run typecheck && npm run lint && npm run test:unit')).toEqual(['Tests', 'Types', 'Lint'])
    expect(checkKinds('npx tsc --noEmit; go test ./...')).toEqual(['Tests', 'Types'])
    for (const c of ['grep -rn test src', 'cat jest.config.js', 'npm install vitest', 'git commit -m "npm test"', 'npm run test-server']) expect(checkKinds(c), c).toEqual([])
  })

  it('shows the latest result of each', () => {
    const o = chatOverview([reply(run('npm test', ' Test Files  1 failed (2)\n      Tests  2 failed | 14 passed (16)', 'error'), run('npx tsc --noEmit')), reply(run('npm test', ' Test Files  2 passed (2)\n      Tests  16 passed (16)'))])
    expect(o.checks.map((c) => [c.label, c.state, c.detail])).toEqual([['Tests', 'passed', '16 passed'], ['Types', 'passed', 'No errors']])
  })

  it('reads a failure the shell hid behind a pipe', () => {
    const o = chatOverview([reply(run('npm test 2>&1 | tail -3', '      Tests  2 failed | 14 passed (16)'), run('npx tsc | head', 'a.ts(1,1): error TS2304: no'))])
    expect(o.checks.map((c) => [c.label, c.state, c.detail])).toEqual([['Tests', 'failed', '2 failed'], ['Types', 'failed', '1 error']])
  })

  it('doesn’t blame one check when a joined command fails', () => {
    const o = chatOverview([reply(run('npm run typecheck && npm test', 'boom', 'error'))])
    expect(o.checks).toMatchObject([{ label: 'Tests and types', state: 'failed', detail: 'Failed' }])
  })

  it('stops calling a check passed once files change after it', () => {
    const o = chatOverview([reply(run('npm test', 'Tests  3 passed (3)'), edit('a.ts', 1, 0))])
    expect(o.checks).toMatchObject([{ label: 'Tests', state: 'stale', detail: 'Changed since' }])
  })
})
