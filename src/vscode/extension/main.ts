import * as vscode from 'vscode'
import { errorMessage, warned } from '@shared/failures'
import { fixRequest, REVIEW_REQUEST } from '../shared/refs'
import { Changes } from './changes'
import { attachRef, currentEditor, refOf } from './editor'
import { Engine } from './engine'
import { ClothLink } from './link'
import { Models } from './models'
import { Panel, VIEW } from './panel'
import { prompts } from './prompts'
import { watchReports } from './reports'
import { CopyFromApp } from './settings-copy'
import { SpecTabs } from './specs'
import { SwatchTabs } from './swatches'
import { watchWaiting } from './waiting'

const says = <A extends unknown[]>(run: (...args: A) => Promise<unknown>) => (...args: A) =>
  run(...args).then(
    () => undefined,
    (err: unknown) => void vscode.window.showErrorMessage(errorMessage(err))
  )

class Fixes implements vscode.CodeActionProvider {
  provideCodeActions(doc: vscode.TextDocument, _range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
    if (!context.diagnostics.length) return []
    const action = new vscode.CodeAction('Fix with Cloth', vscode.CodeActionKind.QuickFix)
    action.diagnostics = [...context.diagnostics]
    action.command = { command: 'cloth.fix', title: 'Fix with Cloth', arguments: [doc.uri, context.diagnostics.map((d) => ({ line: d.range.start.line + 1, message: d.message, source: d.source }))] }
    return [action]
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const version = String((context.extension.packageJSON as { version?: string }).version ?? '')
  const engine = new Engine(context.asAbsolutePath('dist/engine.js'), vscode.Uri.joinPath(context.globalStorageUri, 'engine').fsPath, version)
  const link = new ClothLink(context.secrets, engine, version)
  const changes = new Changes()
  const swatches = new SwatchTabs(vscode.Uri.joinPath(context.extensionUri, 'icon.png'), link)
  const files = vscode.Uri.joinPath(context.extensionUri, 'dist')
  const specs = new SpecTabs(vscode.Uri.joinPath(context.extensionUri, 'icon.png'), files, link)
  const models = new Models(link, prompts)
  const copy = new CopyFromApp(link, prompts, version)
  const panel = new Panel(files, link, changes, swatches, specs, models, copy)

  const pair = async (code: string) => {
    if (link.link.state === 'online' && (await vscode.window.showInformationMessage('VS Code is already connected to Cloth.', { modal: true, detail: 'Connect again with the new code?' }, 'Connect again')) !== 'Connect again') return
    await link.pair(code)
    await panel.show()
  }
  const useOwn = async () => {
    const detail = 'VS Code then runs the agents itself, with its own chats, agents and models. Your Cloth app stays as it is.'
    if (link.link.state !== 'none' && !link.link.own && (await vscode.window.showInformationMessage('Use Cloth in VS Code without the app?', { modal: true, detail }, 'Use without the app')) !== 'Use without the app') return
    await link.useOwn()
    await panel.show()
  }
  const fromLink = async (uri: vscode.Uri) => {
    if (uri.path === '/import' && (await copy.fromLink(`cloth://import?${uri.query}`))) return panel.show()
    if (uri.path !== '/pair') return
    const ok = await vscode.window.showInformationMessage('Connect VS Code to Cloth on this computer?', { modal: true, detail: 'Cloth will read and change files in the folders you open here, the same as in its own app. Continue only if you just clicked Connect VS Code in Cloth.' }, 'Connect')
    if (ok === 'Connect') await pair(`cloth://pair?${uri.query}`)
  }
  const ask = async () => {
    const editor = currentEditor()
    const attachments = editor ? [await attachRef(refOf(editor.document, editor.selection))] : []
    await panel.ask({ text: '', attachments, fresh: false, send: false })
  }
  const fix = async (uri?: vscode.Uri, problems?: Parameters<typeof fixRequest>[1]) => {
    if (!uri || !problems?.length) return
    await panel.ask({ text: fixRequest(vscode.workspace.asRelativePath(uri, false), problems), attachments: [], fresh: true, send: true })
  }

  context.subscriptions.push(
    link,
    changes,
    swatches,
    specs,
    panel,
    vscode.window.registerWebviewViewProvider(VIEW, panel, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.window.registerUriHandler({ handleUri: says(fromLink) }),
    vscode.languages.registerCodeActionsProvider([{ scheme: 'file' }, { scheme: 'untitled' }], new Fixes(), { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    vscode.commands.registerCommand('cloth.open', says(() => panel.show())),
    vscode.commands.registerCommand('cloth.newChat', says(() => panel.newChat())),
    vscode.commands.registerCommand('cloth.build', says(() => panel.newChat(true))),
    vscode.commands.registerCommand('cloth.ask', says(ask)),
    vscode.commands.registerCommand('cloth.fix', says(fix)),
    vscode.commands.registerCommand('cloth.review', says(() => panel.ask({ text: REVIEW_REQUEST, attachments: [], agent: 'reviewer', fresh: true, send: true }))),
    vscode.commands.registerCommand('cloth.swatchInBrowser', says(() => swatches.openInBrowser())),
    vscode.commands.registerCommand('cloth.useOwn', says(useOwn)),
    vscode.commands.registerCommand('cloth.addModels', says(() => models.add())),
    vscode.commands.registerCommand('cloth.copySettings', says(async () => (await copy.fromPanel()) && panel.show())),
    vscode.commands.registerCommand('cloth.disconnect', says(() => link.forget())),
    watchReports(link, panel),
    watchWaiting(link, (n) => panel.showWaiting(n))
  )
  void link.start().catch(warned('connecting to Cloth'))
}

export function deactivate(): void {}
