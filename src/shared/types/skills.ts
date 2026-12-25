export interface SkillSource {
  registry: 'skills.sh'
  id: string
  hash: string | null
  installedAt: number
  url: string
  linkedBy?: 'install' | 'lock' | 'user'
}

export type SkillAuditStatus = 'pass' | 'warn' | 'fail' | 'pending' | 'unknown'

export interface SkillAudits {
  fetchedAt: number
  source: 'page' | 'api'
  audits: { provider: string; status: SkillAuditStatus; reportUrl: string; analyzedAt?: string; alerts?: number }[]
}

export interface SkillRegistryStatus {
  linked: SkillSource | null
  updateAvailable: boolean
  latest: string | null
}

export interface SkillLinkCandidate {
  id: string
  installs: number
  identical: boolean
}

export interface SkillUpdateFile {
  path: string
  kind: 'added' | 'changed' | 'removed'
  diff: string
}

export interface RegistrySkill {
  id: string
  source: string
  skillId: string
  name: string
  installs: number
  url: string
  installedAs: string | null
}

export interface RegistryPreview {
  id: string
  name: string
  description: string
  body: string
  files: { path: string; bytes: number }[]
  hash: string | null
  url: string
  installedAs: string | null
}

export interface Skill {
  name: string
  description: string
  body: string
  frontmatter: Record<string, unknown>
  dir: string
  files: string[]
  updatedAt: number
  source: SkillSource | null
  builtIn?: boolean
}

export interface SkillGroup {
  repo: string
  url: string
  skills: string[]
}

export interface SharedSkills {
  enabled: boolean
  off: string[]
  always: string[]
}

export interface SkillUsage {
  total: number
  byVia: Record<string, number>
  weeks: number[]
  chats: number
  lastUsedAt: number | null
}

export interface SkillCheck {
  id: string
  level: 'ok' | 'note' | 'warn'
  title: string
  detail?: string
}

export interface SkillSafetyFinding {
  kind: 'network' | 'shell' | 'files' | 'injection'
  file: string
  line: number
  text: string
}

export interface SkillTrigger {
  prompt: string
  should: boolean
}

export interface SkillTriggerRun {
  model: string
  at: number
  ms: number
  results: (SkillTrigger & { picked: string | null; ok: boolean; error?: string })[]
}

export interface SkillInsight {
  usage: SkillUsage
  checks: SkillCheck[]
  safety: { findings: SkillSafetyFinding[]; reviewed: boolean; reviewedAt: number | null }
  triggers: SkillTrigger[]
  lastTrigger: SkillTriggerRun | null
  overlaps: string[]
}

export interface SkillInput {
  name: string
  description: string
  body: string
  frontmatter?: Record<string, unknown>
}
