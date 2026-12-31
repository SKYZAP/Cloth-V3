import { create } from 'zustand'
import { useApp } from './store'
import { openSwatchesTab } from '@/pages/chat/setupNav'

interface SwatchNav {
  selected: string | null
  panel: string | null
  panelVisible: boolean
}

export const useSwatchNav = create<SwatchNav>(() => ({ selected: null, panel: null, panelVisible: false }))

export function openSwatch(id: string): void {
  useSwatchNav.setState({ selected: id })
  useApp.getState().setPage('swatches')
}

export function openSwatchInPanel(id: string): void {
  useSwatchNav.setState({ panel: id })
  openSwatchesTab()
}

export function pickPanelSwatch(id: string): void {
  useSwatchNav.setState({ panel: id })
}
