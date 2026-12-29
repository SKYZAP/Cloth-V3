import type { Theme } from './types'

export function shownTheme(theme: Theme, systemIsLight: boolean): 'light' | 'dark' {
  if (theme === 'system') return systemIsLight ? 'light' : 'dark'
  return theme
}

export const WINDOW_COLORS = {
  dark: '#0b0b0d',
  light: '#e9e9ed'
} as const
