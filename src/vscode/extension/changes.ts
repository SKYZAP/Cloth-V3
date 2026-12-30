import * as vscode from 'vscode'
import { isAbsolute, resolve } from 'node:path'
import type { Act } from '../shared/messages'
import { splitPatches, withPatch, withoutPatches } from '../shared/patch'

const SCHEME = 'cloth-change'
const KEPT = 60

export class Changes implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private texts = new Map<string, string>()
  private count = 0
  private registration = vscode.workspace.registerTextDocumentContentProvider(SCHEME, this)

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.texts.get(uri.query) ?? 'Open this change again from the Cloth panel to see it.'
  }

  dispose(): void {
    this.registration.dispose()
  }

  async open({ root, path, diffs, stage }: Extract<Act, { do: 'openDiff' }>): Promise<void> {
    const patches = diffs.flatMap(splitPatches).filter((p) => p.path === path)
    const uri = fileUri(root, path)
    const now = await readText(uri)
    const name = path.split(/[\\/]/).at(-1) ?? path
    const options: vscode.TextDocumentShowOptions = { preview: true }
    if (stage === 'proposed') {
      const after = patches.reduce<string | null>((text, p) => (text === null ? null : withPatch(text, p)), now ?? '')
      if (after !== null) return void (await vscode.commands.executeCommand('vscode.diff', now === null ? this.keep(path, '') : uri, this.keep(path, after), `${name} (Cloth wants to change this)`, options))
    } else if (now !== null) {
      const before = withoutPatches(now, patches)
      if (before !== null) return void (await vscode.commands.executeCommand('vscode.diff', this.keep(path, before), uri, `${name} (changed by Cloth)`, options))
    }
    await vscode.window.showTextDocument(this.keep(`${path}.diff`, diffs.join('\n')), options)
  }

  private keep(path: string, text: string): vscode.Uri {
    const id = String(++this.count)
    this.texts.set(id, text)
    if (this.texts.size > KEPT) this.texts.delete(String(this.count - KEPT))
    return vscode.Uri.from({ scheme: SCHEME, path: `/${path.replace(/\\/g, '/').replace(/^\/+/, '')}`, query: id })
  }
}

export function fileUri(root: string | null, path: string): vscode.Uri {
  if (isAbsolute(path)) return vscode.Uri.file(path)
  if (!root) throw new Error('This chat has no folder, so the file can’t be found')
  return vscode.Uri.file(resolve(root, path))
}

async function readText(uri: vscode.Uri): Promise<string | null> {
  const there = await vscode.workspace.fs.stat(uri).then(
    () => true,
    () => false
  )
  return there ? (await vscode.workspace.openTextDocument(uri)).getText() : null
}

export async function openFile(root: string | null, path: string, line?: number): Promise<void> {
  const at = line ? new vscode.Range(line - 1, 0, line - 1, 0) : undefined
  await vscode.window.showTextDocument(fileUri(root, path), { preview: true, ...(at ? { selection: at } : {}) })
}
