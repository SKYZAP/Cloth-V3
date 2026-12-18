import { warned } from '@shared/failures'
import { mark, summary as startupSummary } from './core/startup-trace'
import { app, BrowserWindow, ipcMain, nativeImage, Notification, powerSaveBlocker, protocol, safeStorage, shell } from 'electron'
import { createReadStream, existsSync } from 'node:fs'
import { Readable } from 'node:stream'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ClothApi } from '@shared/api'
import type { Services } from './services'
import type { Secrets } from './core/context'
import { errorMessage } from './core/context'
import type { UsageService } from './core/usage'
import type { ChatEvent, UsageSource, WorkflowEvent } from '@shared/types'
import { loadLoginShellPath } from './core/shell-env'
import { configLocations } from './core/config-files'
import { runPendingReset } from './core/reset'
import type { ComputerController } from './computer/tool'
import { openSplash, type Splash } from './splash'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
mark('main loaded')

if (!app.isPackaged && !process.env.CLOTH_HOME) app.setPath('userData', join(app.getPath('appData'), 'Cloth-dev'))
if (process.env.CLOTH_HOME) app.setPath('userData', process.env.CLOTH_HOME)

protocol.registerSchemesAsPrivileged([{ scheme: 'cloth-image', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

const firstExisting = (...paths: string[]) => paths.find((p) => existsSync(p)) ?? null

let mainWindow: BrowserWindow | null = null
let services: Services | null = null
let computer: ComputerController | null = null
let splash: Splash | null = null
let splashShown = false

const secrets: Secrets = {
  encrypt: (plain) => (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(plain) : Buffer.from(`plain:${plain}`)),
  decrypt: (data) => {
    const buf = Buffer.from(data)
    if (buf.subarray(0, 6).toString() === 'plain:') return buf.subarray(6).toString()
    return safeStorage.decryptString(buf)
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: '#141518',
    title: 'Cloth',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? undefined : { color: '#141518', symbolColor: '#bdbdc5', height: 36 },
    icon: join(__dirname, '../../resources/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  mainWindow.once('ready-to-show', () => {
    mark('shown')
    mainWindow?.show()
    if (splashShown) mark('splash closed')
    splash?.close()
  })
  mainWindow.webContents.once('did-finish-load', () => mark('page loaded'))
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(process.env.ELECTRON_RENDERER_URL ?? 'file://')) e.preventDefault()
  })
  if (process.env.ELECTRON_RENDERER_URL) void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
}

const IPC_SOURCE: Record<string, UsageSource> = { chat: 'chat', rag: 'knowledge', skills: 'skills', workflows: 'workflow', tools: 'tools', web: 'tools', mcp: 'mcp' }

function makeDispatch(api: ClothApi, usage: UsageService) {
  return async (path: string, args: unknown[]): Promise<unknown> => {
    const [ns, method] = path.split('.') as [keyof ClothApi, string]
    const fn = Object.hasOwn(api, ns) ? (api[ns] as Record<string, (...a: unknown[]) => Promise<unknown>>)[method] : undefined
    if (typeof fn !== 'function' || !Object.hasOwn(api[ns], method)) throw new Error(`Unknown API ${path}`)
    return usage.run({ source: IPC_SOURCE[ns] ?? 'other' }, () => fn(...(args ?? [])))
  }
}

function registerIpc(dispatch: (path: string, args: unknown[]) => Promise<unknown>): void {
  ipcMain.handle('cloth:invoke', async (_e, path: string, args: unknown[]) => {
    try {
      return { ok: true, value: await dispatch(path, args) }
    } catch (err) {
      console.error(`[ipc] ${path} failed`, err)
      return { ok: false, error: errorMessage(err) }
    }
  })
}

let awakeBlocker: number | null = null
function keepAwake(on: boolean): void {
  if (on && awakeBlocker === null) awakeBlocker = powerSaveBlocker.start('prevent-app-suspension')
  if (!on && awakeBlocker !== null) {
    powerSaveBlocker.stop(awakeBlocker)
    awakeBlocker = null
  }
}

function devUpdates(updater: { forceDevUpdateConfig: boolean }): boolean {
  if (app.isPackaged || process.env.CLOTH_DEV_UPDATES !== '1') return false
  updater.forceDevUpdateConfig = true
  return true
}

