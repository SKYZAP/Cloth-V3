import { useEffect, type ReactNode } from 'react'
import { warned } from '@shared/failures'
import { create } from 'zustand'
import { api, useEvent } from '@/lib/api'
import { setCache, useCachedState } from '@/lib/cache'
import { useSyncEffect } from '@/lib/hooks'
import { preloadPage, preloadPages } from '@/lib/preload'
import { useApp } from '@/lib/store'
import { SectionHeader, type SectionTab } from '@/components/SectionHeader'

export type ExtensionsView = 'servers' | 'tools' | 'activity'

export const useMcpSection = create<{ section: 'servers' | 'activity'; setSection(s: 'servers' | 'activity'): void }>((set) => ({
  section: 'servers',
  setSection: (section) => set({ section })
}))

export function ExtensionsHeader({ view, action }: { view: ExtensionsView; action?: ReactNode }) {
  const setPage = useApp((s) => s.setPage)
  const setSection = useMcpSection((s) => s.setSection)
  const servers = useApp((s) => s.settings?.mcpClients.length ?? 0)
  const [tools, setTools] = useCachedState<number | null>('extensions:toolsCount', null)
  const loadTools = () =>
    void api.tools.list().then(
      (t) => {
        setCache('tools:custom', t)
        setTools(t.length)
      },
      warned('counting tools')
    )
  useEffect(loadTools, [setTools])
  useEvent('tools', loadTools)
  useSyncEffect(() => preloadPages(['mcp', 'tools']), [])

  const tabs: SectionTab[] = [
    { id: 'servers', label: 'Connections', count: servers || null, open: () => (setSection('servers'), setPage('mcp')), onPrefetch: () => preloadPage('mcp') },
    { id: 'tools', label: 'Tools', count: tools || null, open: () => setPage('tools'), onPrefetch: () => preloadPage('tools') },
    { id: 'activity', label: 'Activity', open: () => (setSection('activity'), setPage('mcp')), onPrefetch: () => preloadPage('mcp') }
  ]

  return (
    <header className="shrink-0 border-b border-line bg-bg px-5 py-2 mobile:px-3">
      <SectionHeader title="Extensions" tabs={tabs} current={view} actions={action} />
    </header>
  )
}
