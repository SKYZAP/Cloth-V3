import { DEFAULT_SETTINGS as D } from '@shared/settings-defaults'
import type { Settings, SubagentSettings } from '@shared/types'
import type { CodeChecks } from '@shared/formatters'

export interface TrackedSetting {
  key: string
  changed(s: Settings): boolean
  reset(s: Settings): Partial<Settings>
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const top = <K extends keyof Settings>(key: K): TrackedSetting => ({
  key,
  changed: (s) => !same(s[key] ?? D[key], D[key]),
  reset: () => ({ [key]: D[key] })
})

const sub = <K extends keyof SubagentSettings>(key: K): TrackedSetting => ({
  key: `subagents.${key}`,
  changed: (s) => !same(s.subagents[key] ?? D.subagents[key], D.subagents[key]),
  reset: (s) => ({ subagents: { ...s.subagents, [key]: D.subagents[key], ...(key === 'maxAccess' ? { allowWorkers: D.subagents.allowWorkers } : {}) } })
})

const code = <K extends keyof CodeChecks>(key: K): TrackedSetting => ({
  key: `codeChecks.${key}`,
  changed: (s) => !same(s.codeChecks[key], D.codeChecks[key]),
  reset: (s) => ({ codeChecks: { ...s.codeChecks, [key]: D.codeChecks[key] } })
})

const NO_LIMITS = { dailyLimitUsd: null, runLimitUsd: null }

const limit = (key: string, field: keyof typeof NO_LIMITS): TrackedSetting => ({
  key,
  changed: (s) => (s.spendGuardrails?.[field] ?? null) !== null,
  reset: (s) => ({ spendGuardrails: { ...NO_LIMITS, ...s.spendGuardrails, [field]: null } })
})

export const TRACKED_SETTINGS: readonly TrackedSetting[] = [
  top('theme'),
  top('textSize'),
  top('keepRunning'),
  top('openAtLogin'),
  top('missedRuns'),
  top('askBeforeSending'),
  top('autoCompact'),
  top('aiTitles'),
  top('chatTheme'),
  top('chatThemeStrength'),
  top('chunkSize'),
  top('chunkOverlap'),
  top('remoteEnabled'),
  top('remoteKeepAwake'),
  top('remotePort'),
  top('webEngine'),
  top('webResults'),
  top('webAllowPrivate'),
  top('containerRuntime'),
  top('swatchPort'),
  top('swatchNetwork'),
  top('mcpEnabled'),
  top('mcpPort'),
  limit('dailyLimit', 'dailyLimitUsd'),
  limit('runLimit', 'runLimitUsd'),
  code('when'),
  code('fix'),
  code('noSetup'),
  code('off'),
  sub('enabledByDefault'),
  sub('thinking'),
  sub('maxTurns'),
  sub('maxParallel'),
  sub('maxAccess')
]

export const trackedSetting = (key: string): TrackedSetting | undefined => TRACKED_SETTINGS.find((t) => t.key === key)

export const changedSettings = (s: Settings): TrackedSetting[] => TRACKED_SETTINGS.filter((t) => t.changed(s))

export function resetSettings(s: Settings, tracked: readonly TrackedSetting[]): Partial<Settings> {
  return tracked.reduce<Partial<Settings>>((patch, t) => ({ ...patch, ...t.reset({ ...s, ...patch }) }), {})
}
