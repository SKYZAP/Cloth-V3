import type { ChatSession, Permissions, UiMessage } from '@shared/types'

export type Access = 'auto' | 'manual'

export const ACCESS_LEVELS: { id: Access; name: string; sub: string; note: { lead: string; rest: string } }[] = [
  {
    id: 'auto',
    name: 'Auto',
    sub: 'Never asks first.',
    note: { lead: 'MCP servers set to ask still ask.', rest: 'File changes can be undone.' }
  },
  {
    id: 'manual',
    name: 'Manual',
    sub: 'Asks before risky actions.',
    note: {
      lead: 'Asks before:',
      rest: 'deleting or writing outside the folder, git push, installing packages, downloading from the network, admin rights. In a Linux container it doesn’t ask; you review the changes instead.'
    }
  }
]

export const accessLevel = (id: Access) => ACCESS_LEVELS.find((m) => m.id === id) ?? ACCESS_LEVELS[1]

export type ChatMode = 'chat' | 'plan' | 'spec' | 'openspec'

export const CHAT_MODES: { id: ChatMode; name: string; sub: string }[] = [
  { id: 'chat', name: 'Chat', sub: 'Works straight away' },
  { id: 'plan', name: 'Plan', sub: 'Plans first; changes after you approve' },
  { id: 'spec', name: 'Spec → Ship', sub: 'Questions, spec, tickets, build, review' },
  { id: 'openspec', name: 'OpenSpec', sub: 'Proposal to a committed local branch on its own, with the openspec CLI' }
]

export const chatModeInfo = (id: ChatMode) => CHAT_MODES.find((m) => m.id === id) ?? CHAT_MODES[0]

export function chatMode(session: Pick<ChatSession, 'permissions' | 'workflow' | 'openspec'>): ChatMode {
  if (session.openspec && session.openspec.step !== 'done') return 'openspec'
  if (session.workflow && session.workflow.stage !== 'done') return 'spec'
  return session.permissions === 'plan' ? 'plan' : 'chat'
}

export function accessOf(session: Pick<ChatSession, 'permissions' | 'access'>): Access {
  if (session.permissions === 'auto' || session.permissions === 'manual') return session.permissions
  return session.access ?? 'manual'
}

export function nextModePatch(session: Pick<ChatSession, 'permissions' | 'access' | 'workflow' | 'openspec'>): { permissions: Permissions } | null {
  const mode = chatMode(session)
  if (mode === 'spec' || mode === 'openspec') return null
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
