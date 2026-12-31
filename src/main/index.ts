import { warned } from '@shared/failures'
import { mark, summary as startupSummary } from './core/startup-trace'
import { app, BrowserWindow, dialog, ipcMain, nativeImage, Notification, powerMonitor, powerSaveBlocker, protocol, safeStorage, shell } from 'electron'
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
import { startLook } from './appearance'
import { WINDOW_COLORS } from '@shared/theme'
import { HIDDEN } from './autostart'
import { setOpenAtLogin, startedHidden, syncOpenAtLogin } from './login-item'
import { ClothTray } from './tray'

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
let quitting = false
let tray: ClothTray | null = null
const TOLD_KEY = 'app.toldKeepsRunning'
const TRAY_CHANNELS = new Set(['workflow', 'boards', 'chat', 'agents'])

const keepsRunning = () => !process.env.CLOTH_SMOKE && !!services?.settings.get().keepRunning

function showWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return createWindow()
  if (process.platform === 'darwin') void app.dock?.show()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  updateTray()
}

function hideWindow(win: BrowserWindow): void {
  if (!win.isFullScreen()) return win.hide()
  win.once('leave-full-screen', () => win.hide())
  win.setFullScreen(false)
}

function updateTray(): void {
  const hidden = !!mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible() && !mainWindow.isMinimized()
  tray?.show(keepsRunning() || (hidden && !quitting && !process.env.CLOTH_SMOKE))
}

async function closeToTray(win: BrowserWindow, s: Services): Promise<void> {
  if (s.ctx.kv.get(TOLD_KEY, false)) return hideWindow(win)
  s.ctx.kv.set(TOLD_KEY, true)
  const where = process.platform === 'darwin' ? 'the menu bar' : 'the system tray'
  const { response } = await dialog.showMessageBox(win, {
    type: 'info',
    message: 'Cloth keeps running',
    detail: `Automations and your phone keep working after you close the window. Find Cloth in ${where}, or open it again, to come back or to quit.\n\nYou can change this in Settings, General.`,
    buttons: ['Keep running', 'Quit Cloth'],
    defaultId: 0,
    cancelId: 0
  })
  if (response === 1) return app.quit()
  if (!win.isDestroyed()) hideWindow(win)
}

const secrets: Secrets = {
  encrypt: (plain) => (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(plain) : Buffer.from(`plain:${plain}`)),
  decrypt: (data) => {
    const buf = Buffer.from(data)
    if (buf.subarray(0, 6).toString() === 'plain:') return buf.subarray(6).toString()
    return safeStorage.decryptString(buf)
  }
}

const savedLook = () => startLook(configLocations({ dataDir: app.getPath('userData'), packaged: app.isPackaged }).configDir)

