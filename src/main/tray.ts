import { Menu, Tray, nativeImage } from 'electron'
import { join } from 'node:path'
import { warned } from '@shared/failures'
import { errorMessage } from './core/context'
import type { Services } from './services'
import { trayItems, trayState } from './tray-menu'

const REFRESH_MS = 1000

function trayIcon(resources: string) {
  if (process.platform === 'darwin') return nativeImage.createFromPath(join(resources, 'trayTemplate.png'))
  return nativeImage.createFromPath(join(resources, 'icon.png')).resize({ width: 32, height: 32, quality: 'best' })
}

export class ClothTray {
  private tray: Tray | null = null
  private shown = ''
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private opts: { resources: string; services: Services; open(): void; quit(): void }
  ) {}

  get visible(): boolean {
    return !!this.tray
  }

  show(on: boolean): void {
    if (!on) {
      if (this.timer) clearTimeout(this.timer)
      this.timer = null
      this.tray?.destroy()
      this.tray = null
      this.shown = ''
      return
    }
    if (this.tray) return
    try {
      this.tray = new Tray(trayIcon(this.opts.resources))
    } catch (err) {
      this.opts.services.ctx.log('tray', 'could not add the Cloth icon', errorMessage(err))
      return
    }
    this.tray.setToolTip('Cloth')
    if (process.platform === 'win32') this.tray.on('click', () => this.opts.open())
    this.draw()
  }

  refresh(): void {
    if (!this.tray || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.draw()
    }, REFRESH_MS)
  }

  private draw(): void {
    if (!this.tray) return
    try {
      const items = trayItems(trayState(this.opts.services))
      const key = JSON.stringify(items)
      if (key === this.shown) return
      this.shown = key
      this.tray.setContextMenu(
        Menu.buildFromTemplate(items.map((i) => (i === 'line' ? { type: 'separator' as const } : { label: i.label, enabled: !!i.action, click: i.action === 'quit' ? this.opts.quit : this.opts.open })))
      )
    } catch (err) {
      warned('updating the tray menu')(err)
    }
  }
}
