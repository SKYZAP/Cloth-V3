import { Type } from 'typebox'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { TOOL_PACKS, packOf, packOn, packsAskedFor, packsNamedIn, type ToolPackId } from '@shared/tool-packs'
import type { Settings } from '@shared/types'
import { inOpenSpec, inPlanMode, inWorkflow, type ToolDetails, type ToolScope } from './tools'

type Named = { name: string }
interface Turn {
  role: string
  content?: unknown
  toolName?: string
  sections?: Record<string, string | null>
  toolsAdded?: Named[]
  toolsRemoved?: Named[]
}

export interface PackAgent {
  memory: boolean
  mcpServers?: string[] | null
}

export interface PackSources {
  settings(): Pick<Settings, 'toolPacks'> | null
  agent(id: string): PackAgent | null
  servers(ids: string[]): { id: string; name: string }[]
  serverOf(tool: string): string | null
}

export const LOAD_TOOLS = 'load_tools'

const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => (c && typeof c === 'object' && 'text' in c && typeof c.text === 'string' ? c.text : '')).join('\n') : ''

export class ToolPacks {
  private bySession = new Map<string, Set<string>>()

  constructor(private from: PackSources) {}

  onDemand(scope: ToolScope): boolean {
    return !!scope.sessionId && !scope.onlyTools && !scope.toolNames
  }

  loaded(scope: ToolScope): Set<string> {
    if (scope.packs) return scope.packs
    const id = scope.sessionId ?? ''
    const set = this.bySession.get(id) ?? new Set<string>()
    if (id) this.bySession.set(id, set)
    scope.packs = set
    return set
  }

  forSubagent(scope: ToolScope): ToolScope {
    return { ...scope, packs: new Set([...this.loaded(scope), 'code']), ...(scope.mcpLoaded ? { mcpLoaded: new Set(scope.mcpLoaded) } : {}) }
  }

  private needed(scope: ToolScope, id: string): boolean {
    if (scope.packsKept?.has(id)) return true
    if (id === 'plans') return inPlanMode(scope) || inWorkflow(scope) || inOpenSpec(scope)
    if (id === 'knowledge') return scope.collectionIds.length > 0
    if (id === 'web') return !!scope.agentId && !!scope.webEnabled
    return false
  }

  on(scope: ToolScope, id: string): boolean {
    return !!scope.everyPack || packOn(this.from.settings(), id) || this.needed(scope, id)
  }

  allows(scope: ToolScope, tool: string): boolean {
    const id = packOf(tool)
    return !id || !!scope.onlyTools?.includes(tool) || !!scope.toolNames?.includes(tool) || this.on(scope, id)
  }

  open(scope: ToolScope, id: string): boolean {
    if (id === 'core') return true
    return this.on(scope, id) && (!this.onDemand(scope) || this.needed(scope, id) || this.loaded(scope).has(id))
  }

  shows(scope: ToolScope, tool: string): boolean {
    if (!this.onDemand(scope)) return true
    if (tool.startsWith('mcp__')) return this.serverOpen(scope, this.from.serverOf(tool))
    if (tool === 'mcp_resource' || tool === 'mcp_prompt') return !!scope.mcpLoaded?.size || this.open(scope, 'setup')
    const id = packOf(tool)
    return !id || this.open(scope, id)
  }

  private serverOpen(scope: ToolScope, id: string | null): boolean {
    if (!scope.mcpLoaded || !id || scope.mcpLoaded.has(id)) return true
    return !!scope.agentId && !!this.from.agent(scope.agentId)?.mcpServers?.includes(id)
  }

  keepNamed(scope: ToolScope, instructions: string): void {
    const named = packsNamedIn(instructions)
    if (named.size) scope.packsKept = new Set([...(scope.packsKept ?? []), ...named])
  }

