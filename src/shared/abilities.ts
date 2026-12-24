import { pickedServers } from './mcp-select'
import type { AgentSetup } from './types'

export interface Ability {
  id: 'reads' | 'edits' | 'runs' | 'web' | 'knowledge' | 'images' | 'agents' | 'servers'
  label: string
  detail: string
}

type Access = Pick<AgentSetup, 'fileAccess' | 'shell' | 'webEnabled' | 'knowledgeEnabled' | 'imagesEnabled' | 'subagents' | 'mcpServers' | 'disabledTools'>

const WEB_TOOLS = ['web_search', 'web_fetch']

export function agentAbilities(a: Access, enabledServers: readonly string[] = []): Ability[] {
  const off = new Set(a.disabledTools)
  const edits = a.fileAccess === 'write'
  const runs = edits && a.shell && !(off.has('bash') && off.has('powershell'))
  const web = a.webEnabled && !WEB_TOOLS.every((t) => off.has(t))
  const servers = pickedServers(a.mcpServers, enabledServers).length
  const out: Ability[] = []
  if (edits) {
    out.push({ id: 'reads', label: 'Reads', detail: 'Reads and searches the files in your project' })
    out.push({ id: 'edits', label: 'Edits', detail: 'Creates and changes files' })
  } else out.push({ id: 'reads', label: web || servers ? 'Reads' : 'Reads only', detail: 'Reads and searches the files in your project, and never changes them' })
  if (runs) out.push({ id: 'runs', label: 'Runs commands', detail: 'Runs commands on this computer' })
  if (web) out.push({ id: 'web', label: 'Web', detail: 'Searches the web and reads pages' })
  if (servers) out.push({ id: 'servers', label: 'Connected apps', detail: 'Uses tools from the servers you connected' })
  return out
}

export function abilityDetails(a: Access, enabledServers: readonly string[] = []): string[] {
  const out = agentAbilities(a, enabledServers).map((x) => x.detail)
  if (a.knowledgeEnabled && !a.disabledTools.includes('rag_search')) out.push('Searches your Knowledge collections')
  if (a.imagesEnabled && !a.disabledTools.includes('generate_image')) out.push('Makes images')
  if (a.subagents && !a.disabledTools.includes('task')) out.push('Hands jobs to other agents')
  return out
}
