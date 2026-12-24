import { expect, it } from 'vitest'
import { DEFAULT_DESIGN, PRESETS, hasReadableText, sanitizeDesign } from '../src/shared/design'

it('every finished look has readable text in the themes it uses', () => {
  expect(PRESETS.filter((p) => !hasReadableText(sanitizeDesign(p.input))).map((p) => p.name)).toEqual([])
})

it('a pinned brand colour that hides its own text is caught', () => {
  expect(hasReadableText({ ...DEFAULT_DESIGN, mode: 'light', brand: '#ffff00', pinBrand: true })).toBe(false)
})
