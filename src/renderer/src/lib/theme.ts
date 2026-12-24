import { useEffect } from 'react'
import { shownTheme } from '@shared/theme'
import type { Theme } from '@shared/types'
import { useSyncEffect } from './hooks'
import { useApp } from './store'

const LIGHT = '(prefers-color-scheme: light)'
const REMEMBERED = 'cloth.theme'

export function useTheme(theme: Theme): void {
  const loaded = useApp((s) => !!s.settings)
  useEffect(() => {
    if (!loaded) return
    localStorage.setItem(REMEMBERED, theme)
    const root = document.documentElement
    const query = window.matchMedia(LIGHT)
    const apply = () => {
      root.dataset.theme = shownTheme(theme, query.matches)
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--color-bg').trim())
    }
    apply()
    query.addEventListener('change', apply)
    return () => query.removeEventListener('change', apply)
  }, [theme, loaded])
}

export function useThemeChange(changed: () => void): void {
  useSyncEffect(() => {
    const watcher = new MutationObserver(changed)
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => watcher.disconnect()
  }, [])
}
