import { create } from 'zustand'
import { recall, remember } from './prefs'
import { sectionById, type SettingsSectionId } from './settings-sections'
import { useApp } from './store'

const LAST_SECTION = 'cloth.settingsSection'

export const useSettingsPlace = create<{ section: SettingsSectionId; asked: number }>(() => ({ section: sectionById(recall(LAST_SECTION)).id, asked: 0 }))

export function noteSettingsSection(section: SettingsSectionId): void {
  remember(LAST_SECTION, section)
  useSettingsPlace.setState({ section })
}

export function openSettingsSection(section: SettingsSectionId): void {
  if (section === 'usage') return useApp.getState().setPage('dashboard')
  remember(LAST_SECTION, section)
  useSettingsPlace.setState((s) => ({ section, asked: s.asked + 1 }))
  useApp.getState().setPage('settings')
}
