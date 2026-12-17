import type { Permissions } from '@shared/types'
import { hasLegacyCaps, isPermissions, legacyPermissions, type LegacyCaps } from '@shared/permissions'
import type { AgentSetup, ChatSession, ModelRef } from '@shared/types'
import { type ToolScope } from './tools'

/** What a chat stores: fileAccess / shell / autoApprove are worked out from `permissions`, never stored. */
export type SessionConfig = Omit<ChatSession, 'id' | 'title' | 'createdAt' | 'updatedAt' | 'fileAccess' | 'shell' | 'autoApprove'>
/** Settings for a new or changed chat; the old switches (fileAccess, shell, autoApprove) still work and become a permission mode. */
export type SessionInput = Partial<SessionConfig> & LegacyCaps

/**
 * The permission mode from the most specific layer that says anything about it: its `permissions`,
 * else its old switches (filled in from the layers under it), else `fallback`.
 */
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

/** A config without the old switches (they are derived, never stored). */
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

/** The capability switches a chat copies from an agent when it is set up from one (its folder access becomes a permission mode). */
export const SETUP_KEYS: (keyof AgentSetup)[] = ['skillsEnabled', 'skillsOff', 'skillsAlways', 'webEnabled', 'customTools', 'subagents', 'codeIntel', 'imagesEnabled', 'knowledgeEnabled', 'collectionIds', 'mcpServers', 'disabledTools']

/**
 * What the Setup panel sets for every chat at once: its tools, skills, servers, knowledge and context
 * limit. Chats set up from an agent keep the agent's own; the rest share one saved setup.
 */
export const SHARED_KEYS = ['skillsEnabled', 'skillsOff', 'skillsAlways', 'webEnabled', 'customTools', 'subagents', 'codeIntel', 'imagesEnabled', 'knowledgeEnabled', 'collectionIds', 'mcpServers', 'disabledTools', 'autoTiers', 'contextLimit'] as const satisfies readonly (keyof SessionConfig)[]
export type SharedSetup = Partial<Pick<SessionConfig, (typeof SHARED_KEYS)[number]>>
export const SHARED_KV = 'chat.sharedSetup'
/** The reasoning effort last picked for each model ("providerId::modelId"), so a chat on that model starts on it. */
export const EFFORT_KV = 'chat.effortByModel'
export const modelKey = (m: ModelRef) => `${m.providerId}::${m.modelId}`
export const pickShared = (o: Partial<SessionConfig>): SharedSetup => Object.fromEntries(SHARED_KEYS.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])) as SharedSetup

/** An agent's switches as a tool scope (its folder access capped at what the caller has). */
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
    // A saved agent is who's working: its memory, and it doesn't delegate to itself.
    ...('id' in agent && typeof agent.id === 'string' ? { agentId: agent.id } : {})
  }
}
