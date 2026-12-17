import { useEffect, type ReactNode } from 'react'
import { create } from 'zustand'
import { api, useEvent } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { preloadPage } from '@/lib/preload'
import { useApp } from '@/lib/store'
import { SectionHeader, type SectionTab } from '@/components/SectionHeader'

export type ExtensionsView = 'servers' | 'tools' | 'activity'

/** Which part of the MCP page is open (servers or the call log): kept here so the Tools page can open Activity too. */
export const useMcpSection = create<{ section: 'servers' | 'activity'; setSection(s: 'servers' | 'activity'): void }>((set) => ({
  section: 'servers',
  setSection: (section) => set({ section })
}))

/**
 * The Extensions section's header: its title, a switch between MCP servers, Tools and Activity with how many
 * servers and tools you made, and the open view's own button (Add server, Add tool).
 */
export function ExtensionsHeader({ view, action }: { view: ExtensionsView; action?: ReactNode }) {
  const setPage = useApp((s) => s.setPage)
  const setSection = useMcpSection((s) => s.setSection)
  const servers = useApp((s) => s.settings?.mcpClients.length ?? 0)
  const [tools, setTools] = useCachedState<number | null>('extensions:toolsCount', null)
  const loadTools = () =>
    void api.tools.list().then(
      (t) => setTools(t.length),
      () => undefined
    )
  useEffect(loadTools, [setTools])
  useEvent('tools', loadTools)

  const tabs: SectionTab[] = [
    { id: 'servers', label: 'MCP servers', count: servers || null, open: () => (setSection('servers'), setPage('mcp')), onPrefetch: () => preloadPage('mcp') },
    { id: 'tools', label: 'Tools', count: tools || null, open: () => setPage('tools'), onPrefetch: () => preloadPage('tools') },
    { id: 'activity', label: 'Activity', open: () => (setSection('activity'), setPage('mcp')), onPrefetch: () => preloadPage('mcp') }
  ]

  return (
    <header className="shrink-0 border-b border-line bg-bg px-5 py-2 mobile:px-3">
      <SectionHeader title="Extensions" tabs={tabs} current={view} actions={action} />
    </header>
  )
}