let markServicesReady!: (s: Services) => void
const servicesReady = new Promise<Services>((resolve) => (markServicesReady = resolve))
let markDispatchReady!: (d: (path: string, args: unknown[]) => Promise<unknown>) => void
const dispatchReady = new Promise<(path: string, args: unknown[]) => Promise<unknown>>((resolve) => (markDispatchReady = resolve))

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()
else {
  const reset = runPendingReset(app.getPath('userData'), { also: [configLocations({ dataDir: app.getPath('userData'), packaged: app.isPackaged }).configDir] })
  if (reset) console.log(`[cloth] reset: removed ${reset.removed.length} items${reset.failed.length ? `; couldn't remove ${reset.failed.join(', ')}` : ''}`)
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  void app.whenReady().then(async () => {
    mark('ready')
    const splashDelay = process.env.CLOTH_SPLASH_DELAY ?? (process.env.CLOTH_SMOKE || process.env.CLOTH_PROBE ? null : '1500')
    if (splashDelay !== null) splash = openSplash({ delayMs: Number(splashDelay) || 0, version: app.getVersion(), icon: join(__dirname, '../../resources/icon.png'), onShown: () => ((splashShown = true), mark('splash shown')) })
    app.setAppUserModelId(app.isPackaged ? 'dev.cloth.app' : 'dev.cloth.app.source')
    registerIpc(async (path, args) => (await dispatchReady)(path, args))
    protocol.handle('cloth-image', async (req) => {
      const id = new URL(req.url).pathname.replace(/^\/+/, '')
      const found = await (await servicesReady).images.file(id)
      if (!found) return new Response('Not found', { status: 404 })
      return new Response(Readable.toWeb(createReadStream(found.file)) as ReadableStream, {
        headers: { 'content-type': found.mime, 'cache-control': 'max-age=31536000, immutable' }
      })
    })
    createWindow()
    mark('window')
    splash?.step('Loading the agent and its tools…')
    await new Promise<void>((resolve) => {
      mainWindow?.once('ready-to-show', () => setTimeout(resolve, 50))
      setTimeout(resolve, 2000)
    })
    const modules = Promise.all([import('./services'), import('./api'), import('./web/trust'), import('./computer/host'), import('electron-updater')])
    await loadLoginShellPath().catch(warned('reading the login shell PATH'))
    const [{ createServices }, { createApi }, { applyNetworkCertificate }, { createComputer }, { default: electronUpdater }] = await modules
    mark('modules')
    splash?.step('Starting services…')
    const resources = app.isPackaged ? process.resourcesPath : null
    services = createServices({
      openUrl: (url) => void shell.openExternal(url),
      dataDir: app.getPath('userData'),
      ...configLocations({ dataDir: app.getPath('userData'), packaged: app.isPackaged }),
      watchConfig: true,
      sidecarsDir: resources ?? join(app.getAppPath(), 'sidecars'),
      examplesDir: resources ? join(resources, 'examples') : join(app.getAppPath(), 'resources', 'examples'),
      exportToolchain: {
        runnerDir: () => firstExisting(resources ? join(resources, 'flow-runner') : join(app.getAppPath(), 'build', 'runner-dist', 'win-unpacked')),
        nsisDir: () => firstExisting(resources ? join(resources, 'nsis') : join(app.getAppPath(), 'build', 'nsis')),
        iconPng: async () => nativeImage.createFromPath(join(__dirname, '../../resources/icon.png')).resize({ width: 256, height: 256, quality: 'best' }).toPNG(),
        defaultOutputDir: () => process.env.CLOTH_EXPORT_DIR ?? app.getPath('downloads'),
        clothVersion: app.getVersion()
      },
      updates: { version: app.getVersion(), updater: (app.isPackaged && process.platform !== 'darwin') || devUpdates(electronUpdater.autoUpdater) ? electronUpdater.autoUpdater : null },
      secrets,
      emit: (channel, payload) => {
        for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('cloth:event', channel, payload)
        services?.remote.broadcast(channel, payload)
        if (channel === 'workflow') notifyAutomation(payload as WorkflowEvent)
        if (channel === 'chat') notifyChatReport(payload as ChatEvent)
      }
    })
    mark('services')
    const trust = (path: string) => {
      const error = applyNetworkCertificate(path, app.getPath('userData'))
      if (error) services?.ctx.log('network', 'the certificate in Settings → Network was not applied', error)
    }
    trust(services.settings.get().webCaCertPath)
    services.settings.onChange((next, prev) => next.webCaCertPath !== prev.webCaCertPath && trust(next.webCaCertPath))
    computer = createComputer((notice) => services?.ctx.emit('computer', notice))
    services.runtime.attachComputer(computer)
    services.approvals.onWait = (sessionId) => void computer?.release(sessionId)
    const dispatch = makeDispatch(createApi(services), services.providers.usage)
    markDispatchReady(dispatch)
    markServicesReady(services)
    mark('api')
    splash?.step('Starting the MCP server and the remote link…')
    services.remote.attach({ dispatch, keepAwake, version: app.getVersion() })
    services.workflows.startScheduler()
    void services.worktrees.sweep()
    services.boards.start()
    void services.updates.checkIfDue()
    await Promise.all([services.mcp.restart(), services.remote.restart(), services.swatches.restart()])
    void services.mcpClients.startAll()
    mark('servers')
    if (process.env.CLOTH_STARTUP_TRACE && mainWindow) {
      const paint = await mainWindow.webContents.executeJavaScript(`(() => { const p = performance.getEntriesByName('first-contentful-paint')[0]; return p ? performance.timeOrigin + p.startTime : null })()`).catch(warned('reading the first paint time', null))
      if (typeof paint === 'number') mark(`first paint ${Math.round(paint - performance.timeOrigin)}ms (logged)`)
    }
    const line = startupSummary()
    console.log(`[cloth] startup: ${line}`)
    services.ctx.log('startup', line)
    if (!app.isPackaged && process.env.CLOTH_PAIR_FILE) {
      const { writeFile } = await import('node:fs/promises')
      await writeFile(process.env.CLOTH_PAIR_FILE, (await services.remote.pair()).link)
    }
    services.web.warm()
    if (!process.env.CLOTH_SMOKE) {
      void services.examples.seedIfNeeded()
      void services.lemonade.refreshStatus().then((st) => {
        if (st.state === 'stopped' && st.installed && services?.lemonade.config().autoStart) void services.lemonade.start().catch(warned('starting Lemonade'))
      }).catch(warned('checking Lemonade'))
    }
    console.log(`[cloth] data dir ${app.getPath('userData')}; MCP ${services.mcp.status().url} running=${services.mcp.status().running}`)
    if (process.env.CLOTH_SMOKE && mainWindow) {
      const win = mainWindow
      const { runSmoke } = await import('./smoke')
      if (win.isVisible()) void runSmoke(win, services, process.env.CLOTH_SMOKE)
      else win.once('ready-to-show', () => void runSmoke(win, services!, process.env.CLOTH_SMOKE!))
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  let quitting = false
  app.on('before-quit', (e) => {
    if (quitting || !services) return
    e.preventDefault()
    quitting = true
    void computer?.release()
    services.workflows.stopScheduler()
    services.boards.stop()
    services.lsp.disposeAll()
    services.panel.terminals.killAll()
    services.panel.disposeWatchers()
    void Promise.allSettled([services.mcp.stop(), services.web.stop(), services.remote.stop(), services.swatches.stop(), services.containers.stopAll(), services.mcpClients.stopAll(), services.runs.stopAll(), services.lemonade.stopAll(), services.providers.settle(), services.background.stopAll()]).finally(() => app.quit())
  })
}

function notifyChatReport(e: ChatEvent): void {
  if (!Notification.isSupported()) return
  if (BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isFocused())) return
  let title = ''
  let body = ''
  if (e.type === 'report') {
    title = e.title
    body = e.body
  } else if (e.type === 'approval') {
    title = 'Cloth needs your approval'
    body = e.approval.kind === 'command' ? `Run command: ${e.approval.command ?? e.approval.path}` : `${e.approval.kind} ${e.approval.path}`
  } else if (e.type === 'question') {
    title = 'Cloth has a question'
    body = e.question.question
  } else {
    return
  }
  const n = new Notification({ title, body })
  n.on('click', () => {
    const w = BrowserWindow.getAllWindows()[0]
    if (!w) return
    if (w.isMinimized()) w.restore()
    w.focus()
    if (e.sessionId) w.webContents.send('cloth:event', 'chat', { sessionId: e.sessionId, type: 'focus' } satisfies ChatEvent)
  })
  n.show()
}

function notifyAutomation(e: WorkflowEvent): void {
  if (e.type !== 'automation' || !e.notify || !Notification.isSupported()) return
  const n = new Notification({ title: e.ok ? e.title || e.name : `${e.name} failed`, body: e.summary || (e.ok ? 'Finished.' : 'The run failed. Open Flows to see why.'), silent: e.ok })
  n.on('click', () => {
    const w = BrowserWindow.getAllWindows()[0]
    if (!w) return
    if (w.isMinimized()) w.restore()
    w.focus()
  })
  n.show()
}
