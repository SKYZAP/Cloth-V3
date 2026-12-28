import { create } from 'zustand'
import { recall, remember } from './prefs'
import { isSettingsTab, SETTINGS_VIEWS, settingsRow, type SettingsRowId, type SettingsTab, type SettingsView } from './settings-rows'
import { useApp } from './store'

const LAST_TAB = 'cloth.settingsTab'

interface SettingsPlace {
  tab: SettingsTab
  view: SettingsView | null
  row: SettingsRowId | null
  asked: number
}

const firstTab = (): SettingsTab => {
  const last = recall(LAST_TAB)
  return isSettingsTab(last) ? last : 'general'
}

let leaveGuard: (() => Promise<boolean>) | null = null

export function setSettingsLeaveGuard(fn: (() => Promise<boolean>) | null): void {
  leaveGuard = fn
}

export async function canLeaveSettingsView(): Promise<boolean> {
  return leaveGuard ? await leaveGuard() : true
}

export const useSettingsPlace = create<SettingsPlace>(() => ({ tab: firstTab(), view: null, row: null, asked: 0 }))

export function showSettingsTab(tab: SettingsTab): void {
  remember(LAST_TAB, tab)
  useSettingsPlace.setState({ tab, view: null, row: null })
}

export function openSettingsView(view: SettingsView): void {
  const { tab } = SETTINGS_VIEWS[view]
  remember(LAST_TAB, tab)
  useSettingsPlace.setState({ tab, view, row: null })
}

export const closeSettingsView = (): void => useSettingsPlace.setState({ view: null })

export function openSettings(row?: SettingsRowId): void {
  if (row) {
    const { tab } = settingsRow(row)
    remember(LAST_TAB, tab)
    useSettingsPlace.setState((s) => ({ tab, view: null, row, asked: s.asked + 1 }))
  }
  useApp.getState().setPage('settings')
}
