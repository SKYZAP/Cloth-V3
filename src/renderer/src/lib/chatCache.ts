import { warn } from '@shared/failures'
import type { ContextUsage, UiMessage } from '@shared/types'
import { api } from './api'
import { lruSet } from './cache'

export const chatMessagesCache = new Map<string, UiMessage[]>()
export const chatUsageCache = new Map<string, ContextUsage | null>()
const chatPrefetchInflight = new Set<string>()

export function prefetchChat(sessionId: string): void {
  if (chatMessagesCache.has(sessionId) || chatPrefetchInflight.has(sessionId)) return
  chatPrefetchInflight.add(sessionId)
  void api.chat
    .messages(sessionId)
    .then((ms) => lruSet(chatMessagesCache, sessionId, ms, 30))
    .catch((err) => warn('prefetching a chat', err))
    .finally(() => chatPrefetchInflight.delete(sessionId))
}
