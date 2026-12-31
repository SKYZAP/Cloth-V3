import * as vscode from 'vscode'
import { errorMessage, warned } from '@shared/failures'
import type { SwatchEvent, SwatchLink, SwatchServerStatus } from '@shared/swatches'
import { framePage, localPage, messagePage, pageMoved } from '../shared/swatch-page'
import type { ClothLink } from './link'

const TAB = 'cloth.swatch'

interface Tab {
  panel: vscode.WebviewPanel
  loads: number
}

export class SwatchTabs implements vscode.Disposable {
  private tabs = new Map<string, Tab>()
  private watch: vscode.Disposable

  constructor(
    private icon: vscode.Uri,
    private link: ClothLink
  ) {
    this.watch = link.onEvent(({ channel, payload }) => {
      if (channel !== 'swatches') return
      for (const [id, tab] of this.tabs) if (pageMoved(payload as SwatchEvent, id)) void this.reload(id, tab).catch(warned('showing a swatch again'))
    })
  }

  dispose(): void {
    this.watch.dispose()
    this.tabs.forEach((t) => t.panel.dispose())
  }

  async open(id: string, title: string): Promise<void> {
    const page = await this.page(id)
    const there = this.tabs.get(id)
    if (there) {
      there.panel.title = title
      return there.panel.reveal()
    }
    const panel = vscode.window.createWebviewPanel(TAB, title, vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] })
    const tab: Tab = { panel, loads: 0 }
    panel.iconPath = this.icon
    this.tabs.set(id, tab)
    panel.onDidDispose(() => this.tabs.delete(id))
    this.show(tab, page)
  }

  async openInBrowser(): Promise<void> {
    const id = [...this.tabs].find(([, t]) => t.panel.active)?.[0]
    if (id) await vscode.env.openExternal(vscode.Uri.parse((await this.page(id)).href, true))
  }

  private async page(id: string): Promise<URL> {
    const [status, links] = await Promise.all([this.link.call('swatches.status', []), this.link.call('swatches.links', [id])])
    return localPage(status as SwatchServerStatus, links as SwatchLink[])
  }

  private async reload(id: string, tab: Tab): Promise<void> {
    const page = await this.page(id).catch((err: unknown) => errorMessage(err))
    if (this.tabs.get(id) === tab) this.show(tab, page)
  }

  private show(tab: Tab, page: URL | string): void {
    const { title } = tab.panel
    tab.panel.webview.html = typeof page === 'string' ? messagePage(title, page) : framePage(title, page, ++tab.loads)
  }
}
