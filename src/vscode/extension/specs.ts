import * as vscode from 'vscode'
import { errorMessage, warned } from '@shared/failures'
import { specOutline } from '@shared/spec-doc'
import type { ChatEvent, WorkspaceEntry, WorkspaceFile } from '@shared/types'
import type { FromPanel, ToPanel } from '../shared/messages'
import { docsIn, SPEC_DOCS, specFolder, type SpecDoc, type SpecDocs } from '../shared/specs'
import { mockupPage } from '../shared/swatch-page'
import { openFile } from './changes'
import type { ClothLink } from './link'
import { scriptPage } from './page'

interface Tab {
  panel: vscode.WebviewPanel
  chat: string
  show(): Promise<void>
}

export class SpecTabs implements vscode.Disposable {
  private tabs = new Map<string, Tab>()
  private watch: vscode.Disposable

  constructor(
    private icon: vscode.Uri,
    private files: vscode.Uri,
    private link: ClothLink
  ) {
    this.watch = link.onEvent(({ channel, payload }) => {
      const e = payload as ChatEvent
      if (channel !== 'chat' || (e.type !== 'end' && e.type !== 'setup')) return
      for (const tab of this.tabs.values()) if (tab.chat === e.sessionId) void tab.show().catch(warned('showing a spec again'))
    })
  }

  dispose(): void {
    this.watch.dispose()
    this.tabs.forEach((t) => t.panel.dispose())
  }

  async look(chat: string, slug: string): Promise<SpecDocs> {
    const files = (await this.link.call('panel.list', [chat, specFolder(slug)]).catch(warned('listing a spec', []))) as WorkspaceEntry[]
    const docs = docsIn(files)
    return { ...(docs.includes('spec') ? specOutline(await this.read(chat, slug, 'spec')) : { title: null, leftOut: [] }), docs }
  }

  async open(chat: string, slug: string, doc: SpecDoc): Promise<void> {
    const key = `${chat}/${slug}/${doc}`
    const there = this.tabs.get(key)
    if (there) {
      there.panel.reveal()
      return there.show()
    }
    const text = await this.read(chat, slug, doc)
    const title = `${SPEC_DOCS[doc].name}: ${(await this.look(chat, slug)).title ?? slug}`
    const panel = vscode.window.createWebviewPanel('cloth.spec', title, vscode.ViewColumn.Active, { enableScripts: doc !== 'mockup', enableFindWidget: true, retainContextWhenHidden: true, localResourceRoots: [this.files] })
    panel.iconPath = this.icon
    const draw = doc === 'mockup' ? this.mockup(panel, title) : this.document(panel, title, chat)
    this.tabs.set(key, { panel, chat, show: async () => draw(await this.read(chat, slug, doc)) })
    panel.onDidDispose(() => this.tabs.delete(key))
    draw(text)
  }

  private mockup(panel: vscode.WebviewPanel, title: string): (text: string) => void {
    let shown: string | null = null
    return (text) => {
      if (text === shown) return
      shown = text
      panel.webview.html = mockupPage(title, text)
    }
  }

  private document(panel: vscode.WebviewPanel, title: string, chat: string): (text: string) => void {
    const { webview } = panel
    let shown = ''
    const post = (m: ToPanel) => void webview.postMessage(m)
    const act = async (m: Extract<FromPanel, { t: 'act' }>) => {
      if (m.act.do === 'copy') return vscode.env.clipboard.writeText(m.act.text)
      if (m.act.do === 'openFile') return openFile((await this.link.call('panel.root', [chat])) as string | null, m.act.path, m.act.line)
      throw new Error('A spec can’t do that')
    }
    webview.onDidReceiveMessage((m: FromPanel) => {
      if (m.t === 'ready') return post({ t: 'document', title, text: shown })
      if (m.t !== 'act') return
      void act(m).then(
        () => post({ t: 'result', id: m.id, ok: true, value: undefined }),
        (err: unknown) => {
          post({ t: 'result', id: m.id, ok: false, error: errorMessage(err) })
          void vscode.window.showErrorMessage(errorMessage(err))
        }
      )
    })
    webview.html = scriptPage(webview, this.files, 'document', 'Spec')
    return (text) => {
      shown = text
      post({ t: 'document', title, text })
    }
  }

  private async read(chat: string, slug: string, doc: SpecDoc): Promise<string> {
    const file = (await this.link.call('panel.read', [chat, `${specFolder(slug)}/${SPEC_DOCS[doc].file}`])) as WorkspaceFile
    if (file.kind !== 'text') throw new Error('This file can’t be shown as text')
    return file.text ?? ''
  }
}
