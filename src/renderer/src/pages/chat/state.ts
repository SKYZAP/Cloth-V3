import type { ContextUsage, UiMessage } from '@shared/types'

export const SPRING_PRESS = { type: 'spring', stiffness: 700, damping: 14 } as const
export const CITATION = /\[(\d{1,2})\](?!\()/g
export const ENTER = { type: 'spring', stiffness: 260, damping: 28 } as const

export const chatMessagesCache = new Map<string, UiMessage[]>()
export const chatUsageCache = new Map<string, ContextUsage | null>()

export const specWaiting = new Set<string>()
export function armSpecShip(sessionId: string): void {
  specWaiting.add(sessionId)
}
