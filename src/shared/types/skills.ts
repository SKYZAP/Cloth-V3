export interface SkillSource {
  registry: 'skills.sh'
  /** owner/repo/skill */
  id: string
  hash: string | null
  installedAt: number
  url: string
  /** How the link was made: installed through Cloth, matched from the `skills` CLI lock file, or linked by the user. Absent means 'install'. */
  linkedBy?: 'install' | 'lock' | 'user'
}

export type SkillAuditStatus = 'pass' | 'warn' | 'fail' | 'pending' | 'unknown'

/** Security audits skills.sh shows for a registry skill. */
export interface SkillAudits {
  fetchedAt: number
  /** 'page' = parsed from the skill's skills.sh page; 'api' = from the audit API fallback. */
  source: 'page' | 'api'
  audits: { provider: string; status: SkillAuditStatus; reportUrl: string; analyzedAt?: string; alerts?: number }[]
}

/** A hub skill's link to skills.sh and whether a newer snapshot exists. */
export interface SkillRegistryStatus {
  linked: SkillSource | null
  updateAvailable: boolean
  latest: string | null
}

/** A skills.sh entry that may be where a local skill came from. */
export interface SkillLinkCandidate {
  id: string
  installs: number
  /** Every file in the snapshot equals the local file (ignoring CRLF and BOM). */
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
  /** Local hub name when already installed. */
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
  /** Set when the skill was installed from the skills.sh registry. */
  source: SkillSource | null
}

/** Hub skills that came from the same GitHub repository (owner/repo). */
export interface SkillGroup {
  repo: string
  url: string
  skills: string[]
}

/** Which skills chats use: the shared setup's skill switches (new chats and every chat not set up from an agent). */
export interface SharedSkills {
  enabled: boolean
  off: string[]
  always: string[]
}

/** How a skill has been used: from the usage log. */
export interface SkillUsage {
  total: number
  /** auto (the agent loaded it), slash, mcp, workflow. */
  byVia: Record<string, number>
  /** Loads per week, oldest first (last six weeks). */
  weeks: number[]
  /** Chats it was used in. */
  chats: number
  lastUsedAt: number | null
}

export interface SkillCheck {
  id: string
  level: 'ok' | 'note' | 'warn'
  title: string
  detail?: string
}

/** A line worth reading before trusting an imported skill. */
export interface SkillSafetyFinding {
  kind: 'network' | 'shell' | 'files' | 'injection'
  file: string
  line: number
  text: string
}

/** A request and whether the skill should load for it. */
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
  /** Skills whose descriptions compete with this one's. */
  overlaps: string[]
}

export interface SkillInput {
  name: string
  description: string
  body: string
  frontmatter?: Record<string, unknown>
}