  private follow(scope: ToolScope, turns: Turn[]): void {
    const loaded = this.loaded(scope)
    const servers = scope.mcpLoaded && scope.mcpServers?.length ? this.from.servers(scope.mcpServers) : []
    const add = (ids: Iterable<string>) => {
      for (const id of ids) loaded.add(id)
    }
    for (const turn of turns) {
      if (turn.role === 'user') {
        const text = textOf(turn.content)
        add(packsAskedFor(text))
        for (const s of servers) if (new RegExp(`(^|[^\\w])${s.name.replace(/[^\w]/g, '\\$&')}($|[^\\w])`, 'i').test(text)) scope.mcpLoaded!.add(s.id)
      } else if (turn.role === 'system') for (const text of Object.values(turn.sections ?? {})) add(packsNamedIn(text ?? ''))
      else if (turn.role === 'toolResult' && turn.toolName === 'skill_use') add(packsNamedIn(textOf(turn.content)))
      else if (turn.role === 'assistant' && Array.isArray(turn.content)) {
        for (const c of turn.content as { type?: string; name?: string }[]) {
          if (c.type !== 'toolCall' || !c.name) continue
          const pack = packOf(c.name)
          if (pack) loaded.add(pack)
          const server = c.name.startsWith('mcp__') ? this.from.serverOf(c.name) : null
          if (server) scope.mcpLoaded?.add(server)
        }
      }
    }
  }

  hear(scope: ToolScope, messages: { role: string }[]): void {
    if (this.onDemand(scope)) this.follow(scope, messages as Turn[])
  }

  declared<M extends { role: string }>(scope: ToolScope, messages: M[]): M[] {
    if (!this.onDemand(scope)) return messages
    this.follow(scope, messages as Turn[])
    const keep = (list: Named[] | undefined) => list?.filter((t) => this.shows(scope, t.name))
    return messages.map((m) => {
      const turn = m as M & Turn
      if (turn.role !== 'system' || (!turn.toolsAdded && !turn.toolsRemoved)) return m
      const added = keep(turn.toolsAdded)
      const removed = keep(turn.toolsRemoved)
      const next = { ...turn }
      delete next.toolsAdded
      delete next.toolsRemoved
      return Object.assign(next, added?.length ? { toolsAdded: added } : {}, removed?.length ? { toolsRemoved: removed } : {})
    })
  }

  loadTool(scope: ToolScope, tools: Named[], guide: (id: ToolPackId) => string): AgentTool<any, ToolDetails>[] {
    if (!this.onDemand(scope)) return []
    const packs = TOOL_PACKS.map((p) => ({ ...p, names: tools.filter((t) => packOf(t.name) === p.id).map((t) => t.name) })).filter((p) => !p.always && p.names.length && !this.needed(scope, p.id))
    if (!packs.length) return []
    const off = TOOL_PACKS.filter((p) => !this.on(scope, p.id)).map((p) => p.id)
    return [
      {
        name: LOAD_TOOLS,
        label: 'Load tools',
        description: [
          'Load more tools for this chat; you can call them on your next step. Load a pack as soon as the task needs it, without asking:',
          ...packs.map((p) => `- ${p.id}: ${p.use} (${p.names.join(', ')})`),
          ...(off.length ? [`Switched off by the user in Extensions → Tools: ${off.join(', ')}. Ask them to turn one on if the task needs it.`] : [])
        ].join('\n'),
        parameters: Type.Object({ packs: Type.Array(Type.String(), { description: 'Pack names from the list' }) }),
        execute: async (_id, params) => {
          const asked = [...new Set((params as { packs: string[] }).packs.map((x) => (packOf(x.trim()) ?? x.trim()).toLowerCase()))]
          const lines = asked.map((id) => {
            const pack = packs.find((p) => p.id === id)
            if (pack) {
              this.loaded(scope).add(pack.id)
              return [`Loaded ${pack.id}: ${pack.names.join(', ')}. Call them directly.`, guide(pack.id)].filter(Boolean).join('\n')
            }
            if (id === 'core' || this.open(scope, id)) return `${id} is already loaded.`
            if (off.some((x) => x === id)) return `${id} is switched off. The user can turn it on in Extensions → Tools.`
            return `There is no pack "${id}" here. Packs: ${packs.map((p) => p.id).join(', ')}.`
          })
          scope.onToolsChanged?.()
          return { content: [{ type: 'text', text: lines.join('\n\n') }], details: {} }
        }
      }
    ]
  }
}
