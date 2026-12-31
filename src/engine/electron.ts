import { homedir } from 'node:os'

const needsApp = (): never => {
  throw new Error('This works only in the Cloth app')
}

let version = ''
export const setVersion = (v: string): void => {
  version = v
}

export const app = { isPackaged: false, getVersion: () => version, getPath: () => homedir(), relaunch: needsApp, quit: needsApp }

export class BrowserWindow {
  static getFocusedWindow = () => null
  static getAllWindows = () => []
  constructor() {
    needsApp()
  }
}

export const dialog = { showOpenDialog: needsApp, showSaveDialog: needsApp }
export const shell = { openExternal: needsApp, openPath: needsApp, showItemInFolder: needsApp }
export const nativeImage = { createFromBuffer: needsApp, createFromPath: needsApp }
export const nativeTheme = { themeSource: 'system', shouldUseDarkColors: false }
export const globalShortcut = { register: () => false, unregister: () => undefined }
export const screen = { getAllDisplays: () => [], getPrimaryDisplay: needsApp }
export const desktopCapturer = { getSources: needsApp }
export const systemPreferences = { getMediaAccessStatus: () => 'denied', isTrustedAccessibilityClient: () => false }
