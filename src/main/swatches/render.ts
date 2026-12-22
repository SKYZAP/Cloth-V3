import { warned } from '@shared/failures'
import type { BrowserWindow } from 'electron'
import { walkIn, type WalkPage } from './walk'

export type RenderPage = (url: string, width: number, height: number) => Promise<Buffer>

export interface RenderDetailedOptions {
  settleMs?: number
  click?: string
}

export interface RenderDetailedResult {
  png: Buffer
  errors: string[]
}

export type RenderPageDetailed = (url: string, width: number, height: number, opts?: RenderDetailedOptions) => Promise<RenderDetailedResult>

const LOAD_TIMEOUT = 15_000
const SETTLE_MS = 700
const MAX_ERRORS = 20

async function withPage<T>(url: string, width: number, height: number, use: (win: BrowserWindow, errors: string[]) => Promise<T>): Promise<T> {
  const { BrowserWindow: Window } = await import('electron')
  const errors: string[] = []
  const win = new Window({
    show: false,
    width,
    height,
    useContentSize: true,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: true,
      backgroundThrottling: false,
      webgl: true
    }
  })
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.setAudioMuted(true)
    win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 3 && errors.length < MAX_ERRORS) {
        const where = sourceId ? ` (${sourceId.split('/').pop()}:${line})` : ''
        errors.push(`${message}${where}`.slice(0, 400))
      }
    })
    win.webContents.on('render-process-gone', (_e, details) => {
      if (errors.length < MAX_ERRORS) errors.push(`Renderer process gone: ${details.reason}`)
    })
    await Promise.race([win.loadURL(url), new Promise((_, reject) => setTimeout(() => reject(new Error('The page took over 15 s to load')), LOAD_TIMEOUT))])
    return await use(win, errors)
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}

export const renderPageDetailed: RenderPageDetailed = async (url, width, height, opts = {}) => {
  const settleMs = Math.max(100, Math.min(6000, Math.round(opts.settleMs ?? SETTLE_MS)))
  return withPage(url, width, height, async (win, errors) => {
    await win.webContents.insertCSS('html{scrollbar-width:none}html::-webkit-scrollbar{display:none}').catch(warned('hiding the scrollbars'))
    await new Promise((r) => setTimeout(r, settleMs))
    if (opts.click?.trim()) {
      const sel = JSON.stringify(opts.click.trim())
      await win.webContents
        .executeJavaScript(`(() => { const el = document.querySelector(${sel}); if (el && typeof el.click === 'function') { el.click(); return true; } return false; })()`, true)
        .catch(warned('clicking in the swatch'))
      await new Promise((r) => setTimeout(r, 350))
    }
    await win.webContents
      .executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))')
      .catch(warned('waiting for the swatch to paint'))
    const img = await win.webContents.capturePage({ x: 0, y: 0, width, height })
    return { png: img.toPNG(), errors }
  })
}

export const walkPage: WalkPage = (url, opts) =>
  withPage(url, 1280, 720, async (win, errors) => {
    const seconds = Math.max(3, Math.min(60, opts.seconds ?? 20))
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('The page stopped responding during the walk')), (seconds + 40) * 1000)
      win.webContents.once('render-process-gone', () => reject(new Error('The page crashed during the walk')))
    })
    try {
      return { run: await Promise.race([walkIn(win, opts), late]), errors }
    } finally {
      clearTimeout(timer)
    }
  })

export async function rasterizeSvg(svg: string, size: number): Promise<Buffer> {
  const source = JSON.stringify(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`)
  return withPage('data:text/html,<!doctype html>', 64, 64, async (win) => {
    const url = (await win.webContents.executeJavaScript(`(async () => {
      const img = new Image();
      img.src = ${source};
      await img.decode();
      const w = img.naturalWidth || 1, h = img.naturalHeight || 1, k = ${Math.round(size)} / Math.max(w, h);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k));
      c.height = Math.max(1, Math.round(h * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/png');
    })().catch(() => '')`)) as string
    if (!url) throw new Error('The SVG could not be drawn. Check that it is valid and has a width and height or a viewBox.')
    return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
  })
}

export const renderPage: RenderPage = async (url, width, height) => {
  const { png } = await renderPageDetailed(url, width, height)
  return png
}

export async function shrinkPng(png: Buffer, max: number): Promise<Buffer> {
  const { nativeImage } = await import('electron')
  const img = nativeImage.createFromBuffer(png)
  const { width, height } = img.getSize()
  const s = Math.min(1, max / Math.max(width, height, 1))
  return s >= 1 ? png : img.resize({ width: Math.round(width * s), height: Math.round(height * s), quality: 'good' }).toPNG()
}
