/** Renders a page in a hidden, sandboxed window and returns a PNG of it: a mockup board for the agent to look at, for its card's thumbnail, or for export. */
export type RenderPage = (url: string, width: number, height: number) => Promise<Buffer>

export interface RenderDetailedOptions {
  /** Time to wait after load for shaders, WebGL/WebGPU frames, CDN modules, and fonts (ms). Default 700, clamped 100..6000. */
  settleMs?: number
  /** Optional CSS selector to click after initial load (e.g. "#enter-floor" to dismiss an entry overlay). */
  click?: string
}

export interface RenderDetailedResult {
  png: Buffer
  /** Console error messages and page load errors captured during rendering. */
  errors: string[]
}

export type RenderPageDetailed = (url: string, width: number, height: number, opts?: RenderDetailedOptions) => Promise<RenderDetailedResult>

const LOAD_TIMEOUT = 15_000
/** After load: web fonts, a first animation frame, and a board's own start-up script. */
const SETTLE_MS = 700
const MAX_ERRORS = 20

export const renderPageDetailed: RenderPageDetailed = async (url, width, height, opts = {}) => {
  const { BrowserWindow } = await import('electron')
  const settleMs = Math.max(100, Math.min(6000, Math.round(opts.settleMs ?? SETTLE_MS)))
  const errors: string[] = []
  const win = new BrowserWindow({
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
      // level 3 = error in Electron console-message
      if (level >= 3 && errors.length < MAX_ERRORS) {
        const where = sourceId ? ` (${sourceId.split('/').pop()}:${line})` : ''
        errors.push(`${message}${where}`.slice(0, 400))
      }
    })
    win.webContents.on('render-process-gone', (_e, details) => {
      if (errors.length < MAX_ERRORS) errors.push(`Renderer process gone: ${details.reason}`)
    })
    await Promise.race([win.loadURL(url), new Promise((_, reject) => setTimeout(() => reject(new Error('The page took over 15 s to load')), LOAD_TIMEOUT))])
    // A page longer than the window would show its scrollbar down the picture's edge.
    await win.webContents.insertCSS('html{scrollbar-width:none}html::-webkit-scrollbar{display:none}').catch(() => undefined)
    await new Promise((r) => setTimeout(r, settleMs))
    if (opts.click?.trim()) {
      const sel = JSON.stringify(opts.click.trim())
      await win.webContents
        .executeJavaScript(`(() => { const el = document.querySelector(${sel}); if (el && typeof el.click === 'function') { el.click(); return true; } return false; })()`, true)
        .catch(() => undefined)
      await new Promise((r) => setTimeout(r, 350))
    }
    // Flush two animation frames so WebGL / WebGPU canvases finish presenting.
    await win.webContents
      .executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))')
      .catch(() => undefined)
    const img = await win.webContents.capturePage({ x: 0, y: 0, width, height })
    return { png: img.toPNG(), errors }
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}

export const renderPage: RenderPage = async (url, width, height) => {
  const { png } = await renderPageDetailed(url, width, height)
  return png
}

/** A PNG scaled down so its longer side is at most `max` px (models read big screenshots poorly and slowly). */
export async function shrinkPng(png: Buffer, max: number): Promise<Buffer> {
  const { nativeImage } = await import('electron')
  const img = nativeImage.createFromBuffer(png)
  const { width, height } = img.getSize()
  const s = Math.min(1, max / Math.max(width, height, 1))
  return s >= 1 ? png : img.resize({ width: Math.round(width * s), height: Math.round(height * s), quality: 'good' }).toPNG()
}
