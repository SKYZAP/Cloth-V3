import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings-defaults'
import { stepTextSize, textSizeKey, zoomFor } from '@shared/text-size'
import type { Settings } from '@shared/types'
import { jumpResults, settingsJumps } from '../src/renderer/src/lib/quickJump'
import { matchingSections, sectionById, SETTINGS_SECTIONS, SETTINGS_TABS } from '../src/renderer/src/lib/settings-sections'
import { changedSettings, resetSettings } from '../src/renderer/src/lib/settings-changes'

const find = (q: string) => matchingSections(SETTINGS_SECTIONS, q).map((s) => s.id)

describe('settings sections', () => {
  it('gives every tab at least one section and every section its own id', () => {
    for (const tab of SETTINGS_TABS) expect(SETTINGS_SECTIONS.some((s) => s.tab === tab.id), tab.name).toBe(true)
    expect(new Set(SETTINGS_SECTIONS.map((s) => s.id)).size).toBe(SETTINGS_SECTIONS.length)
  })

  it('finds a setting by what people call it', () => {
    expect(find('dark')).toEqual(['look'])
    expect(find('restore')).toEqual(['backup'])
    expect(find('parallel')).toEqual(['subagents'])
    expect(find('  MCP   port ')).toEqual(['mcp'])
    expect(find('zzzz')).toEqual([])
  })

  it('opens General when the remembered section no longer exists', () => {
    expect(sectionById('gone').tab).toBe('general')
    expect(sectionById(null).tab).toBe('general')
    expect(sectionById('swatches').tab).toBe('advanced')
  })

  it('is reachable from quick jump once something is typed', () => {
    const labels = (q: string) => jumpResults(settingsJumps(), q).groups.flatMap((g) => g.items.map((i) => i.label))
    expect(labels('')).toEqual([])
    expect(labels('backup')[0]).toBe('Backup')
    expect(labels('theme')).toContain('Look')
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
    const back = { ...s, ...resetSettings(s, changed) }
    expect(changedSettings(back)).toEqual([])
    expect(back.subagents.instructions).toBe('Keep it short')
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
