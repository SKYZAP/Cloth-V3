import { describe, expect, it } from 'vitest'
import { memoryForPrompt, memoryLine, parseMemory } from '../src/shared/memory'

describe('agent memory notes', () => {
  it('memoryLine_whenKeptInAChat_shouldRecordTheDateAndChat', () => {
    const line = memoryLine('- Keep CRLF files CRLF', new Date('2026-12-04T10:00:00Z'), 'abc-1')
    expect(line).toBe('- Keep CRLF files CRLF <!-- 2026-12-04 chat:abc-1 -->')
    expect(parseMemory(line)).toEqual([{ text: 'Keep CRLF files CRLF', date: '2026-12-04', chatId: 'abc-1', line }])
  })

  it('parseMemory_whenWrittenByHand_shouldHaveNoSource', () => {
    expect(parseMemory('- Tabs, not spaces\n\n* Never merge')).toMatchObject([
      { text: 'Tabs, not spaces', date: null, chatId: null },
      { text: 'Never merge', date: null, chatId: null }
    ])
  })

  it('memoryForPrompt_shouldDropWhereFromComments', () => {
    const text = [memoryLine('Run e2e first', new Date('2026-12-01T00:00:00Z'), 'x'), '- By hand'].join('\n')
    expect(memoryForPrompt(text)).toBe('- Run e2e first\n- By hand')
  })
})
