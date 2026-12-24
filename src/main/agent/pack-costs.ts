import { tmpdir } from 'node:os'
import { TOOL_PACKS, packOf } from '@shared/tool-packs'
import type { OpenSpecRun, SpecWorkflow, ToolPackCost } from '@shared/types'
import type { ToolScope } from './tools'

export interface Declared {
  name: string
  description: string
  parameters: unknown
}

export const countTokens = (text: string): number => Math.ceil(text.length / 4)

export const toolJson = (t: Declared): string => JSON.stringify({ name: t.name, description: t.description, parameters: t.parameters })

const EVERYTHING: Partial<ToolScope> = {
  everyPack: true,
  depth: 0,
  fileAccess: 'write',
  shell: true,
  autoApprove: () => 'all',
  webEnabled: true,
  skillsEnabled: true,
  knowledgeEnabled: true,
  customTools: true,
  subagents: true,
  codeIntel: true,
  images: true,
  disabledTools: [],
  mcpServers: [],
  onlyTools: null,
  toolNames: null
}

export function packCosts(fresh: ToolScope, declared: (scope: ToolScope) => Declared[]): ToolPackCost[] {
  const full: ToolScope = { ...fresh, ...EVERYTHING, sessionId: fresh.sessionId ?? 'pack-costs', workspace: fresh.workspace ?? tmpdir(), packs: new Set() }
  const grilling: SpecWorkflow = { kind: 'spec-ship', stage: 'grill', slug: null }
  const proposing: OpenSpecRun = { step: 'propose', change: null, waitAfterPropose: false, startedAt: 0 }
  const variants: ToolScope[] = [full, { ...full, permissions: () => 'plan' }, { ...full, workflow: () => grilling }, { ...full, openspec: () => proposing }]
  const tools = new Map<string, Declared>()
  for (const scope of variants) for (const t of declared(scope)) if (!tools.has(t.name)) tools.set(t.name, t)
  return TOOL_PACKS.map((p) => {
    const own = [...tools.values()].filter((t) => packOf(t.name) === p.id)
    return {
      id: p.id,
      tokens: own.length ? countTokens(`[${own.map(toolJson).join(',')}]`) : 0,
      tools: own.map((t) => ({ name: t.name, description: t.description, tokens: countTokens(toolJson(t)) }))
    }
  })
}
