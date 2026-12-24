import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import type { ClothApi } from '@shared/api'
import { BACKUP_EXTENSION, BackupService, MIN_PASSWORD } from './core/backup'
import type { Services } from './services'

const FILTER = [{ name: 'Cloth backup', extensions: [BACKUP_EXTENSION] }]

async function saveAs(name: string, title: string, filters: Electron.FileFilter[]): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow()
  const opts = { title, defaultPath: join(app.getPath('documents'), name), filters }
  const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  return res.canceled || !res.filePath ? null : res.filePath
}

function restart(): void {
  setTimeout(() => {
    app.relaunch()
    app.quit()
  }, 300)
}

export function backupApi(s: Services): ClothApi['backup'] {
  let service: BackupService | null = null
  const backups = () => (service ??= new BackupService(s.ctx, app.getVersion(), process.env.CLOTH_HOME ? join(s.ctx.dataDir, 'backups', 'cloth') : join(app.getPath('documents'), 'Cloth backups')))
  return {
    status: async () => backups().status(),
    backUp: () => backups().backUp(),
    createMoveFile: async (password) => {
      if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters.`)
      const path = await saveAs(`Move Cloth.${BACKUP_EXTENSION}`, 'Move Cloth to a new computer', FILTER)
      if (!path) return null
      const { leftOut } = await backups().createLocked(path, password)
      return { path, leftOut }
    },
    pick: async () => {
      const win = BrowserWindow.getFocusedWindow()
      const opts = { title: 'Choose a Cloth backup', properties: ['openFile' as const], filters: FILTER }
      const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      const path = res.filePaths[0]
      return res.canceled || !path ? null : { path, locked: await backups().isLocked(path) }
    },
    check: (path, password) => backups().check(path, password),
    cancel: async (id) => backups().cancel(id),
    restore: async (id) => {
      backups().prepareRestore(id)
      restart()
    },
    undo: async () => {
      backups().prepareUndo()
      restart()
    }
  }
}

export function privacyApi(s: Services): ClothApi['privacy'] {
  return {
    list: async (filter) => s.sent.list(filter),
    summary: async () => s.sent.summary(),
    clear: async () => s.sent.clear(),
    save: async () => {
      const path = await saveAs('What left Cloth.csv', 'Save the list', [{ name: 'CSV', extensions: ['csv'] }])
      if (path) await writeFile(path, s.sent.csv())
      return path
    }
  }
}
