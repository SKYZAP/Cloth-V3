import { describe, expect, it } from 'vitest'
import { dayOf, jumpResults, quoted, type JumpItem } from '../src/renderer/src/lib/quickJump'

const item = (group: JumpItem['group'], label: string, extra: Partial<JumpItem> = {}): JumpItem => ({ id: `${group}:${label}`, group, label, place: 'Page', ...extra })
const labels = (r: ReturnType<typeof jumpResults>) => r.groups.map((g) => [g.group, g.items.map((i) => i.label)])
const chosen = (r: ReturnType<typeof jumpResults>) => r.groups.flatMap((g) => g.items)[r.best]?.label

describe('quick jump', () => {
  it('groups what matches as Chats, Messages, Go to and Do, whatever order it came in', () => {
    const r = jumpResults(
      [
        item('Do', 'New chat about “release”', { found: true }),
        item('Go to', 'Boards'),
        item('Go to', 'Weekly release check'),
        item('Messages', '“…tag it after the tests pass”', { found: true }),
        item('Chats', 'Release notes for 1.8'),
        item('Chats', 'Fix the login redirect')
      ],
      'release'
    )
    expect(labels(r)).toEqual([
      ['Chats', ['Release notes for 1.8']],
      ['Messages', ['“…tag it after the tests pass”']],
      ['Go to', ['Weekly release check']],
      ['Do', ['New chat about “release”']]
    ])
    expect(chosen(r)).toBe('Release notes for 1.8')
  })

  it('starts on the page whose name was typed, even when a chat mentions it', () => {
    const r = jumpResults([item('Chats', 'Which skills do I have?'), item('Go to', 'Skills', { place: 'Library' })], 'skills')
    expect(chosen(r)).toBe('Skills')
  })

  it('finds things by where they live and by other words for them', () => {
    const items = [item('Go to', 'Usage', { place: 'Settings', words: 'dashboard cost' }), item('Go to', 'Boards')]
    expect(labels(jumpResults(items, 'dashboard'))).toEqual([['Go to', ['Usage']]])
    expect(labels(jumpResults(items, 'settings cost'))).toEqual([['Go to', ['Usage']]])
    expect(jumpResults(items, 'zzzz').groups).toEqual([])
  })

  it('keeps long lists, such as every model, out of the way until something is typed', () => {
    const items = [item('Do', 'New chat'), item('Do', 'Use Bonsai', { onlySearch: true })]
    expect(labels(jumpResults(items, ''))).toEqual([['Do', ['New chat']]])
    expect(labels(jumpResults(items, 'bonsai'))).toEqual([['Do', ['Use Bonsai']]])
  })

  it('matches model-switch items with or without trailing punctuation', () => {
    const items = [
      item('Do', 'Switch model: gpt-4o', { place: 'OpenAI', words: 'switch model openai', onlySearch: true }),
      item('Do', 'Use gpt-4o', { place: 'OpenAI', words: 'switch model openai', onlySearch: true })
    ]
    expect(labels(jumpResults(items, 'Switch model: '))).toEqual([['Do', ['Switch model: gpt-4o', 'Use gpt-4o']]])
    expect(labels(jumpResults(items, 'switch model '))).toEqual([['Do', ['Switch model: gpt-4o', 'Use gpt-4o']]])
  })

  it('shows at most six chats', () => {
    const r = jumpResults(Array.from({ length: 300 }, (_, i) => item('Chats', `Menu ${i}`)), 'menu')
    expect(r.groups[0].items).toHaveLength(6)
  })
})

describe('what a result says', () => {
  it('quotes the words around the match and leaves out hits on the title alone', () => {
    expect(quoted('…tag the «release» after the tests pass…')).toBe('“…tag the release after the tests pass”')
    expect(quoted('nothing marked here')).toBeNull()
    expect(quoted(`«a» ${'word '.repeat(60)}`)!.length).toBeLessThan(90)
  })

  it('names recent days and dates the rest', () => {
    const now = new Date(2026, 5, 17, 9).getTime()
    expect(dayOf(new Date(2026, 5, 17, 1).getTime(), now)).toBe('Today')
    expect(dayOf(new Date(2026, 5, 16, 23).getTime(), now)).toBe('Yesterday')
    expect(dayOf(new Date(2025, 5, 1).getTime(), now)).toContain('2025')
  })
})
