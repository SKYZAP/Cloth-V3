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
  timestamp?: number
}

interface Opened {
  packs: string[]
  servers: string[]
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

const packIds = (packs: unknown): string[] => (Array.isArray(packs) ? packs.map((x) => String(x).trim()).map((x) => (packOf(x) ?? x).toLowerCase()) : [])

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

  private starts(scope: ToolScope, id: string): boolean {
    return this.needed(scope, id) || (id === 'code' && !!scope.workspace && this.on(scope, id))
  }

  on(scope: ToolScope, id: string): boolean {
    if (scope.everyPack || this.needed(scope, id)) return true
    const settings = this.from.settings()
    const chatsOnly = TOOL_PACKS.some((p) => p.id === id && p.chatsOnly)
    return packOn(settings, id) && (!chatsOnly || this.onDemand(scope) || settings?.toolPacks[id] === true)
  }

  allows(scope: ToolScope, tool: string): boolean {
    const id = packOf(tool)
    return !id || !!scope.onlyTools?.includes(tool) || !!scope.toolNames?.includes(tool) || this.on(scope, id)
  }

  open(scope: ToolScope, id: string): boolean {
    if (id === 'core') return true
    return this.on(scope, id) && (!this.onDemand(scope) || this.starts(scope, id) || this.loaded(scope).has(id))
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

  private servers(scope: ToolScope): { id: string; name: string }[] {
    return scope.mcpLoaded && scope.mcpServers?.length ? this.from.servers(scope.mcpServers) : []
  }

  private heard(turn: Turn, servers: { id: string; name: string }[]): Opened {
    const none: string[] = []
    if (turn.role === 'user') {
      const text = textOf(turn.content)
      return { packs: [...packsAskedFor(text)], servers: servers.filter((s) => new RegExp(`(^|[^\\w])${s.name.replace(/[^\w]/g, '\\$&')}($|[^\\w])`, 'i').test(text)).map((s) => s.id) }
    }
    if (turn.role === 'system') return { packs: Object.values(turn.sections ?? {}).flatMap((text) => [...packsNamedIn(text ?? '')]), servers: none }
    if (turn.role === 'toolResult' && turn.toolName === 'skill_use') return { packs: [...packsNamedIn(textOf(turn.content))], servers: none }
    if (turn.role === 'toolResult' && turn.toolName === 'mcp_discover') {
      const loaded = textOf(turn.content).split('\n').filter((l) => l.startsWith('### ') && l.endsWith(', tools loaded)'))
      return { packs: none, servers: servers.filter((s) => loaded.some((l) => l.startsWith(`### ${s.name} (`))).map((s) => s.id) }
    }
    if (turn.role !== 'assistant' || !Array.isArray(turn.content)) return { packs: none, servers: none }
    const calls = (turn.content as { type?: string; name?: string; arguments?: { packs?: unknown } }[]).filter((c) => c.type === 'toolCall' && c.name)
    return {
      packs: calls.flatMap((c) => (c.name === LOAD_TOOLS ? packIds(c.arguments?.packs).filter((id) => TOOL_PACKS.some((p) => p.id === id)) : (packOf(c.name!) ?? []))),
      servers: calls.flatMap((c) => (c.name!.startsWith('mcp__') ? (this.from.serverOf(c.name!) ?? []) : []))
    }
  }

  private follow(scope: ToolScope, turns: Turn[]): Opened[] {
    const servers = this.servers(scope)
    const loaded = this.loaded(scope)
    return turns.map((turn) => {
      const heard = this.heard(turn, servers)
      for (const id of heard.packs) loaded.add(id)
      for (const id of heard.servers) scope.mcpLoaded?.add(id)
      return heard
    })
  }

  hear(scope: ToolScope, messages: { role: string }[]): void {
    if (this.onDemand(scope)) this.follow(scope, messages as Turn[])
  }

  declared<M extends { role: string }>(scope: ToolScope, messages: M[]): M[] {
    if (!this.onDemand(scope)) return messages
    const heard = this.follow(scope, messages as Turn[])
    const later = { packs: new Set(heard.flatMap((h) => h.packs)), servers: new Set(heard.flatMap((h) => h.servers)) }
    const packs = new Set<string>(TOOL_PACKS.filter((p) => p.always || this.starts(scope, p.id) || !later.packs.has(p.id)).map((p) => p.id))
    const servers = new Set([...(scope.mcpLoaded ?? [])].filter((id) => !later.servers.has(id)))
    const reached = (name: string) => {
      if (!this.shows(scope, name)) return false
      const server = name.startsWith('mcp__') ? this.from.serverOf(name) : null
      if (server) return !later.servers.has(server) || servers.has(server)
      if (name === 'mcp_resource' || name === 'mcp_prompt') return servers.size > 0 || packs.has('setup')
      return packs.has(packOf(name) ?? 'core')
    }
    const held = new Map<string, Named>()
    const sent = new Set<string>()
    const out: M[] = []
    const open = (opened: Opened) => {
      for (const id of opened.packs) packs.add(id)
      for (const id of opened.servers) servers.add(id)
    }
    const catchUp = () => {
      const toolsAdded = [...held.values()].filter((t) => !sent.has(t.name) && reached(t.name))
      if (!toolsAdded.length) return
      for (const t of toolsAdded) sent.add(t.name)
      out.push({ role: 'system', content: '', toolsAdded, timestamp: (out.at(-1) as Turn | undefined)?.timestamp ?? 0 } as M & Turn)
    }
    messages.forEach((m, i) => {
      const turn = m as M & Turn
      const asks = turn.role === 'user' || turn.role === 'system'
      if (asks) open(heard[i])
      if (turn.role !== 'toolResult') catchUp()
      if (turn.role === 'system' && (turn.toolsAdded || turn.toolsRemoved)) {
        const { toolsAdded: added = [], toolsRemoved: removed = [], ...rest } = turn
        const toolsRemoved = removed.filter((t) => sent.has(t.name))
        for (const t of removed) {
          held.delete(t.name)
          sent.delete(t.name)
        }
        for (const t of added) held.set(t.name, t)
        const toolsAdded = added.filter((t) => reached(t.name))
        for (const t of toolsAdded) sent.add(t.name)
        out.push({ ...rest, ...(toolsAdded.length ? { toolsAdded } : {}), ...(toolsRemoved.length ? { toolsRemoved } : {}) } as M & Turn)
      } else out.push(m)
      if (!asks) open(heard[i])
    })
    catchUp()
    return out
  }

  loadTool(scope: ToolScope, tools: Named[], guide: (id: ToolPackId) => string): AgentTool<any, ToolDetails>[] {
    if (!this.onDemand(scope)) return []
    const packs = TOOL_PACKS.map((p) => ({ ...p, names: tools.filter((t) => packOf(t.name) === p.id).map((t) => t.name) })).filter((p) => !p.always && p.names.length && !this.starts(scope, p.id))
    if (!packs.length) return []
    const off = TOOL_PACKS.filter((p) => !this.on(scope, p.id)).map((p) => p.id)
    return [
      {
        name: LOAD_TOOLS,
        label: 'Load tools',
        description: [
          'Load more tools for this chat; you can call them on your next step. Load a pack as soon as the task needs it, without asking:',
          ...packs.map((p) => `- ${p.id}: ${p.use} (${p.names.join(', ')})`),
          ...(off.length ? [`Switched off by the user: ${off.join(', ')}. Ask them to turn one on if the task needs it.`] : [])
        ].join('\n'),
        parameters: Type.Object({ packs: Type.Array(Type.String(), { description: 'Pack names from the list' }) }),
        execute: async (_id, params) => {
          const asked = [...new Set(packIds((params as { packs: string[] }).packs))]
          const lines = asked.map((id) => {
            const pack = packs.find((p) => p.id === id)
            if (pack) {
              this.loaded(scope).add(pack.id)
              return [`Loaded ${pack.id}: ${pack.names.join(', ')}. Call them directly.`, guide(pack.id)].filter(Boolean).join('\n')
            }
            if (id === 'core' || this.open(scope, id)) return `${id} is already loaded.`
            if (off.some((x) => x === id)) return `${id} is switched off. The user can turn it on in Settings › MCP.`
            return `There is no pack "${id}" here. Packs: ${packs.map((p) => p.id).join(', ')}.`
          })
          scope.onToolsChanged?.()
          return { content: [{ type: 'text', text: lines.join('\n\n') }], details: {} }
        }
      }
    ]
  }
}
