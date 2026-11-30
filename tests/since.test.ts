import { describe, expect, it } from 'vitest'
import { blocksKey, firstSeen, startOf } from '../src/renderer/src/lib/since'
import type { UiBlock } from '../src/shared/types'

describe('live timers', () => {
  it('count from the earliest step that says when it began', () => {
    expect(startOf([{ startedAt: 5000 }, { startedAt: 3000 }, {}])).toBe(3000)
    expect(startOf([{}])).toBeUndefined()
  })

  it('remember when something was first seen, so a redraw finds the same start', () => {
    const key = `test:${Math.random()}`
    expect(firstSeen(key, 100)).toBe(100)
    expect(firstSeen(key, 999)).toBe(100)
  })

  it('key a stretch by its first step or its first thought', () => {
    const tool = { type: 'tool', trace: { id: 'c1' } } as unknown as UiBlock
    const thought = { type: 'thinking', text: 'Looking at the diff' } as UiBlock
    expect(blocksKey([tool, thought])).toBe('tool:c1')
    expect(blocksKey([thought])).toBe('thinking:Looking at the diff')
  })
})
