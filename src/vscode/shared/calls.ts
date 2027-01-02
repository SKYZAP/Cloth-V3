import type { Provider, ProviderEvent, Settings } from '@shared/types'

const CALLS = new Set([
  'chat.list',
  'chat.create',
  'chat.update',
  'chat.messages',
  'chat.send',
  'chat.resend',
  'chat.abort',
  'chat.nudge',
  'chat.unnudge',
  'chat.nudges',
  'chat.running',
  'chat.allAttention',
  'chat.resolveApproval',
  'chat.answerQuestion',
  'chat.undoChange',
  'chat.compact',
  'chat.useAgent',
  'chat.approvePlan',
  'chat.startWorkflow',
  'chat.advanceWorkflow',
  'chat.setWorkflowAutonomous',
  'chat.stopWorkflow',
  'agents.list',
  'agents.create',
  'agents.update',
  'agents.draft',
  'agents.generate',
  'skills.list',
  'providers.list',
  'settings.get',
  'settings.update'
])

const EVENTS = new Set(['chat', 'agents', 'settings', 'providers'])

const FIELDS: Record<string, { at: number; keys: Set<string> }> = {
  'chat.create': { at: 0, keys: new Set(['model', 'permissions']) },
  'chat.update': { at: 1, keys: new Set(['model', 'permissions', 'title']) },
  'settings.update': { at: 0, keys: new Set(['buildAutonomous']) },
  'agents.create': { at: 0, keys: new Set(['name', 'purpose', 'look']) },
  'agents.update': { at: 1, keys: new Set(['name', 'purpose', 'instructions', 'look', 'fileAccess', 'shell', 'webEnabled']) }
}

export type EditorSettings = Pick<Settings, 'defaultModel' | 'defaultPermissions' | 'buildAutonomous'>
export type EditorProvider = Pick<Provider, 'id' | 'name' | 'enabled' | 'local' | 'models' | 'authType' | 'hasApiKey'> & { signedOut?: boolean }

export const panelEvent = (channel: string, payload: unknown): boolean => EVENTS.has(channel) && !(channel === 'providers' && (payload as ProviderEvent).type === 'oauth')

export function checkCall(path: string, args: unknown[]): void {
  if (!CALLS.has(path)) throw new Error(`The Cloth panel can't use ${path}`)
  const rule = FIELDS[path]
  const given = rule && args[rule.at]
  if (!given) return
  const extra = Object.keys(given).filter((k) => !rule.keys.has(k))
  if (extra.length) throw new Error(`The Cloth panel can't set ${extra.join(', ')}`)
}

export function forPanel(path: string, value: unknown): unknown {
  if (path === 'settings.get' || path === 'settings.update') {
    const { defaultModel, defaultPermissions, buildAutonomous } = value as Settings
    return { defaultModel, defaultPermissions, buildAutonomous } satisfies EditorSettings
  }
  if (path === 'providers.list')
    return (value as Provider[]).map(({ id, name, enabled, local, models, authType, hasApiKey, builtinProviderId }): EditorProvider => ({ id, name, enabled, local, models, authType, hasApiKey, signedOut: !!builtinProviderId && !hasApiKey && authType !== 'oauth' }))
  if (path === 'skills.list') return (value as { name: string; description: string }[]).map(({ name, description }) => ({ name, description }))
  return value
}
