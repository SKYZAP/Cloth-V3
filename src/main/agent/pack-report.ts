import { existsSync } from 'node:fs'
import { permissionCaps } from '@shared/permissions'
import type { ToolPackReport } from '@shared/types'
import type { Services } from '../services'
import { countTokens, toolJson } from './pack-costs'
import { DEFAULT_CONFIG, SHARED_KV, type SharedSetup } from './session-config'
import type { ToolScope } from './tools'

const NEW_CHAT = 'new-chat'

export function newChatScope(s: Pick<Services, 'ctx' | 'settings' | 'chat'>): ToolScope {
  const settings = s.settings.get()
  const setup = { ...DEFAULT_CONFIG, subagents: settings.subagents.enabledByDefault, ...s.ctx.kv.get<SharedSetup>(SHARED_KV, {}) }
  const used = [settings.defaultWorkspace, ...s.chat.list().map((c) => (c.worktree || c.container ? null : c.workspace))]
  const workspace = used.find((w) => !!w && existsSync(w)) ?? null
  const caps = permissionCaps('manual')
  return {
    collectionIds: setup.collectionIds,
    knowledgeEnabled: setup.knowledgeEnabled,
    skillsEnabled: setup.skillsEnabled,
    skillsOff: setup.skillsOff,
    skillsAlways: setup.skillsAlways,
    webEnabled: setup.webEnabled,
    customTools: setup.customTools,
    subagents: setup.subagents,
    codeIntel: setup.codeIntel,
    images: setup.imagesEnabled,
    disabledTools: setup.disabledTools,
    autoTiers: setup.autoTiers,
    workspace,
    fileAccess: caps.fileAccess,
    shell: caps.shell,
    autoApprove: () => caps.autoApprove,
    permissions: () => 'manual',
    sessionId: NEW_CHAT,
    packs: new Set()
  }
}

export async function toolPackReport(s: Pick<Services, 'ctx' | 'settings' | 'chat' | 'runtime' | 'providers' | 'custom'>): Promise<ToolPackReport> {
  const scope = newChatScope(s)
  const instructions = countTokens(await s.runtime.systemPrompt(scope, ''))
  const tools = countTokens(s.runtime.toolDefinitions(scope))
  const ref = s.settings.get().defaultModel
  const info = ref ? s.providers.list().find((p) => p.id === ref.providerId)?.models.find((m) => m.id === ref.modelId) : undefined
  const custom = s.custom.list().filter((t) => t.enabled)
  return {
    packs: s.runtime.packCosts(scope),
    custom: custom.length ? countTokens(custom.map((t) => toolJson(s.custom.toAgentTool(t))).join(',')) : 0,
    start: { tools, instructions, folder: scope.workspace },
    model: info?.contextWindow ? { name: info.name || info.id, window: info.contextWindow } : null
  }
}
