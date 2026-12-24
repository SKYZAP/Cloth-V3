export { chatMessagesCache, chatUsageCache } from '@/lib/chatCache'

export const SPRING_PRESS = { type: 'spring', stiffness: 700, damping: 14 } as const
export const CITATION = /\[(\d{1,2})\](?!\()/g
export const ENTER = { type: 'spring', stiffness: 260, damping: 28 } as const

export const specWaiting = new Set<string>()
export function armSpecShip(sessionId: string): void {
  specWaiting.add(sessionId)
}

export const squadWaiting = new Map<string, { id: string; name: string }>()
