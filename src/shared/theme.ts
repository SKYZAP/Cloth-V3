import type { Theme } from './types'

export function shownTheme(theme: Theme, systemIsLight: boolean): 'light' | 'dark' {
  if (theme === 'system') return systemIsLight ? 'light' : 'dark'
  return theme
}

export const WINDOW_COLORS = {
  dark: { background: '#0b0b0d', symbol: '#a9a9b7' },
  light: { background: '#e9e9ed', symbol: '#565662' }
} as const
