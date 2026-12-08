import { useEffect, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { create } from 'zustand'
import { api, useEvent } from '@/lib/api'
import { useApp } from '@/lib/store'
import { PageTitle } from '@/components/ui'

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
  const [tools, setTools] = useState<number | null>(null)
  const loadTools = () =>
    void api.tools.list().then(
      (t) => setTools(t.length),
      () => undefined
    )
  useEffect(loadTools, [])
  useEvent('tools', loadTools)

  const views: { id: ExtensionsView; label: string; count: number | null; open(): void }[] = [
    { id: 'servers', label: 'MCP servers', count: servers, open: () => (setSection('servers'), setPage('mcp')) },
    { id: 'tools', label: 'Tools', count: tools, open: () => setPage('tools') },
    { id: 'activity', label: 'Activity', count: null, open: () => (setSection('activity'), setPage('mcp')) }
  ]

  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-3">
      <PageTitle>Extensions</PageTitle>
      <nav aria-label="Extensions" className="flex gap-0.5 rounded-[9px] border border-line bg-panel p-[3px]">
        {views.map((v) => {
          const on = v.id === view
          return (
            <button
              key={v.id}
              type="button"
              aria-current={on ? 'page' : undefined}
              onClick={() => !on && v.open()}
              className={clsx(
                'flex h-8 items-center gap-2 rounded-[7px] px-3.5 text-ui outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line',
                on ? 'bg-elev-2 font-medium text-fg' : 'text-muted hover:text-fg'
              )}
            >
              {v.label}
              {v.count !== null && v.count > 0 && <span className="text-caption tabular-nums text-dim">{v.count}</span>}
            </button>
          )
        })}
      </nav>
      {action && <div className="ml-auto flex flex-wrap items-center gap-2">{action}</div>}
    </div>
  )
}
