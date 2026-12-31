import { EDITOR_EXTENSION } from './remote'
import { plural } from './text'
import type { Agent, AgentInput, McpClientConfig, ModelInfo, ProviderInput, Settings } from './types'

export const TAKE_SETTINGS = 'take-settings'
export const ENGINE_ADD_SETTINGS = 'engine.addSettings'
export const COPY_VERSION = 1

export const COPIED_SETTINGS = [
  'defaultModel', 'titleModel', 'imageModel', 'starredModels', 'hiddenModels',
  'webEngine', 'searxngUrl', 'webResults', 'webAllowPrivate', 'webCaCertPath',
  'askBeforeSending', 'toolPacks', 'autoCompact', 'aiTitles', 'subagents', 'agentTiers',
  'defaultPermissions', 'codeChecks', 'languages', 'spendGuardrails', 'containerRuntime'
] as const satisfies readonly (keyof Settings)[]

export interface ProviderCopy extends ProviderInput {
  id: string
  enabled: boolean
  headers: Record<string, string>
  models: ModelInfo[]
  signIn?: string
  lacksKey?: boolean
}

export interface AgentCopy extends Pick<Agent, 'id' | 'name' | 'builtin'> {
  config: AgentInput
}

export interface McpCopy {
  client: McpClientConfig
  lacksKey: boolean
}

export interface SettingsCopy {
  v: number
  withKeys: boolean
  settings: Partial<Pick<Settings, (typeof COPIED_SETTINGS)[number]>>
  providers: ProviderCopy[]
  agents: AgentCopy[]
  mcp: McpCopy[]
  rules: { file: string; text: string }[]
}

export interface AddedSettings {
  providers: number
  agents: number
  mcp: number
  rules: number
  signIn: string[]
  needKeys: string[]
}

const PAIR = 'cloth://pair?'
const COPY = 'cloth://import?'

export const copyCode = (pairLink: string): string => pairLink.replace(PAIR, COPY)
export const isCopyCode = (code: string): boolean => code.trim().startsWith(COPY)
export const copyLink = (code: string): string => `vscode://${EDITOR_EXTENSION}/import${code.slice(code.indexOf('?'))}`

const and = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? ''))

export function copyReport({ providers, agents, mcp, rules, signIn, needKeys }: AddedSettings): { summary: string; todo: string | null } {
  const counts = [providers && plural(providers, 'model provider'), agents && plural(agents, 'agent'), mcp && plural(mcp, 'MCP server'), rules && plural(rules, 'coding rule')].filter((c) => typeof c === 'string')
  const todo = [
    signIn.length ? `Sign in to ${and(signIn)} on the Models screen.` : '',
    needKeys.length ? `${and(needKeys)} ${needKeys.length > 1 ? 'have' : 'has'} no key yet. Copy again with API keys to add ${needKeys.length > 1 ? 'them' : 'it'}.` : ''
  ].filter(Boolean)
  return { summary: `Copied from the Cloth app: ${and([...counts, 'your settings'])}.`, todo: todo.join(' ') || null }
}
