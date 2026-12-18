import type { FileAccess, SubagentSettings } from './types'

export type AgentAccess = 'reader' | 'writer' | 'operator'

export const ACCESS_LEVELS: { value: AgentAccess; label: string; sub: string }[] = [
  { value: 'reader', label: 'Reader', sub: 'Reads and searches; never changes anything' },
  { value: 'writer', label: 'Writer', sub: 'Also edits files' },
  { value: 'operator', label: 'Operator', sub: 'Also edits files and runs commands' }
]

const RANK: Record<AgentAccess, number> = { reader: 0, writer: 1, operator: 2 }

export function accessOf(a: { fileAccess: FileAccess; shell: boolean }): AgentAccess {
  return a.fileAccess !== 'write' ? 'reader' : a.shell ? 'operator' : 'writer'
}

export function accessCaps(level: AgentAccess): { fileAccess: FileAccess; shell: boolean } {
  return { fileAccess: level === 'reader' ? 'read' : 'write', shell: level === 'operator' }
}

export function capAccess(level: AgentAccess, max: AgentAccess): AgentAccess {
  return RANK[level] <= RANK[max] ? level : max
}

export function accessLabel(level: AgentAccess): string {
  return ACCESS_LEVELS.find((l) => l.value === level)!.label
}

export function maxDelegatedAccess(cfg: Pick<SubagentSettings, 'allowWorkers' | 'maxAccess'>): AgentAccess {
  return cfg.maxAccess ?? (cfg.allowWorkers ? 'operator' : 'reader')
}
