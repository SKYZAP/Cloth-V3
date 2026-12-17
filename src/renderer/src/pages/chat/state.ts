import type { ContextUsage, UiMessage } from '@shared/types'

export const SPRING_PRESS = { type: 'spring', stiffness: 700, damping: 14 } as const
/** A citation in a reply: [n], not a Markdown link [n](…). The same pattern Markdown turns into chips. */
export const CITATION = /\[(\d{1,2})\](?!\()/g
export const ENTER = { type: 'spring', stiffness: 260, damping: 28 } as const

/** Bounded LRU caches so switching between chats renders immediately on frame 0 while revalidating in the background. */
export const chatMessagesCache = new Map<string, UiMessage[]>()
export const chatUsageCache = new Map<string, ContextUsage | null>()

/** Chats switched to Spec → Ship that wait for their first message (kept while you look at other chats). */
export const specWaiting = new Set<string>()
/** Opens a chat with Spec → Ship picked: its first message is the idea it starts from (first-run setup uses it). */
export function armSpecShip(sessionId: string): void {
  specWaiting.add(sessionId)
}
