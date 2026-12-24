import type { ChatSession, Permissions, UiMessage } from '@shared/types'

export type Access = 'auto' | 'manual'

export const ACCESS_LEVELS: { id: Access; name: string; sub: string }[] = [
  { id: 'manual', name: 'Manual', sub: 'Asks before risky commands. File edits in your folder can be undone' },
  { id: 'auto', name: 'Auto', sub: 'Never asks. Best inside a container' }
]

export const accessLevel = (id: Access) => ACCESS_LEVELS.find((m) => m.id === id) ?? ACCESS_LEVELS[0]

export type ChatMode = 'chat' | 'plan' | 'spec' | 'openspec' | 'squads'

export const CHAT_MODES: { id: ChatMode; name: string; sub: string }[] = [
  { id: 'chat', name: 'Chat', sub: 'Answers and small fixes' },
  { id: 'plan', name: 'Plan', sub: 'Writes a plan, changes nothing' },
  { id: 'spec', name: 'Build', sub: 'Spec, build, then review' },
  { id: 'openspec', name: 'OpenSpec', sub: 'Short proposal and task list, then build it on a branch' },
  { id: 'squads', name: 'Squads', sub: 'A team of agents takes a feature from idea to review' }
]

export const MENU_MODES = CHAT_MODES.filter((m) => m.id === 'chat' || m.id === 'plan' || m.id === 'spec')

export const chatModeInfo = (id: ChatMode) => CHAT_MODES.find((m) => m.id === id) ?? CHAT_MODES[0]

export function chatMode(session: Pick<ChatSession, 'permissions' | 'workflow' | 'openspec'>): ChatMode {
  if (session.openspec && session.openspec.step !== 'done') return 'openspec'
  if (session.workflow && session.workflow.stage !== 'done') return session.workflow.squadId ? 'squads' : 'spec'
  return session.permissions === 'plan' ? 'plan' : 'chat'
}

export function accessOf(session: Pick<ChatSession, 'permissions' | 'access'>): Access {
  if (session.permissions === 'auto' || session.permissions === 'manual') return session.permissions
  return session.access ?? 'manual'
}

export function nextModePatch(session: Pick<ChatSession, 'permissions' | 'access' | 'workflow' | 'openspec'>): { permissions: Permissions } | null {
  const mode = chatMode(session)
  if (mode !== 'chat' && mode !== 'plan') return null
  return { permissions: mode === 'plan' ? accessOf(session) : 'plan' }
}

export function cyclesPermission(e: { key: string; shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }, focus: 'composer' | 'none' | 'other'): boolean {
  return e.key === 'Tab' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && focus !== 'other'
}

export function planStatus(messages: Pick<UiMessage, 'role' | 'planApproval'>[], index: number, running: boolean): 'open' | 'approved' | 'closed' {
  const next = messages[index + 1]
  if (next) return next.role === 'user' && next.planApproval ? 'approved' : 'closed'
  return running ? 'closed' : 'open'
}

export function knowledgeCount(session: Pick<ChatSession, 'knowledgeEnabled' | 'collectionIds'>, collectionIds: string[]): number {
  if (!session.knowledgeEnabled) return 0
  return session.collectionIds.length ? session.collectionIds.filter((id) => collectionIds.includes(id)).length : collectionIds.length
}
