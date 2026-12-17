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