function createWindow(hidden = false): void {
  const { zoomFactor, ...colors } = savedLook()
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    ...colors,
    title: 'Cloth',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    icon: join(__dirname, '../../resources/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      zoomFactor
    }
  })
  mainWindow = win
  win.on('close', (e) => {
    if (quitting || !services || !keepsRunning()) return
    e.preventDefault()
    void closeToTray(win, services)
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  mainWindow.once('ready-to-show', () => {
    mark('shown')
    if (!hidden) mainWindow?.show()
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
  ipcMain.handle('cloth:window', (e, action: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return false
    if (action === 'minimize') win.minimize()
    if (action === 'close') win.close()
    if (action === 'maximize') {
      if (win.isMaximized()) win.unmaximize()
      else win.maximize()
    }
    return !win.isDestroyed() && win.isMaximized()
  })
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
  app.on('second-instance', (_e, argv) => {
    if (mainWindow && !argv.includes(HIDDEN)) showWindow()
  })

  void app.whenReady().then(async () => {
    mark('ready')
    const hidden = startedHidden()
    if (hidden && process.platform === 'darwin') app.dock?.hide()
    const splashDelay = hidden ? null : process.env.CLOTH_SPLASH_DELAY ?? (process.env.CLOTH_SMOKE || process.env.CLOTH_PROBE ? null : '1500')
    if (splashDelay !== null) splash = openSplash({ delayMs: Number(splashDelay) || 0, version: app.getVersion(), light: savedLook().backgroundColor === WINDOW_COLORS.light, icon: join(__dirname, '../../resources/icon.png'), onShown: () => ((splashShown = true), mark('splash shown')) })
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
    createWindow(hidden)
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
        if (TRAY_CHANNELS.has(channel)) tray?.refresh()
      }
    })
    mark('services')
    const trust = (path: string) => {
      const error = applyNetworkCertificate(path, app.getPath('userData'))
      if (error) services?.ctx.log('network', 'the certificate in Settings › Web and network was not applied', error)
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
    tray = new ClothTray({ resources: join(__dirname, '../../resources'), services, open: showWindow, quit: () => app.quit() })
    updateTray()
    const loginWanted = services.settings.get().openAtLogin
    if (syncOpenAtLogin(loginWanted) !== loginWanted) services.settings.update({ openAtLogin: false })
    services.settings.onChange((next, prev) => {
      if (next.keepRunning !== prev.keepRunning) updateTray()
      if (next.openAtLogin !== prev.openAtLogin) setOpenAtLogin(next.openAtLogin)
    })
    powerMonitor.on('resume', () => services?.workflows.wake())
    void services.worktrees.sweep()
    services.boardHub.start()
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
        if (st.state === 'stopped' && st.installed && services?.lemonade.config().autoStart) return services.lemonade.start().then(() => undefined, warned('starting Lemonade'))
      }).catch(warned('checking Lemonade')).finally(() => {
        if (quitting || !services) return
        services.workflows.settleMissed()
        const { startModels } = services.settings.get()
        if (startModels.length) void import('./run/prepare').then((m) => services && m.loadStartModels(services, startModels))
      })
    }
    console.log(`[cloth] data dir ${app.getPath('userData')}; MCP ${services.mcp.status().url} running=${services.mcp.status().running}`)
    if (process.env.CLOTH_SMOKE && mainWindow) {
      const win = mainWindow
      const { runSmoke } = await import('./smoke')
      if (win.isVisible()) void runSmoke(win, services, process.env.CLOTH_SMOKE)
      else win.once('ready-to-show', () => void runSmoke(win, services!, process.env.CLOTH_SMOKE!))
    }

    app.on('activate', () => {
      if (!mainWindow?.isVisible()) showWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (!keepsRunning()) app.quit()
  })

  app.on('before-quit', (e) => {
    if (quitting || !services) {
      quitting = true
      return
    }
    e.preventDefault()
    quitting = true
    tray?.show(false)
    void computer?.release()
    services.workflows.stopScheduler()
    services.boardHub.stop()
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
    showWindow()
    if (e.sessionId) mainWindow?.webContents.send('cloth:event', 'chat', { sessionId: e.sessionId, type: 'focus' } satisfies ChatEvent)
  })
  n.show()
}

function notifyAutomation(e: WorkflowEvent): void {
  if (e.type === 'missed' && e.notify && Notification.isSupported()) {
    const count = e.missed.reduce((n, m) => n + m.count, 0)
    const n = new Notification({ title: `${count} automation ${count === 1 ? 'run was' : 'runs were'} missed`, body: `${e.missed.map((m) => m.name).join(', ')}. Open Automations to run ${e.missed.length === 1 ? 'it' : 'them'} now or skip.` })
    n.on('click', showWindow)
    n.show()
    return
  }
  if (e.type !== 'automation' || !e.notify || !Notification.isSupported()) return
  const n = new Notification({ title: e.ok ? e.title || e.name : `${e.name} failed`, body: e.summary || (e.ok ? 'Finished.' : 'The run failed. Open Automations to see why.'), silent: e.ok })
  n.on('click', showWindow)
  n.show()
}
