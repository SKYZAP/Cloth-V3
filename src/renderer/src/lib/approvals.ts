import type { ApprovalRisk, PendingApproval } from '@shared/types'

const NOUN = { write: 'write a file', edit: 'change a file', command: 'run a command', tool: 'use a tool', computer: 'use this computer' } as const

export function approvalTitle(a: PendingApproval): string {
  const n = a.risks?.length ?? 0
  if (a.kind === 'command' && n > 1) return `Cloth wants to run 1 command that does ${n} things`
  return `Cloth wants to ${NOUN[a.kind]}`
}

export function risksOf(a: PendingApproval): ApprovalRisk[] {
  return a.risks?.length ? a.risks : a.risk ? [{ id: 'other', title: a.risk, detail: '' }] : []
}
