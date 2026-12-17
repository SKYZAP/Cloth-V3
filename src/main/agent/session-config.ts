import type { Permissions } from '@shared/types'
import { hasLegacyCaps, isPermissions, legacyPermissions, type LegacyCaps } from '@shared/permissions'
import type { AgentSetup, ChatSession, ModelRef } from '@shared/types'
import { type ToolScope } from './tools'

export type SessionConfig = Omit<ChatSession, 'id' | 'title' | 'createdAt' | 'updatedAt' | 'fileAccess' | 'shell' | 'autoApprove'>
export type SessionInput = Partial<SessionConfig> & LegacyCaps

export function resolvePermissions(layers: SessionInput[], where: { workspace: string | null; container: unknown }, fallback: Permissions): Permissions {
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i]
    if (isPermissions(layer.permissions)) return layer.permissions
    if (hasLegacyCaps(layer)) {
      const below = layers.slice(i).reverse().reduce<LegacyCaps>((acc, l) => ({ ...acc, ...definedCaps(l) }), {})
      return legacyPermissions(below, where)
    }
  }
  return fallback
}

const definedCaps = (l: LegacyCaps): LegacyCaps => ({
  ...(l.fileAccess !== undefined ? { fileAccess: l.fileAccess } : {}),
  ...(l.shell !== undefined ? { shell: l.shell } : {}),
  ...(l.autoApprove !== undefined ? { autoApprove: l.autoApprove } : {})
})

export function withoutCaps<T extends LegacyCaps>(c: T): Omit<T, 'fileAccess' | 'shell' | 'autoApprove'> {
  const { fileAccess: _f, shell: _s, autoApprove: _a, ...rest } = c
  return rest
}

export interface SessionRow {
  id: string
  title: string
  config: string
  preview?: string | null
  created_at: number
  updated_at: number
}

export const DEFAULT_CONFIG: SessionConfig = {
  model: null,
  systemPrompt: '',
  collectionIds: [],
  knowledgeEnabled: true,
  skillsEnabled: true,
  webEnabled: false,
  customTools: true,
  workspace: null,
  permissions: 'manual',
  subagents: true,
  codeIntel: true,
  imagesEnabled: true,
  computerUse: false,
  thinking: 'low',
  projectId: null,
  container: null,
  mcpServers: null,
  disabledTools: [],
  skillsOff: [],
  skillsAlways: [],
  agentId: null,
  autoTiers: true,
  contextLimit: null
}

export const SETUP_KEYS: (keyof AgentSetup)[] = ['skillsEnabled', 'skillsOff', 'skillsAlways', 'webEnabled', 'customTools', 'subagents', 'codeIntel', 'imagesEnabled', 'knowledgeEnabled', 'collectionIds', 'mcpServers', 'disabledTools']

export const SHARED_KEYS = ['skillsEnabled', 'skillsOff', 'skillsAlways', 'webEnabled', 'customTools', 'subagents', 'codeIntel', 'imagesEnabled', 'knowledgeEnabled', 'collectionIds', 'mcpServers', 'disabledTools', 'autoTiers', 'contextLimit'] as const satisfies readonly (keyof SessionConfig)[]
export type SharedSetup = Partial<Pick<SessionConfig, (typeof SHARED_KEYS)[number]>>
export const SHARED_KV = 'chat.sharedSetup'
export const EFFORT_KV = 'chat.effortByModel'
export const modelKey = (m: ModelRef) => `${m.providerId}::${m.modelId}`
export const pickShared = (o: Partial<SessionConfig>): SharedSetup => Object.fromEntries(SHARED_KEYS.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])) as SharedSetup

export function agentScope(agent: AgentSetup, base: ToolScope): ToolScope {
  const write = agent.fileAccess === 'write' && base.fileAccess === 'write'
  return {
    ...base,
    skillsEnabled: agent.skillsEnabled,
    skillsOff: agent.skillsOff,
    skillsAlways: agent.skillsAlways,
    webEnabled: agent.webEnabled,
    customTools: agent.customTools,
    codeIntel: agent.codeIntel,
    images: agent.imagesEnabled,
    knowledgeEnabled: agent.knowledgeEnabled,
    collectionIds: agent.collectionIds,
    disabledTools: agent.disabledTools,
    fileAccess: write ? 'write' : 'read',
    shell: !!base.shell && agent.shell,
    ...('id' in agent && typeof agent.id === 'string' ? { agentId: agent.id } : {})
  }
}
