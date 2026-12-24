import { app } from 'electron'
import { existsSync } from 'node:fs'
import { HIDDEN, autostartFile, setAutostart } from './autostart'

const program = () => process.env.APPIMAGE || process.execPath

export const loginItemsAvailable = () => !!app?.isPackaged && !process.env.CLOTH_HOME

const loginOptions = () => (process.platform === 'win32' ? { path: process.execPath, args: [HIDDEN] } : {})

export function setOpenAtLogin(on: boolean): void {
  if (!loginItemsAvailable()) return
  if (process.platform === 'linux') return setAutostart(on, program())
  app.setLoginItemSettings({ openAtLogin: on, ...loginOptions() })
}

function opensAtLogin(): boolean {
  if (process.platform === 'linux') return existsSync(autostartFile())
  const now = app.getLoginItemSettings(loginOptions())
  return now.openAtLogin || now.status === 'requires-approval'
}

export function syncOpenAtLogin(wanted: boolean): boolean {
  if (!loginItemsAvailable()) return wanted
  const now = opensAtLogin()
  if (now && (!wanted || process.platform === 'linux')) setOpenAtLogin(wanted)
  return wanted && now
}

export function startedHidden(argv = process.argv): boolean {
  if (argv.includes(HIDDEN)) return true
  return process.platform === 'darwin' && loginItemsAvailable() && app.getLoginItemSettings().wasOpenedAtLogin
}
