import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings-defaults'
import { stepTextSize, textSizeKey, zoomFor } from '@shared/text-size'
import type { Settings } from '@shared/types'
import { jumpResults, settingsJumps } from '../src/renderer/src/lib/quickJump'
import { matchingRows, rowsHere, SETTINGS_ROWS, SETTINGS_TABS } from '../src/renderer/src/lib/settings-rows'
import { changedSettings, resetSettings, trackedSetting } from '../src/renderer/src/lib/settings-changes'

const find = (q: string) => matchingRows(SETTINGS_ROWS, q).map((r) => r.id)

describe('the list of settings', () => {
  it('gives every group at least one setting shown at once, and every setting its own id', () => {
    for (const tab of SETTINGS_TABS) expect(SETTINGS_ROWS.some((r) => r.tab === tab.id && !r.more), tab.name).toBe(true)
    expect(new Set(SETTINGS_ROWS.map((r) => r.id)).size).toBe(SETTINGS_ROWS.length)
  })

  it('finds single settings by what people call them', () => {
    expect(find('dark')).toEqual(['theme'])
    expect(find('port')).toEqual(['remotePort', 'swatchPort', 'mcpPort'])
    expect(find('  MCP   port ')).toEqual(['mcpPort'])
    expect(find('parallel')).toEqual(['helperParallel'])
    expect(find('prettier')).toContain('formatters')
    expect(find('zzzz')).toEqual([])
  })

  it('leaves out settings that do nothing right now, and on a phone the ones only the computer has', () => {
    const ids = (s: Settings, phone = false) => rowsHere(s, phone).map((r) => r.id)
    expect(ids(DEFAULT_SETTINGS)).toContain('titleModel')
    expect(ids({ ...DEFAULT_SETTINGS, aiTitles: false })).not.toContain('titleModel')
    expect(ids(DEFAULT_SETTINGS, true)).not.toContain('backup')
    expect(ids(DEFAULT_SETTINGS, true)).toContain('theme')
  })

  it('is reachable from quick jump once something is typed', () => {
    const labels = (q: string) => jumpResults(settingsJumps(), q).groups.flatMap((g) => g.items.map((i) => i.label))
    expect(labels('')).toEqual([])
    expect(labels('theme')[0]).toBe('Theme')
    expect(labels('backup')).toContain('Back up Cloth')
  })
})

describe('settings that differ from the defaults', () => {
  it('finds none in a fresh install', () => {
    expect(changedSettings(DEFAULT_SETTINGS)).toEqual([])
  })

  it('lists what changed and puts all of it back at once', () => {
    const s: Settings = { ...DEFAULT_SETTINGS, theme: 'light', mcpPort: 9000, subagents: { ...DEFAULT_SETTINGS.subagents, maxTurns: 5, maxParallel: 2, instructions: 'Keep it short' } }
    const changed = changedSettings(s)
    expect(changed.map((t) => t.key)).toEqual(['theme', 'mcpPort', 'subagents.maxTurns', 'subagents.maxParallel'])
    for (const t of changed) expect(SETTINGS_ROWS.some((r) => r.track === t.key), t.key).toBe(true)
    const back = { ...s, ...resetSettings(s, changed) }
    expect(changedSettings(back)).toEqual([])
    expect(back.subagents.instructions).toBe('Keep it short')
  })

  it('puts back one limit or one code check and leaves the others', () => {
    const s: Settings = { ...DEFAULT_SETTINGS, spendGuardrails: { dailyLimitUsd: 5, runLimitUsd: 2 }, codeChecks: { ...DEFAULT_SETTINGS.codeChecks, when: 'cloth', fix: false } }
    const changed = changedSettings(s)
    expect(changed.map((t) => t.key)).toEqual(['dailyLimit', 'runLimit', 'codeChecks.when', 'codeChecks.fix'])
    const back = { ...s, ...resetSettings(s, changed.filter((t) => t.key === 'dailyLimit' || t.key === 'codeChecks.when')) }
    expect(back.spendGuardrails).toEqual({ dailyLimitUsd: null, runLimitUsd: 2 })
    expect(back.codeChecks).toMatchObject({ when: DEFAULT_SETTINGS.codeChecks.when, fix: false })
  })

  it('knows a reset for every setting that says it has one', () => {
    for (const r of SETTINGS_ROWS) if (r.track) expect(trackedSetting(r.track), r.id).toBeDefined()
  })
})

describe('text size', () => {
  it('steps one size at a time and stops at both ends', () => {
    expect(stepTextSize('normal', 1)).toBe('large')
    expect(stepTextSize('largest', 1)).toBe('largest')
    expect(stepTextSize('small', -1)).toBe('small')
    expect(zoomFor('large')).toBeGreaterThan(zoomFor('normal'))
  })

  it('reads the zoom keys only with the modifier held', () => {
    expect(textSizeKey({ key: '=', mod: true, alt: false })).toBe(1)
    expect(textSizeKey({ key: '-', mod: true, alt: false })).toBe(-1)
    expect(textSizeKey({ key: '0', mod: true, alt: false })).toBe(0)
    expect(textSizeKey({ key: '=', mod: false, alt: false })).toBeNull()
    expect(textSizeKey({ key: '-', mod: true, alt: true })).toBeNull()
  })
})
