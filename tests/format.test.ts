import { describe, expect, it } from 'vitest'
import { timeShort } from '../src/renderer/src/lib/format'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

describe('short times in the chat list', () => {
  it.each([
    [0, 'now'],
    [-5 * MIN, 'now'],
    [50_000, '1m'],
    [59.4 * MIN, '59m'],
    [59.8 * MIN, '1h'],
    [23.4 * HOUR, '23h'],
    [23.8 * HOUR, '1d'],
    [12 * DAY, '12d'],
    [45 * DAY, '1mo'],
    [364 * DAY, '12mo'],
    [800 * DAY, '2y']
  ])('%d ms ago reads %s', (ago, text) => {
    expect(timeShort(1_800_000_000_000 - ago, 1_800_000_000_000)).toBe(text)
  })
})
