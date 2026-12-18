import { create } from 'zustand'
import { useApp } from './store'
import { openSwatchesTab } from '@/pages/chat/setupNav'

interface SwatchNav {
  selected: string | null
  panel: string | null
  panelVisible: boolean
  panelClosed: boolean
}

export const useSwatchNav = create<SwatchNav>(() => ({ selected: null, panel: null, panelVisible: false, panelClosed: false }))

export function openSwatch(id: string): void {
  useSwatchNav.setState({ selected: id })
  useApp.getState().setPage('swatches')
}

export function openSwatchInPanel(id: string): void {
  useSwatchNav.setState({ panel: id, panelClosed: false })
  openSwatchesTab()
}

export function pickPanelSwatch(id: string): void {
  useSwatchNav.setState({ panel: id, panelClosed: false })
}

export function closePanelSwatch(): void {
  useSwatchNav.setState({ panelClosed: true })
}
