import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings-defaults'
import { stepTextSize, textSizeKey, zoomFor } from '@shared/text-size'
import type { Settings } from '@shared/types'
import { jumpResults, settingsJumps } from '../src/renderer/src/lib/quickJump'
import { matchingRows, rowsHere, SETTINGS_ROWS, SETTINGS_TAB_GROUPS, SETTINGS_TABS } from '../src/renderer/src/lib/settings-rows'
import { changedSettings, resetSettings, trackedSetting } from '../src/renderer/src/lib/settings-changes'
import { parseMoneyInput, parseNumberInput } from '../src/renderer/src/lib/settings-parse'

const find = (q: string) => matchingRows(SETTINGS_ROWS, q).map((r) => r.id)

describe('the list of settings', () => {
  it('gives every group at least one setting, puts every tab in one sidebar section, and gives every setting its own id', () => {
    for (const tab of SETTINGS_TABS) expect(SETTINGS_ROWS.some((r) => r.tab === tab.id), tab.name).toBe(true)
    const grouped = SETTINGS_TAB_GROUPS.flatMap((g) => g.tabs)
    expect(new Set(grouped).size).toBe(SETTINGS_TABS.length)
    for (const tab of SETTINGS_TABS) expect(grouped).toContain(tab.id)
    expect(new Set(SETTINGS_ROWS.map((r) => r.id)).size).toBe(SETTINGS_ROWS.length)
  })

  it('keeps document indexing with the document search model and covers cross-domain search terms', () => {
    const rag = matchingRows(SETTINGS_ROWS, 'rag')
    expect(rag.map((r) => r.id)).toEqual(['embeddingModel', 'chunkSize', 'chunkOverlap'])
    expect(rag.every((r) => r.tab === 'models')).toBe(true)
    expect(find('extensions')).toContain('mcpPort')
    expect(find('library')).toContain('design')
    const workspace = SETTINGS_TAB_GROUPS.find((g) => g.name === 'Workspace & tools')
    expect(workspace?.tabs).toContain('mcp')
    for (const id of ['mcpServers', 'mcpEnabled', 'mcpPort']) expect(SETTINGS_ROWS.find((r) => r.id === id)?.tab).toBe('mcp')
  })

  it('finds single settings by what people call them', () => {
    expect(find('dark')).toEqual(['theme'])
    expect(find('dark mode')).toEqual(['theme'])
    expect(find('api key')).toContain('hfToken')
    expect(find('wipe')).toEqual(['reset'])
    expect(find('port')).toEqual(['remotePort', 'swatchPort', 'mcpPort'])
    expect(find('  MCP   port ')).toEqual(['mcpPort'])
    expect(find('parallel')).toEqual(['helperParallel'])
    expect(find('prettier')).toContain('formatters')
    expect(find('zzzz')).toEqual([])
  })

  it('leaves out settings that do nothing right now, unavailable ones, and on a phone the ones only the computer has', () => {
    const ids = (s: Settings, phone = false, available?: Parameters<typeof rowsHere>[2]) => rowsHere(s, phone, available).map((r) => r.id)
    expect(ids(DEFAULT_SETTINGS)).toContain('titleModel')
    expect(ids({ ...DEFAULT_SETTINGS, aiTitles: false })).not.toContain('titleModel')
    expect(ids(DEFAULT_SETTINGS, false, { openAtLogin: false, undoRestore: false })).not.toContain('openAtLogin')
    expect(ids(DEFAULT_SETTINGS, false, { openAtLogin: false, undoRestore: false })).not.toContain('undoRestore')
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
    const s: Settings = { ...DEFAULT_SETTINGS, theme: 'light', webEngine: 'searxng', remotePort: 9000, mcpEnabled: false, mcpPort: 9001, containerRuntime: 'docker', subagents: { ...DEFAULT_SETTINGS.subagents, maxTurns: 5, maxParallel: 2, instructions: 'Keep it short' } }
    const changed = changedSettings(s)
    expect(changed.map((t) => t.key)).toEqual(['theme', 'remotePort', 'webEngine', 'containerRuntime', 'mcpEnabled', 'mcpPort', 'subagents.maxTurns', 'subagents.maxParallel'])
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

describe('settings input parsing', () => {
  it('normalizes money input and preserves the previous value on bad text', () => {
    expect(parseMoneyInput('$25', 10)).toEqual({ ok: true, value: 25 })
    expect(parseMoneyInput('1,250.50', null)).toEqual({ ok: true, value: 1250.5 })
    expect(parseMoneyInput('   ', 10)).toEqual({ ok: true, value: null })
    expect(parseMoneyInput('abc', 10)).toMatchObject({ ok: false, value: 10 })
    expect(parseMoneyInput('-5', 10)).toMatchObject({ ok: false, value: 10 })
  })

  it('normalizes number input, notes clamping, and keeps the previous value on bad text', () => {
    expect(parseNumberInput('1,000', 300, 8000, 1600)).toEqual({ ok: true, value: 1000 })
    expect(parseNumberInput('100', 300, 8000, 1600)).toMatchObject({ ok: true, value: 300 })
    expect(parseNumberInput('100', 300, 8000, 1600).message).toBeTruthy()
    expect(parseNumberInput('xyz', 300, 8000, 1600)).toMatchObject({ ok: false, value: 1600 })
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
