import { describe, expect, it } from 'vitest'
import type { ToolTrace, UiBlock } from '../src/shared/types'
import { argPairs, exploredText, outputParts, resultItems, stepRows, thoughtLine } from '../src/renderer/src/lib/step-details'

const trace = (id: string, name: string, args: unknown = {}, extra: Partial<ToolTrace> = {}): ToolTrace => ({ id, name, args, status: 'ok', result: '', durationMs: 1, references: [], ...extra })
const tool = (...a: Parameters<typeof trace>): UiBlock => ({ type: 'tool', trace: trace(...a) })

describe('step rows', () => {
  it('folds reads and searches that follow each other into one row, and leaves the rest alone', () => {
    const rows = stepRows([{ type: 'thinking', text: 'hm' }, tool('a', 'read', { path: 'x.ts' }), tool('b', 'read', { path: 'y.ts' }), tool('c', 'grep'), tool('d', 'edit'), tool('e', 'read')])
    expect(rows.map((r) => (r.kind === 'explored' ? exploredText(r.traces) : r.key))).toEqual(['think:0', '2 files, 1 search', 'd', 'e'])
  })

  it('keeps a failed, running or waiting read on its own row', () => {
    const rows = stepRows([tool('a', 'read'), tool('b', 'read', {}, { status: 'error' }), tool('c', 'read', {}, { status: 'running' }), tool('d', 'read'), tool('e', 'read')], new Set(['e']))
    expect(rows.map((r) => r.key)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('shows the first line of a thought without its Markdown', () => {
    expect(thoughtLine('\n**Exploring Playwright** tools\nmore')).toBe('Exploring Playwright tools')
  })
})

describe('step details', () => {
  it('lists the arguments that were given', () => {
    expect(argPairs({ server: 'playwright', load: true, query: '' })).toEqual([
      { name: 'server', value: 'playwright', long: false },
      { name: 'load', value: 'true', long: false }
    ])
  })

  it('reads a list of tools and drops what every name starts with', () => {
    const text = '### playwright (connected)\n- `mcp__playwright__browser_close`: Close the page\n- `mcp__playwright__browser_console_messages`: Returns all console messages\n\nLoaded tools are active.'
    expect(resultItems(text)).toEqual([
      { id: 'mcp__playwright__browser_close', name: 'close', note: 'Close the page' },
      { id: 'mcp__playwright__browser_console_messages', name: 'console_messages', note: 'Returns all console messages' }
    ])
    expect(resultItems('Just a sentence.\n- `one`: thing')).toEqual([])
  })

  it('marks the lines that say what failed, only when the command failed', () => {
    const out = '> vitest run\n\u001b[31mFAIL\u001b[0m tests/player.test.js\nExpected 3.5, received 2\n0 errors'
    expect(outputParts(out, true)).toEqual([
      { text: '> vitest run', bad: false },
      { text: 'FAIL tests/player.test.js\nExpected 3.5, received 2', bad: true },
      { text: '0 errors', bad: false }
    ])
    expect(outputParts(out, false)).toHaveLength(1)
  })
})
