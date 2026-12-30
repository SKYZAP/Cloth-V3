import * as vscode from 'vscode'
import type { ChatAttachment } from '@shared/types'
import type { EditorRef, EditorState } from '../shared/messages'
import { refAttachment, refLabel } from '../shared/refs'

const IMAGES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
const MAX_PICKED = 20 * 1024 * 1024

const readable = (doc: vscode.TextDocument) => doc.uri.scheme === 'file' || doc.uri.scheme === 'untitled' || doc.uri.scheme === 'vscode-remote'

let last: vscode.TextEditor | undefined

export function currentEditor(): vscode.TextEditor | undefined {
  const active = vscode.window.activeTextEditor
  if (active && readable(active.document)) last = active
  else if (last && !vscode.window.visibleTextEditors.includes(last)) last = undefined
  return last
}

export function currentFolder(): vscode.WorkspaceFolder | undefined {
  const editor = currentEditor()
  return (editor && vscode.workspace.getWorkspaceFolder(editor.document.uri)) ?? vscode.workspace.workspaceFolders?.[0]
}

export function refOf(doc: vscode.TextDocument, range?: vscode.Range): EditorRef {
  const whole = !range || range.isEmpty
  const from = whole ? 1 : range.start.line + 1
  const endsAtStart = !whole && range.end.character === 0 && range.end.line > range.start.line
  const to = whole ? doc.lineCount : range.end.line + (endsAtStart ? 0 : 1)
  const path = vscode.workspace.asRelativePath(doc.uri, false)
  return { uri: doc.uri.toString(), path, label: refLabel(path, from, to, whole), from, to }
}

export function editorState(): EditorState {
  const folder = currentFolder()
  const editor = currentEditor()
  return {
    folder: folder ? { name: folder.name, path: folder.uri.fsPath } : null,
    outOfReach: !!folder && folder.uri.scheme !== 'file',
    open: editor ? refOf(editor.document, editor.selection) : null
  }
}

export async function attachRef(ref: EditorRef): Promise<ChatAttachment> {
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(ref.uri, true))
  const last = doc.lineAt(Math.min(ref.to, doc.lineCount) - 1)
  const { text, ...rest } = refAttachment(ref, doc.getText(new vscode.Range(ref.from - 1, 0, last.lineNumber, last.text.length)))
  return { ...rest, data: Buffer.from(text, 'utf8').toString('base64') }
}

export async function pickFiles(): Promise<ChatAttachment[]> {
  const picked = await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: 'Attach', title: 'Attach files', defaultUri: currentFolder()?.uri })
  return Promise.all(
    (picked ?? []).map(async (uri) => {
      const name = uri.path.split('/').at(-1) ?? 'file'
      if ((await vscode.workspace.fs.stat(uri)).size > MAX_PICKED) throw new Error(`${name} is larger than 20 MB`)
      const data = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('base64')
      return { name, mimeType: IMAGES[name.split('.').at(-1)?.toLowerCase() ?? ''] ?? 'application/octet-stream', data }
    })
  )
}
