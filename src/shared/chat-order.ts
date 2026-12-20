import type { ChatSession } from './types'

export function ordered<T extends Pick<ChatSession, 'updatedAt' | 'sortOrder'>>(chats: T[]): T[] {
  const placed = (c: T) => c.sortOrder !== null && c.sortOrder !== undefined
  const free = chats.filter((c) => !placed(c)).sort((a, b) => b.updatedAt - a.updatedAt)
  const set = chats.filter(placed).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
  return [...free, ...set]
}

export function splitPinned<T extends Pick<ChatSession, 'pinnedAt'>>(chats: T[]): { pinned: T[]; rest: T[] } {
  const pinned = chats.filter((c) => !!c.pinnedAt).sort((a, b) => (a.pinnedAt ?? 0) - (b.pinnedAt ?? 0))
  return { pinned, rest: chats.filter((c) => !c.pinnedAt) }
}
