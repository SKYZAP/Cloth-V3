import type { ReactNode } from 'react'
import { create } from 'zustand'
import { useApp } from '@/lib/store'
import { SectionHeader, type SectionTab } from '@/components/SectionHeader'

export type ExtensionsView = 'servers' | 'activity'

export const useMcpSection = create<{ section: ExtensionsView; setSection(s: ExtensionsView): void }>((set) => ({
  section: 'servers',
  setSection: (section) => set({ section })
}))

export function ExtensionsHeader({ view, action }: { view: ExtensionsView; action?: ReactNode }) {
  const setSection = useMcpSection((s) => s.setSection)
  const servers = useApp((s) => s.settings?.mcpClients.length ?? 0)
  const tabs: SectionTab[] = [
    { id: 'servers', label: 'Connections', count: servers || null, open: () => setSection('servers') },
    { id: 'activity', label: 'Activity', open: () => setSection('activity') }
  ]
  return (
    <header className="shrink-0 border-b border-line bg-bg px-5 py-2 mobile:px-3">
      <SectionHeader title="Extensions" tabs={tabs} current={view} actions={action} />
    </header>
  )
}
