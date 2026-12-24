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

type Listed = Pick<ChatSession, 'id' | 'title' | 'preview' | 'projectId' | 'origin' | 'archivedAt' | 'pinnedAt' | 'updatedAt' | 'sortOrder'>

export interface ChatGroups<T> {
  pinned: T[]
  byProject: Map<string, T[]>
  loose: T[]
  jobsOf: Map<string, T[]>
  total: number
}

export function projectOf(chat: Pick<ChatSession, 'projectId'>, projectIds: ReadonlySet<string>): string | null {
  return chat.projectId && projectIds.has(chat.projectId) ? chat.projectId : null
}

export const LOOSE_GROUP = 'chats'

export function shownGroup(picked: string | null, open: Pick<ChatSession, 'projectId'> | undefined, projectIds: ReadonlySet<string>): string {
  if (picked === LOOSE_GROUP || (picked && projectIds.has(picked))) return picked
  return (open && projectOf(open, projectIds)) ?? LOOSE_GROUP
}

export function groupChats<T extends Listed>(chats: readonly T[], projectIds: ReadonlySet<string>, query = '', skip: string | null = null): ChatGroups<T> {
  const q = query.trim().toLowerCase()
  const listed = chats.filter((c) => !c.archivedAt && c.id !== skip && (!q || c.title.toLowerCase().includes(q) || !!c.preview?.toLowerCase().includes(q)))
  const ids = new Set(listed.map((c) => c.id))
  const jobsOf = new Map<string, T[]>()
  const top: T[] = []
  for (const c of listed) {
    const parent = c.origin?.kind === 'job' && ids.has(c.origin.parentId) ? c.origin.parentId : null
    if (!parent) top.push(c)
    else {
      const jobs = jobsOf.get(parent)
      if (jobs) jobs.push(c)
      else jobsOf.set(parent, [c])
    }
  }
  const { pinned, rest } = splitPinned(top)
  const byProject = new Map<string, T[]>()
  const loose: T[] = []
  for (const c of ordered(rest)) {
    const project = projectOf(c, projectIds)
    if (!project) loose.push(c)
    else {
      const group = byProject.get(project)
      if (group) group.push(c)
      else byProject.set(project, [c])
    }
  }
  return { pinned, byProject, loose, jobsOf, total: listed.length }
}

export function shortList<T>(chats: readonly T[], limit: number, keep: (chat: T) => boolean): { shown: T[]; more: number } {
  const shown = chats.filter((c, i) => i < limit || keep(c))
  const more = chats.length - shown.length
  return more <= 1 ? { shown: [...chats], more: 0 } : { shown, more }
}

export function countWaiting<T extends { id: string }>(chats: readonly T[], jobsOf: ReadonlyMap<string, T[]>, waiting: ReadonlySet<string>): number {
  let n = 0
  for (const c of chats) {
    if (waiting.has(c.id)) n++
    for (const j of jobsOf.get(c.id) ?? []) if (waiting.has(j.id)) n++
  }
  return n
}
