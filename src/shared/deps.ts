import type { LanguageId } from './onboarding'
export type DependencyId = 'obscura' | 'searxng' | 'openspec' | 'git' | 'gh' | 'docker' | 'node' | 'python' | 'bash' | 'pwsh'

export type DependencyStatus = 'ok' | 'warn' | 'missing'

export interface Dependency {
  id: DependencyId
  name: string
  source: 'bundled' | 'system'
  status: DependencyStatus
  version: string | null
  usedFor: string
  detail?: string
  optional?: boolean
  url?: string
}

export interface DependencyReport {
  items: Dependency[]
  checkedAt: number
}

export function requiredBy(d: Dependency, langs: Set<LanguageId>): boolean {
  if (d.id === 'python') return langs.has('python')
  if (d.id === 'node') return langs.has('typescript') || langs.has('javascript')
  if (d.id === 'git') return true
  if (d.id === 'gh') return true
  return !d.optional
}
