import * as vscode from 'vscode'
import { randomBytes } from 'node:crypto'
import { errorMessage } from '@shared/failures'
import { isCopyCode } from '@shared/settings-copy'
import type { ChatSession, Project } from '@shared/types'
import { checkCall, forPanel, panelEvent } from '../shared/calls'
import type { Act, Ask, FromPanel, ToPanel } from '../shared/messages'
import { sameFolder } from '../shared/refs'
import { openFile, type Changes } from './changes'
import { attachRef, currentFolder, editorState, pickFiles } from './editor'
import type { ClothLink } from './link'
import type { CopyFromApp } from './settings-copy'
import type { Models } from './models'
import type { SwatchTabs } from './swatches'

export const VIEW = 'cloth.chat'

export class Panel implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | null = null
  private ready = false
  private held: ToPanel[] = []
  private subs: vscode.Disposable[] = []
  private waiting = 0

  constructor(
    private files: vscode.Uri,
    private link: ClothLink,
    private changes: Changes,
    private swatches: SwatchTabs,
    private models: Models,
    private copy: CopyFromApp
  ) {
    this.subs.push(
      link.onLink((l) => this.post({ t: 'link', link: l })),
      link.onEvent(({ channel, payload }) => panelEvent(channel, payload) && this.post({ t: 'event', channel, payload })),
      vscode.window.onDidChangeActiveTextEditor(() => this.postEditor()),
      vscode.window.onDidChangeTextEditorSelection(() => this.postEditor()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.postEditor())
    )
  }

  dispose(): void {
    this.subs.forEach((s) => s.dispose())
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view
    this.ready = false
    view.webview.options = { enableScripts: true, localResourceRoots: [this.files] }
    view.webview.onDidReceiveMessage((m: FromPanel) => void this.receive(m))
    view.onDidDispose(() => {
      this.view = null
      this.ready = false
    })
    view.onDidChangeVisibility(() => view.visible && this.link.retry())
    view.webview.html = this.html(view.webview)
    this.showWaiting(this.waiting)
  }

  showWaiting(count: number): void {
    this.waiting = count
    if (this.view) this.view.badge = { value: count, tooltip: count ? `${count} waiting for you in Cloth` : '' }
  }

  async ask(ask: Ask): Promise<void> {
    await this.show()
    this.send({ t: 'ask', ask })
  }

  async newChat(): Promise<void> {
    await this.show()
    this.send({ t: 'new' })
  }

  async show(): Promise<void> {
    await vscode.commands.executeCommand(`${VIEW}.focus`)
  }

  private send(m: ToPanel): void {
    if (this.ready) this.post(m)
    else this.held.push(m)
  }

  private post(m: ToPanel): void {
    if (this.ready) void this.view?.webview.postMessage(m)
  }

  private postEditor(): void {
    this.post({ t: 'editor', editor: editorState() })
  }

  private async receive(m: FromPanel): Promise<void> {
    if (m.t === 'ready') {
      this.ready = true
      this.postEditor()
      this.post({ t: 'link', link: this.link.link })
      this.held.splice(0).forEach((h) => this.post(h))
      return
    }
    try {
      const value = m.t === 'call' ? await this.call(m.path, m.args) : await this.act(m.act)
      this.post({ t: 'result', id: m.id, ok: true, value })
    } catch (err) {
      this.post({ t: 'result', id: m.id, ok: false, error: errorMessage(err) })
    }
  }

  private async call(path: string, args: unknown[]): Promise<unknown> {
    checkCall(path, args)
    if (path === 'chat.create') return this.createChat((args[0] ?? {}) as Partial<ChatSession>)
    return forPanel(path, await this.link.call(path, args))
  }

  private async createChat(config: Partial<ChatSession>): Promise<unknown> {
    const folder = currentFolder()
    if (!folder) return this.link.call('chat.create', [{ ...config, workspace: null }])
    if (folder.uri.scheme !== 'file') throw new Error('This folder is on another computer, so Cloth can’t open it')
    const workspace = folder.uri.fsPath
    const project = ((await this.link.call('projects.list', [])) as Project[]).find((p) => !p.builtin && sameFolder(p.folder, workspace))
    return this.link.call('chat.create', [{ ...config, workspace, ...(project ? { projectId: project.id } : {}) }])
  }

  private async act(act: Act): Promise<unknown> {
    if (act.do === 'openDiff') return this.changes.open(act)
    if (act.do === 'openFile') return openFile(act.root, act.path, act.line)
    if (act.do === 'openSwatch') return this.swatches.open(act.id, act.title)
    if (act.do === 'pickFiles') return pickFiles()
    if (act.do === 'attach') return attachRef(act.ref)
    if (act.do === 'copy') return vscode.env.clipboard.writeText(act.text)
    if (act.do === 'pair') return isCopyCode(act.code) ? this.copy.fromCode(act.code) : this.link.pair(act.code)
    if (act.do === 'useOwn') return this.link.useOwn()
    if (act.do === 'disconnect') return this.link.forget()
    if (act.do === 'retry') return this.link.retry()
    if (act.do === 'addModels') return this.models.add()
    if (act.do === 'copyFromApp') return this.copy.fromPanel()
    if (act.do === 'signIn') return this.models.signInAgain(act.id)
    if (act.do === 'pickDefaultModel') return this.models.pickDefault()
    if (act.do === 'checkModels') return this.models.check(act.id)
    if (act.do === 'changeKey') return this.models.changeKey(act.id)
    if (act.do === 'removeModels') return this.models.remove(act.id)
    return (await vscode.window.showWarningMessage(act.message, { modal: true, detail: act.detail }, act.action)) === act.action
  }

  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(18).toString('base64')
    const src = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.files, name)).toString()
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${src('webview.css')}">
<title>Cloth</title>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" src="${src('webview.js')}"></script>
</body>
</html>`
  }
}
