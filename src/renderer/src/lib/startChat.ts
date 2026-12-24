import type { ChatSession } from '@shared/types'
import { api } from './api'
import { leaveDraft } from './drafts'
import { attempt, useApp } from './store'

export async function startChat(opts: { agentId?: string; draft?: string; workspace?: string | null; setup?(chat: ChatSession): Promise<unknown> } = {}): Promise<void> {
  const made = await attempt(async () => {
    const chat = await api.chat.create(opts.workspace ? { workspace: opts.workspace } : {})
    if (opts.agentId) await api.chat.useAgent(chat.id, opts.agentId)
    if (opts.setup) await opts.setup(chat)
    return chat
  })
  if (!made) return
  if (opts.draft) leaveDraft(made.id, opts.draft)
  useApp.getState().openChatById(made.id)
}
