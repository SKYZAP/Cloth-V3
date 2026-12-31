import * as vscode from 'vscode'
import { warned } from '@shared/failures'
import { throttle } from '@shared/time'
import type { ChatEvent, PendingApproval, PendingQuestion } from '@shared/types'
import type { ClothLink } from './link'

const TURNS = new Set<ChatEvent['type']>(['approval', 'approval-done', 'question', 'question-done', 'end'])

export function watchWaiting(link: ClothLink, show: (count: number) => void): vscode.Disposable {
  const item = vscode.window.createStatusBarItem('cloth.status', vscode.StatusBarAlignment.Right, 90)
  item.name = 'Cloth'
  item.command = 'cloth.open'
  const paint = (count: number) => {
    const { state, own } = link.link
    item.text = count ? `$(comment-discussion) Cloth: ${count} waiting` : '$(comment-discussion) Cloth'
    item.tooltip = count ? 'Cloth is waiting for your answer' : state === 'online' ? 'Open Cloth' : state === 'none' || state === 'unpaired' ? 'Connect to Cloth' : own ? 'Cloth is starting' : 'Cloth isn’t running'
    item.backgroundColor = count ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined
    show(count)
  }
  const count = async () => {
    if (link.link.state !== 'online') return paint(0)
    const { approvals, questions } = (await link.call('chat.allAttention', [])) as { approvals: PendingApproval[]; questions: PendingQuestion[] }
    paint(new Set([...approvals, ...questions].map((w) => w.sessionId)).size)
  }
  const soon = throttle(() => void count().catch(warned('counting what waits for you')), 250)
  paint(0)
  item.show()
  return vscode.Disposable.from(
    item,
    link.onLink(() => soon(undefined)),
    link.onEvent(({ channel, payload }) => {
      if (channel === 'chat' && TURNS.has((payload as ChatEvent).type)) soon(undefined)
    }),
    new vscode.Disposable(() => soon.cancel())
  )
}
