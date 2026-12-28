import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, nativeTheme } from 'electron'
import { absentSync } from '@shared/failures'
import { stepTextSize, textSizeKey, zoomFor } from '@shared/text-size'
import { shownTheme, WINDOW_COLORS } from '@shared/theme'
import type { Settings } from '@shared/types'
import { stripJsonComments } from './core/config-files'
import { SETTINGS_FILE, type SettingsService } from './core/settings'
import { DEFAULT_SETTINGS } from '@shared/settings-defaults'

type Look = Pick<Settings, 'theme' | 'textSize'>

const WINDOW_BUTTONS_HEIGHT = 64

function look({ theme, textSize }: Look) {
  nativeTheme.themeSource = theme
  const { background, symbol } = WINDOW_COLORS[shownTheme(theme, !nativeTheme.shouldUseDarkColors)]
  return { backgroundColor: background, titleBarOverlay: process.platform === 'darwin' ? undefined : { color: '#00000000', symbolColor: symbol, height: Math.round(WINDOW_BUTTONS_HEIGHT * zoomFor(textSize)) }, zoomFactor: zoomFor(textSize) }
}

export function startLook(configDir: string): ReturnType<typeof look> {
  const saved = absentSync(() => JSON.parse(stripJsonComments(readFileSync(join(configDir, SETTINGS_FILE), 'utf8')) || '{}') as Partial<Look>, {}, 'reading the saved theme')
  return look({ theme: saved.theme ?? DEFAULT_SETTINGS.theme, textSize: saved.textSize ?? DEFAULT_SETTINGS.textSize })
}

const isApp = (w: BrowserWindow): boolean => {
  const url = w.webContents.getURL()
  const dev = process.env.ELECTRON_RENDERER_URL
  return dev ? url.startsWith(dev) : /\/renderer\/index\.html$/.test(url.split(/[?#]/)[0])
}

export function startAppearance(settings: SettingsService, changed: () => void): void {
  const apply = (w: BrowserWindow) => {
    if (w.isDestroyed() || !isApp(w)) return
    const l = look(settings.get())
    w.setBackgroundColor(l.backgroundColor)
    if (l.titleBarOverlay) w.setTitleBarOverlay(l.titleBarOverlay)
    if (w.webContents.getZoomFactor() !== l.zoomFactor) w.webContents.setZoomFactor(l.zoomFactor)
  }
  const applyAll = () => BrowserWindow.getAllWindows().forEach(apply)
  const attach = (w: BrowserWindow) => {
    w.webContents.on('did-finish-load', () => apply(w))
    w.webContents.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown' || !isApp(w)) return
      const step = textSizeKey({ key: input.key, mod: process.platform === 'darwin' ? input.meta : input.control, alt: input.alt })
      if (step === null) return
      e.preventDefault()
      const now = settings.get().textSize
      const next = step === 0 ? 'normal' : stepTextSize(now, step)
      if (next === now) return
      settings.update({ textSize: next })
      changed()
    })
    apply(w)
  }
  BrowserWindow.getAllWindows().forEach(attach)
  app.on('browser-window-created', (_e, w) => attach(w))
  nativeTheme.on('updated', applyAll)
  settings.onChange((next, prev) => {
    if (next.theme !== prev.theme || next.textSize !== prev.textSize) applyAll()
  })
}
