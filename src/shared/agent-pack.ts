import type { Agent, AgentInput, Automation, SkillSafetyFinding } from './types'
import { DEFAULT_AGENT_SETUP } from './types'

export const AGENT_PACK_KIND = 'cloth-agent-pack'
export const AGENT_PACK_FORMAT = 1
export const AGENT_PACK_EXT = 'cloth-pack'

export const PACK_LIMITS = { bytes: 20_000_000, skills: 40, files: 200, fileBytes: 1_000_000, automations: 20 }

export interface PackSkill {
  name: string
  files: { path: string; content: string }[]
}

export interface PackAutomation {
  name: string
  cron: string | null
  automation: Automation
}

export interface AgentPack {
  kind: typeof AGENT_PACK_KIND
  format: number
  cloth: string
  agent: AgentInput & { name: string }
  skills: PackSkill[]
  automations: PackAutomation[]
}

export interface AgentPackChoices {
  skills: { name: string; description: string; always: boolean }[]
  automations: { id: string; name: string }[]
}

export interface AgentPackPreview {
  token: string
  file: string
  agent: { name: string; savedAs: string; purpose: string; instructions: string; can: string[] }
  skills: { name: string; description: string; files: string[]; state: 'new' | 'same' | 'renamed'; savedAs: string; findings: SkillSafetyFinding[] }[]
  automations: { name: string; prompt: string; cron: string | null; watches: string | null }[]
  notes: string[]
}

export interface AgentPackAdded {
  agentId: string
  agentName: string
  skills: string[]
  automations: string[]
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const names = (v: unknown, max = 200) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, 120)))].slice(0, max) : [])

export function safePackPath(path: unknown): string | null {
  if (typeof path !== 'string' || !path || path.length > 240) return null
  if (/[\\:\0]/.test(path) || path.startsWith('/')) return null
  const parts = path.split('/')
  if (parts.some((p) => !p || p === '.' || p === '..' || p.startsWith('.cloth'))) return null
  return path
}

export function packAgent(a: Agent): AgentPack['agent'] {
  return {
    name: a.name,
    purpose: a.purpose,
    instructions: a.instructions,
    thinking: a.thinking,
    look: a.look,
    memory: a.memory,
    skillsEnabled: a.skillsEnabled,
    skillsOff: a.skillsOff,
    skillsAlways: a.skillsAlways,
    webEnabled: a.webEnabled,
    customTools: a.customTools,
    subagents: a.subagents,
    codeIntel: a.codeIntel,
    imagesEnabled: a.imagesEnabled,
    knowledgeEnabled: a.knowledgeEnabled,
    disabledTools: a.disabledTools,
    fileAccess: a.fileAccess,
    shell: a.shell
  }
}

function readAgent(raw: unknown): AgentPack['agent'] {
  if (!isObject(raw) || !text(raw.name, 80).trim()) throw new Error('This file has no agent in it')
  const flag = (k: 'skillsEnabled' | 'webEnabled' | 'customTools' | 'subagents' | 'codeIntel' | 'imagesEnabled' | 'knowledgeEnabled') => (typeof raw[k] === 'boolean' ? raw[k] : DEFAULT_AGENT_SETUP[k])
  const write = raw.fileAccess === 'write'
  return {
    name: text(raw.name, 80).trim(),
    purpose: text(raw.purpose, 2000).trim(),
    instructions: text(raw.instructions, 60_000).trim(),
    thinking: (text(raw.thinking, 20) || null) as AgentInput['thinking'],
    look: (isObject(raw.look) ? raw.look : null) as AgentInput['look'],
    memory: raw.memory === true,
    skillsEnabled: flag('skillsEnabled'),
    skillsOff: names(raw.skillsOff),
    skillsAlways: names(raw.skillsAlways),
    webEnabled: flag('webEnabled'),
    customTools: flag('customTools'),
    subagents: flag('subagents'),
    codeIntel: flag('codeIntel'),
    imagesEnabled: flag('imagesEnabled'),
    knowledgeEnabled: flag('knowledgeEnabled'),
    disabledTools: names(raw.disabledTools, 500),
    fileAccess: write ? 'write' : 'read',
    shell: write && raw.shell === true,
    collectionIds: [],
    mcpServers: [],
    autoApprove: 'none',
    model: null
  }
}

function readSkill(raw: unknown): PackSkill {
  if (!isObject(raw)) throw new Error('One of the skills in this file could not be read')
  const name = text(raw.name, 64)
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) throw new Error('One of the skills in this file has a name Cloth can’t use')
  const files = Array.isArray(raw.files) ? raw.files : []
  if (files.length > PACK_LIMITS.files) throw new Error(`The skill ${name} has too many files`)
  const out = files.map((f) => {
    const path = isObject(f) ? safePackPath(f.path) : null
    if (!path || !isObject(f) || typeof f.content !== 'string') throw new Error(`The skill ${name} has a file Cloth won’t write`)
    if (f.content.length > PACK_LIMITS.fileBytes) throw new Error(`The skill ${name} has a file that is too large`)
    return { path, content: f.content }
  })
  if (new Set(out.map((f) => f.path.toLowerCase())).size !== out.length) throw new Error(`The skill ${name} lists the same file twice`)
  if (!out.some((f) => f.path === 'SKILL.md')) throw new Error(`The skill ${name} has no SKILL.md`)
  return { name, files: out }
}

function readAutomation(raw: unknown): PackAutomation {
  const a = isObject(raw) && isObject(raw.automation) ? raw.automation : null
  if (!isObject(raw) || !a || !text(a.prompt, 20_000).trim()) throw new Error('One of the automations in this file could not be read')
  const w = isObject(a.watch) && a.watch.kind === 'url' && /^https?:\/\/\S+$/i.test(text(a.watch.url, 2000)) ? a.watch : null
  return {
    name: text(raw.name, 120).trim() || 'Automation',
    cron: text(raw.cron, 120).trim() || null,
    automation: {
      prompt: text(a.prompt, 20_000),
      agentId: null,
      tools: names(a.tools),
      servers: [],
      collectionIds: [],
      skills: names(a.skills),
      ...(a.deliver === 'notify' || a.deliver === 'chat' ? { deliver: a.deliver } : {}),
      watch: w ? { kind: 'url', url: text(w.url, 2000), everyMinutes: Number(w.everyMinutes) || 60 } : null,
      commands: null
    }
  }
}

export function readAgentPack(raw: string): AgentPack {
  if (raw.length > PACK_LIMITS.bytes) throw new Error('This file is too large to be an agent')
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error('This isn’t an agent file from Cloth')
  }
  if (!isObject(data) || data.kind !== AGENT_PACK_KIND) throw new Error('This isn’t an agent file from Cloth')
  if (typeof data.format !== 'number' || data.format > AGENT_PACK_FORMAT) throw new Error('This file was made by a newer Cloth. Update Cloth to open it.')
  const skills = Array.isArray(data.skills) ? data.skills : []
  const automations = Array.isArray(data.automations) ? data.automations : []
  if (skills.length > PACK_LIMITS.skills || automations.length > PACK_LIMITS.automations) throw new Error('This file holds more than Cloth can add at once')
  const read = skills.map(readSkill)
  if (new Set(read.map((s) => s.name)).size !== read.length) throw new Error('This file lists the same skill twice')
  return { kind: AGENT_PACK_KIND, format: data.format, cloth: text(data.cloth, 40), agent: readAgent(data.agent), skills: read, automations: automations.map(readAutomation) }
}
