import { expect, it } from 'vitest'
import { shownTheme } from '@shared/theme'

it('follows the computer only when the theme matches the system', () => {
  expect(shownTheme('system', true)).toBe('light')
  expect(shownTheme('system', false)).toBe('dark')
  expect(shownTheme('dark', true)).toBe('dark')
  expect(shownTheme('light', false)).toBe('light')
})
