import { DEFAULT_SETTINGS as D } from '@shared/settings-defaults'
import type { Settings, SubagentSettings } from '@shared/types'
import type { SettingsSectionId } from './settings-sections'

export interface TrackedSetting {
  key: string
  name: string
  section: SettingsSectionId
  changed(s: Settings): boolean
  reset(s: Settings): Partial<Settings>
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const top = <K extends keyof Settings>(key: K, section: SettingsSectionId, name: string): TrackedSetting => ({
  key,
  name,
  section,
  changed: (s) => !same(s[key] ?? D[key], D[key]),
  reset: () => ({ [key]: D[key] })
})

const sub = <K extends keyof SubagentSettings>(key: K, name: string): TrackedSetting => ({
  key: `subagents.${key}`,
  name,
  section: 'subagents',
  changed: (s) => !same(s.subagents[key] ?? D.subagents[key], D.subagents[key]),
  reset: (s) => ({ subagents: { ...s.subagents, [key]: D.subagents[key], ...(key === 'maxAccess' ? { allowWorkers: D.subagents.allowWorkers } : {}) } })
})

export const TRACKED_SETTINGS: readonly TrackedSetting[] = [
  top('theme', 'look', 'Theme'),
  top('textSize', 'look', 'Text size'),
  top('keepRunning', 'running', 'Keep running when I close the window'),
  top('openAtLogin', 'running', 'Open Cloth when I log in'),
  top('missedRuns', 'running', 'Catch up on missed automations'),
  top('askBeforeSending', 'privacy', 'Before anything is sent out'),
  top('spendGuardrails', 'spending', 'Spending limits'),
  top('autoCompact', 'chat', 'Summarise long conversations'),
  top('aiTitles', 'chat', 'Name chats with AI'),
  top('chatTheme', 'chat', 'Chat background'),
  top('chatThemeStrength', 'chat', 'Background strength'),
  top('codeChecks', 'chat', 'Formatting and linting'),
  top('chunkSize', 'knowledge', 'Chunk size'),
  top('chunkOverlap', 'knowledge', 'Overlap'),
  top('swatchPort', 'swatches', 'Swatch port'),
  top('swatchNetwork', 'swatches', 'Share swatches on your network'),
  top('mcpPort', 'mcp', 'MCP server port'),
  sub('enabledByDefault', 'Subagents on for new chats'),
  sub('thinking', 'Subagent thinking'),
  sub('maxTurns', 'Steps per subagent'),
  sub('maxParallel', 'Subagents running at once'),
  sub('maxAccess', 'What subagents may do')
]

export const trackedSetting = (key: string): TrackedSetting | undefined => TRACKED_SETTINGS.find((t) => t.key === key)

export const changedSettings = (s: Settings): TrackedSetting[] => TRACKED_SETTINGS.filter((t) => t.changed(s))

export function resetSettings(s: Settings, tracked: readonly TrackedSetting[]): Partial<Settings> {
  return tracked.reduce<Partial<Settings>>((patch, t) => ({ ...patch, ...t.reset({ ...s, ...patch }) }), {})
}
