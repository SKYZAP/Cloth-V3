import { describe, expect, it } from 'vitest'
import { arms, bullets, withoutBullet } from '../bench/agents-md/run.mjs'

const doc = '# A\r\n\r\n- one\r\n  more of one\r\n- two\r\n\r\n## B\r\n\r\n- three\r\n'

describe('the AGENTS.md ablation bench', () => {
  it('reads each bullet with its wrapped lines', () => {
    expect(bullets(doc).map((b) => b.text)).toEqual(['one more of one', 'two', 'three'])
  })

  it('drops one bullet and keeps everything else as it was', () => {
    expect(withoutBullet(doc, 0)).toBe('# A\r\n\r\n- two\r\n\r\n## B\r\n\r\n- three\r\n')
    expect(withoutBullet(doc, 2)).toBe('# A\r\n\r\n- one\r\n  more of one\r\n- two\r\n\r\n## B\r\n\r\n')
  })

  it('expands "lines" into one arm per bullet', () => {
    expect(arms('full,none,lines', doc)).toEqual(['full', 'none', 'minus:0', 'minus:1', 'minus:2'])
  })
})
