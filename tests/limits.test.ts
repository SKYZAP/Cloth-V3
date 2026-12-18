import { describe, expect, it } from 'vitest'
import { lowered, overLimits, parseLimits, serializeLimits, SIZE_RULE } from '@shared/limits'

const file = (limits = {}, maxLines = 1000) => ({ version: 1 as const, maxLines, limits })

describe('per-project limits', () => {
  it('starts a file at its count before the change and refuses a rise', () => {
    const before = { 'no-magic-numbers': { 'a.ts': 3 } }
    expect(overLimits(file(), before, { 'no-magic-numbers': { 'a.ts': 3 } }, ['a.ts'])).toEqual([])
    expect(overLimits(file(), before, { 'no-magic-numbers': { 'a.ts': 4 } }, ['a.ts'])).toEqual([{ rule: 'no-magic-numbers', file: 'a.ts', count: 4, limit: 3 }])
  })

  it('holds a file to its recorded limit even when it had more before', () => {
    const limits = file({ 'no-magic-numbers': { 'invoice.ts': 14 } })
    expect(overLimits(limits, { 'no-magic-numbers': { 'invoice.ts': 15 } }, { 'no-magic-numbers': { 'invoice.ts': 15 } }, ['invoice.ts'])).toMatchObject([{ count: 15, limit: 14 }])
  })

  it('lets a problem move between files of the same change', () => {
    const before = { 'deep-nesting': { 'a.ts': 1 } }
    expect(overLimits(file(), before, { 'deep-nesting': { 'b.ts': 1 } }, ['a.ts', 'b.ts'])).toEqual([])
    expect(overLimits(file(), before, { 'deep-nesting': { 'a.ts': 1, 'b.ts': 1 } }, ['a.ts', 'b.ts'])).toHaveLength(1)
  })

  it('caps file size, allowing a split but no move of lines', () => {
    const before = { [SIZE_RULE]: { 'big.ts': 1180 } }
    expect(overLimits(file(), before, { [SIZE_RULE]: { 'big.ts': 600, 'part.ts': 600 } }, ['big.ts', 'part.ts'])).toEqual([])
    expect(overLimits(file(), before, { [SIZE_RULE]: { 'big.ts': 1181 } }, ['big.ts'])).toMatchObject([{ limit: 1180 }])
    expect(overLimits(file(), {}, { [SIZE_RULE]: { 'new.ts': 1001 } }, ['new.ts'])).toMatchObject([{ limit: 1000 }])
    expect(overLimits(file({}, 0), {}, { [SIZE_RULE]: { 'new.ts': 5000 } }, ['new.ts'])).toEqual([])
  })

  it('only ever lowers, and drops files that reach zero or fit', () => {
    const limits = file({ 'no-magic-numbers': { 'invoice.ts': 14, 'other.ts': 2 }, [SIZE_RULE]: { 'big.ts': 1180 } })
    const after = { 'no-magic-numbers': { 'invoice.ts': 11 }, [SIZE_RULE]: { 'big.ts': 600, 'part.ts': 600 } }
    expect(lowered(limits, {}, after, ['invoice.ts', 'big.ts', 'part.ts']).limits).toEqual({ 'no-magic-numbers': { 'invoice.ts': 11, 'other.ts': 2 }, [SIZE_RULE]: {} })
    expect(lowered(file({ r: { 'a.ts': 2 } }), {}, { r: { 'a.ts': 5 } }, ['a.ts']).limits).toEqual({ r: { 'a.ts': 2 } })
    expect(lowered(file(), { r: { 'a.ts': 3 } }, { r: { 'a.ts': 3 } }, ['a.ts']).limits).toEqual({ r: { 'a.ts': 3 } })
  })

  it('reads and writes the file in a stable form', () => {
    expect(parseLimits(null)).toEqual(file())
    expect(parseLimits('{"maxLines": 0, "limits": {"r": {"a.ts": 2}}}')).toEqual(file({ r: { 'a.ts': 2 } }, 0))
    expect(parseLimits('{"limits": {"r": {"a.ts": "x"}}}').limits).toEqual({})
    expect(serializeLimits(file({ z: { 'b.ts': 1, 'a.ts': 2 }, empty: {}, gone: { 'c.ts': 0 } }))).toBe('{\n  "version": 1,\n  "maxLines": 1000,\n  "limits": {\n    "z": {\n      "a.ts": 2,\n      "b.ts": 1\n    }\n  }\n}\n')
  })
})
