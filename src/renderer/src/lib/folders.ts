import type { ChatSession, Project } from '@shared/types'

export interface RecentFolder {
  path: string
  usedAt: number | null
}

export function recentFolders(chats: Pick<ChatSession, 'workspace' | 'worktree' | 'updatedAt'>[], projects: Pick<Project, 'folder'>[], current: string | null, max = 4): RecentFolder[] {
  const used = new Map<string, number | null>()
  for (const c of chats) {
    const path = c.worktree?.origin ?? c.workspace
    if (path) used.set(path, Math.max(used.get(path) ?? 0, c.updatedAt))
  }
  for (const p of projects) if (p.folder && !used.has(p.folder)) used.set(p.folder, null)
  return [...used]
    .filter(([path]) => path !== current)
    .map(([path, usedAt]) => ({ path, usedAt }))
    .sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0))
    .slice(0, max)
}

export const folderName = (path: string | null | undefined): string | null => path?.split(/[\\/]/).filter(Boolean).pop() ?? null
