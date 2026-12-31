import { DEFAULT_TIER_INSTRUCTIONS, type AgentTier, type ModelRef, type Settings, type SubagentSettings } from '@shared/types'
import { DEFAULT_AGENT_TIERS, DEFAULT_SETTINGS } from '@shared/settings-defaults'
import { newId, type Ctx } from './context'
import { normalizeEffort, normalizeEffortOrNull } from '@shared/effort'
import { mapClient, opener, sealer } from './secret-fields'
import { ConfigFiles } from './config-files'
import { fromMcpFile, toMcpFile } from '../mcp/mcp-file'

export { DEFAULT_TIER_INSTRUCTIONS }

export { DEFAULT_AGENT_TIERS, DEFAULT_SETTINGS }

export const DEFAULT_SUBAGENTS: SubagentSettings = DEFAULT_SETTINGS.subagents

const STATE_KEYS = ['examplesLoaded', 'examplesHash', 'chartModelSlots', 'onboarding'] as const satisfies readonly (keyof Settings)[]
const CHAT_DEFAULTS = ['defaultModel', 'defaultPermissions'] as const satisfies readonly (keyof Settings)[]
type StateKey = (typeof STATE_KEYS)[number]

export const SETTINGS_FILE = 'settings.json'
export const MCP_FILE = 'mcp.json'

export class SettingsService {
  private listeners: ((s: Settings, prev: Settings) => void)[] = []
  readonly files: ConfigFiles
  private prefs: Partial<Settings> = {}
  private clients: Settings['mcpClients'] = []
  private stateCache: Partial<Pick<Settings, StateKey>> | null = null
  private loaded = false

  constructor(private ctx: Ctx) {
    this.files = new ConfigFiles(ctx.configDir)
  }

  private load(): void {
    if (this.ctx.kv.has('settings')) this.moveFromDatabase()
    if (this.loaded) return
    this.loaded = true
    this.readFiles()
    if (!this.files.exists(SETTINGS_FILE)) this.files.writeJson(SETTINGS_FILE, {})
    if (!this.files.exists(MCP_FILE)) this.writeMcp(this.clients)
  }

  private readFiles(): void {
    const prefs = this.files.readJson<Partial<Settings>>(SETTINGS_FILE)
    if (prefs) {
      const { mcpClients: _m, ...rest } = prefs
      for (const k of STATE_KEYS) delete (rest as Partial<Settings>)[k]
      this.prefs = rest
    }
    const mcp = this.files.readJson<unknown>(MCP_FILE)
    if (mcp) {
      const open = opener(this.ctx.secrets)
      const secrets = this.ctx.kv.get<Record<string, string>>('mcp.secrets', {})
      const prevIds = this.ctx.kv.get<Record<string, string>>('mcp.ids', {})
      const read = fromMcpFile(mcp, prevIds, (key) => (secrets[key] ? open(secrets[key], key) : ''))
      this.clients = read.clients
      if (JSON.stringify(read.ids) !== JSON.stringify(prevIds)) this.ctx.kv.set('mcp.ids', read.ids)
    }
  }

  private moveFromDatabase(): void {
    const legacy = this.ctx.kv.get<Partial<Settings>>('settings', {})
    if (!this.loaded) {
      this.loaded = true
      this.readFiles()
    }
    const { mcpClients, ...all } = legacy
    const rest = Object.fromEntries(Object.entries(all).filter(([k]) => k in DEFAULT_SETTINGS)) as Partial<Settings>
    const state: Record<string, unknown> = { ...this.state() }
    for (const k of STATE_KEYS) {
      if (k in rest) state[k] = rest[k]
      delete (rest as Partial<Settings>)[k]
    }
    this.ctx.kv.set('settings.state', state)
    this.stateCache = state as Partial<Pick<Settings, StateKey>>
    this.prefs = { ...this.prefs, ...rest }
    this.files.writeJson(SETTINGS_FILE, prefsToSave(this.prefs))
    if (mcpClients) {
      const open = opener(this.ctx.secrets)
      this.writeMcp(mcpClients.map((c) => mapClient(c, (v, name) => open(v, name) || v)))
      this.readFiles()
    }
    this.ctx.kv.set('backup.settings', legacy)
    this.ctx.kv.delete('settings')
  }

  private state(): Partial<Pick<Settings, StateKey>> {
    this.stateCache ??= this.ctx.kv.get<Partial<Pick<Settings, StateKey>>>('settings.state', {})
    return this.stateCache
  }

  private writeMcp(clients: Settings['mcpClients']): void {
    const seal = sealer(this.ctx.secrets)
    const secrets: Record<string, string> = {}
    const file = toMcpFile(clients, (key, value) => {
      secrets[key] = seal(value, key)
    })
    this.ctx.kv.set('mcp.secrets', secrets)
    this.ctx.kv.set('mcp.ids', Object.fromEntries(clients.map((c) => [c.name, c.id])))
    this.files.writeJson(MCP_FILE, file)
    this.clients = structuredClone(clients)
  }

  sealAtRest(): void {
    this.load()
  }

  raiseSubagentSteps(): void {
    if (this.ctx.kv.get<boolean>('migrated.subagentSteps100', false)) return
    this.ctx.kv.set('migrated.subagentSteps100', true)
    const sub = this.get().subagents
    if (sub.maxTurns === 30) this.update({ subagents: { ...sub, maxTurns: 100 } })
  }

