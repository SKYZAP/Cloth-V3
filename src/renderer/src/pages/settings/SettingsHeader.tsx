import type { ReactNode } from 'react'
import { preloadPage } from '@/lib/preload'
import { SETTINGS_SECTIONS, SETTINGS_TABS, type SettingsTab } from '@/lib/settings-sections'
import { openSettingsSection } from '@/lib/settings-place'
import { SectionHeader } from '@/components/SectionHeader'

export function SettingsHeader({ tab, actions }: { tab: SettingsTab; actions?: ReactNode }) {
  return (
    <header className="shrink-0 border-b border-line bg-bg px-5 py-2.5">
      <SectionHeader
        title="Settings"
        current={tab}
        actions={actions}
        tabs={SETTINGS_TABS.map((t) => ({
          id: t.id,
          label: t.name,
          open: () => openSettingsSection(SETTINGS_SECTIONS.find((s) => s.tab === t.id)!.id),
          onPrefetch: () => preloadPage(t.id === 'usage' ? 'dashboard' : 'settings')
        }))}
      />
    </header>
  )
}
