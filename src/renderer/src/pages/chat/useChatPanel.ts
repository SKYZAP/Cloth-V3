import { useRef } from 'react'
import { showTab, shownTabs } from '@shared/panel-stack'
import { resolveOverviewToggle, resolveOverviewUnpin, resolveSidebarToggle, useHarness } from '@/lib/harness'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { useApp } from '@/lib/store'
import { usePanelState } from './SidePanel'

type Tab = Parameters<typeof showTab>[1]

export function useChatPanel() {
  const overviewOpen = useHarness((s) => s.overviewOpen)
  const setOverviewOpen = useHarness((s) => s.setOverviewOpen)
  const zenMode = useHarness((s) => s.zenMode)
  const setZenMode = useHarness((s) => s.setZenMode)
  const [panel, setPanel] = usePanelState()
  const beforeZen = useRef(false)

  const toggleSidebar = () => {
    const res = resolveSidebarToggle(panel.open, panel.tabs, overviewOpen)
    setOverviewOpen(res.overviewOpen)
    if (res.panelOpen && zenMode) setZenMode(false)
    if (res.tabs && res.activeTab) setPanel({ open: res.panelOpen, tabs: res.tabs, stack: [res.activeTab], picker: res.picker ?? false })
    else setPanel({ open: res.panelOpen })
  }
  const toggleOverview = () => {
    const res = resolveOverviewToggle(panel.open, panel.tabs, shownTabs(panel, isMobile)[0], !!panel.picker, overviewOpen)
    setOverviewOpen(res.overviewOpen)
    if (res.tabs && res.activeTab) setPanel({ open: res.panelOpen, tabs: res.tabs, stack: [res.activeTab], picker: res.picker ?? false })
  }
  const unpinOverview = () => {
    const res = resolveOverviewUnpin(panel.tabs)
    setOverviewOpen(res.overviewOpen)
    setPanel({ open: res.panelOpen, tabs: res.tabs, stack: [res.activeTab], picker: res.picker })
  }
  const pinOverview = () => {
    const res = resolveSidebarToggle(false, panel.tabs, true)
    setOverviewOpen(false)
    setPanel({ open: true, tabs: res.tabs ?? [...panel.tabs, 'overview'], stack: [res.activeTab ?? 'overview'], picker: false })
  }
  const toggleZen = () => {
    if (!zenMode) {
      beforeZen.current = panel.open
      setOverviewOpen(false)
      setPanel({ open: false })
      setZenMode(true)
      return
    }
    setZenMode(false)
    if (beforeZen.current) setPanel({ open: true })
  }
  const show = (tab: Tab) => setPanel({ open: true, ...showTab(panel, tab, isMobile) })
  const toggleTerminal = () => (panel.open && shownTabs(panel, isMobile).includes('terminal') ? setPanel({ open: false }) : show('terminal'))

  const wasOpen = useRef(panel.open)
  useSyncEffect(() => {
    if (panel.open && !wasOpen.current && !isMobile && window.innerWidth <= 1220) useApp.getState().setSidebarFolded(true)
    wasOpen.current = panel.open
  }, [panel.open])
  useWindowKey((e) => {
    if (e.key === '.' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !isMobile) {
      e.preventDefault()
      toggleSidebar()
    } else if (isMobile && e.key === '`' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      toggleTerminal()
    }
  })

  return {
    panel,
    setPanel,
    zenMode,
    overviewOpen,
    setOverviewOpen,
    overviewActive: !panel.open ? overviewOpen : !panel.picker && shownTabs(panel, isMobile)[0] === 'overview',
    toggleSidebar,
    toggleOverview,
    unpinOverview,
    pinOverview,
    toggleZen,
    show,
    toggleTerminal,
    review: () => setPanel({ open: true, stack: ['git'], sizes: [1], focus: 0 })
  }
}
