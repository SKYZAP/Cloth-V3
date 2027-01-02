import * as vscode from 'vscode'
import { warned } from '@shared/failures'
import type { ChatEvent, ChatSession } from '@shared/types'
import { sameFolder } from '../shared/refs'
import type { ClothLink } from './link'
import type { Panel } from './panel'

export function watchReports(link: ClothLink, panel: Panel): vscode.Disposable {
  const tell = async (e: Extract<ChatEvent, { type: 'report' }>) => {
    const chat = ((await link.call('chat.list', [])) as ChatSession[]).find((c) => c.id === e.sessionId)
    const mine = vscode.workspace.workspaceFolders?.some((f) => sameFolder(f.uri.fsPath, chat?.workspace) || sameFolder(f.uri.fsPath, chat?.worktree?.origin))
    if (mine && (await vscode.window.showInformationMessage(`${e.title}. ${e.body}`, 'Open chat'))) await panel.openChat(e.sessionId)
  }
  return link.onEvent(({ channel, payload }) => {
    const e = payload as ChatEvent
    if (channel === 'chat' && e.type === 'report' && !panel.visible) void tell(e).catch(warned('telling you about a build'))
  })
}
