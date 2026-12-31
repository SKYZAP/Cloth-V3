import * as vscode from 'vscode'
import type { InputOptions, PickItem, Prompts } from './models'

function stopWith(signal: AbortSignal | undefined): vscode.CancellationToken | undefined {
  if (!signal) return undefined
  const source = new vscode.CancellationTokenSource()
  if (signal.aborted) source.cancel()
  else signal.addEventListener('abort', () => source.cancel(), { once: true })
  return source.token
}

export const prompts: Prompts = {
  async pick<T>(title: string, items: PickItem<T>[]) {
    return (await vscode.window.showQuickPick(items, { title, matchOnDescription: true, ignoreFocusOut: true }))?.value
  },
  async input({ title, prompt, value, placeholder, secret, signal }: InputOptions) {
    const text = await vscode.window.showInputBox(
      { title, prompt, value, placeHolder: placeholder, password: secret, ignoreFocusOut: true },
      stopWith(signal)
    )
    return text?.trim()
  },
  async choose(message, detail, actions) {
    return vscode.window.showWarningMessage(message, { modal: true, detail }, ...actions)
  },
  done(message) {
    vscode.window.setStatusBarMessage(`$(check) ${message}`, 6_000)
  },
  warn(message) {
    void vscode.window.showWarningMessage(message)
  },
  async busy(title, run, onCancel) {
    return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: !!onCancel }, (progress, token) => {
      token.onCancellationRequested(() => onCancel?.())
      return run((message) => progress.report({ message }))
    })
  },
  async openUrl(url) {
    if (!/^https?:\/\//.test(url)) throw new Error(`Cloth can’t open ${url}`)
    await vscode.env.openExternal(vscode.Uri.parse(url.replaceAll('+', '%20'), true))
  },
  async copy(text) {
    await vscode.env.clipboard.writeText(text)
  }
}