  stored(): Partial<Settings> {
    this.load()
    return structuredClone(this.prefs)
  }

  get(): Settings {
    this.load()
    const stored: Partial<Settings> = { ...this.prefs, ...this.state(), mcpClients: structuredClone(this.clients) }
    return {
      ...DEFAULT_SETTINGS,
      ...stored,
      subagents: withEffort({ ...DEFAULT_SETTINGS.subagents, ...stored.subagents, ...(stored.subagents && !stored.subagents.maxAccess ? { maxAccess: stored.subagents.allowWorkers === false ? 'reader' : 'operator' } : {}) }),
      codeChecks: { ...DEFAULT_SETTINGS.codeChecks, ...stored.codeChecks },
      toolkit3d: { local3dUrl: '', localAudioUrl: '', ...DEFAULT_SETTINGS.toolkit3d, ...stored.toolkit3d },
      ...(stored.agentTiers ? { agentTiers: stored.agentTiers.map(withInstructions) } : {})
    }
  }

  update(patch: Partial<Settings>): Settings {
    const prev = this.get()
    const next = { ...prev, ...patch }
    if (patch.agentTiers) next.agentTiers = cleanTiers(patch.agentTiers)
    const first = !prev.starredModels?.length && patch.starredModels?.length && !patch.defaultModel ? firstStar(patch.starredModels) : null
    if (first) next.defaultModel = first
    if (patch.subagents) {
      const sub = { ...next.subagents }
      if (sub.maxAccess !== prev.subagents.maxAccess) sub.allowWorkers = sub.maxAccess !== 'reader'
      else if (sub.allowWorkers !== prev.subagents.allowWorkers) sub.maxAccess = sub.allowWorkers ? 'operator' : 'reader'
      next.subagents = sub
    }
    const { mcpClients, ...rest } = next
    const state: Record<string, unknown> = {}
    for (const k of STATE_KEYS) {
      state[k] = rest[k]
      delete (rest as Partial<Settings>)[k]
    }
    this.ctx.kv.set('settings.state', state)
    this.stateCache = state as Partial<Pick<Settings, StateKey>>
    const extra = Object.fromEntries(Object.entries(this.prefs).filter(([k]) => !(k in DEFAULT_SETTINGS)))
    this.prefs = { ...extra, ...rest }
    this.files.writeJson(SETTINGS_FILE, prefsToSave(this.prefs))
    if (JSON.stringify(mcpClients) !== JSON.stringify(this.clients)) this.writeMcp(mcpClients)
    if (CHAT_DEFAULTS.some((k) => JSON.stringify(next[k]) !== JSON.stringify(prev[k]))) this.ctx.emit('settings', { type: 'changed' })
    for (const l of this.listeners) l(next, prev)
    return next
  }

  reload(): void {
    const prev = this.get()
    this.readFiles()
    const next = this.get()
    this.ctx.emit('settings', { type: 'changed' })
    if (JSON.stringify(next) === JSON.stringify(prev)) return
    for (const l of this.listeners) l(next, prev)
  }

  onChange(fn: (s: Settings, prev: Settings) => void): void {
    this.listeners.push(fn)
  }
}

export function firstStar(keys: string[]): ModelRef | null {
  const k = keys[0] ?? ''
  const at = k.indexOf('::')
  return at > 0 && at < k.length - 2 ? { providerId: k.slice(0, at), modelId: k.slice(at + 2) } : null
}

function prefsToSave(prefs: Partial<Settings>): Record<string, unknown> {
  const defaults = DEFAULT_SETTINGS as unknown as Record<string, unknown>
  return Object.fromEntries(Object.entries(prefs).filter(([k, v]) => v !== undefined && JSON.stringify(v) !== JSON.stringify(defaults[k])))
}

function cleanTiers(tiers: AgentTier[]): AgentTier[] {
  const seen = new Set<string>()
  return tiers.map((t) => {
    let id = typeof t.id === 'string' && t.id.trim() ? t.id.trim() : ''
    if (!id || seen.has(id)) id = newId('tier_')
    seen.add(id)
    return withInstructions({ id, name: t.name?.trim() || 'Tier', model: t.model ?? null, thinking: t.thinking ?? null, purpose: t.purpose?.trim() ?? '', instructions: t.instructions })
  })
}

function withInstructions(t: AgentTier): AgentTier {
  const raw: unknown = t.instructions
  const name = RENAMED_TIERS[t.id]?.[0] === t.name ? RENAMED_TIERS[t.id][1] : t.name
  return { ...t, name, thinking: normalizeEffortOrNull(t.thinking), instructions: typeof raw === 'string' ? raw.trim() : (DEFAULT_TIER_INSTRUCTIONS[t.id] ?? '') }
}

const RENAMED_TIERS: Record<string, [string, string]> = { light: ['Light', 'Low'], careful: ['Careful', 'High'], heavy: ['Heavy', 'Max'] }

function withEffort(s: SubagentSettings): SubagentSettings {
  return { ...s, thinking: s.thinking === 'inherit' ? 'inherit' : normalizeEffort(s.thinking) }
}
