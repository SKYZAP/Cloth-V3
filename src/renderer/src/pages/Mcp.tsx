import { useCallback, useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { Plus, RotateCw } from 'lucide-react'
import type { McpCallLog, McpStatus } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { duration, preview } from '@/lib/format'
import { Button, Segmented, PageTitle } from '@/components/ui'
import { refocus } from '@/components/Inspector'
import { useExternalServers } from './mcp/ExternalServers'
import { ShareCard, appName } from './mcp/ShareCard'
import { ServerBoard } from './mcp/ServerBoard'
import { AddServers, type AddTab } from './mcp/AddServers'

type Section = 'servers' | 'activity'
type Filter = 'all' | 'out' | 'in'

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })

/**
 * MCP: at the top, whether other apps can use Cloth (folded to one line once there are servers); below it every
 * server that gives Cloth's chats tools, as cards with a drawer for one server's details. Activity is the log
 * of tool calls either way. Add server opens a dialog with the MCP registry, imports and paste.
 */
export function McpPage() {
  const [status, setStatus] = useState<McpStatus | null>(null)
  const [outCalls, setOutCalls] = useState<McpCallLog[]>([])
  const [section, setSection] = useState<Section>('servers')
  const [selected, setSelected] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [addTab, setAddTab] = useState<AddTab>('registry')
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const servers = useExternalServers()
  useEffect(() => {
    void api.mcp.status().then(setStatus)
    void api.mcp.externalCalls().then(setOutCalls, () => undefined)
  }, [])
  useEvent('mcp', setStatus)
  useEvent('mcpCalls', (c) => setOutCalls((list) => [c, ...list].slice(0, 50)))

  const calls = useMemo(() => [...(status?.recent ?? []).map((c) => ({ ...c, direction: 'in' as const })), ...outCalls].sort((a, b) => b.at - a.at).slice(0, 60), [status?.recent, outCalls])
  const select = useCallback((id: string | null) => {
    setSelected((prev) => {
      if (!id && prev) refocus(prev)
      return id
    })
  }, [])
  if (!status || !settings) return null

  const openAdd = (tab: AddTab = 'registry') => {
    setAddTab(tab)
    setAdding(true)
  }
  const closeAdd = () => {
    setAdding(false)
    refocus('add')
  }

  return (
    <div className="relative flex h-full flex-col">
      <div className="mx-auto flex min-h-0 w-[calc(100%-48px)] max-w-[2200px] flex-1 flex-col gap-4 pt-6 mobile:w-[calc(100%-24px)] mobile:pt-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <PageTitle>MCP</PageTitle>
          <div role="tablist" aria-label="MCP sections" className="flex flex-1 gap-1">
            {(
              [
                ['servers', 'Servers', servers.configs.length],
                ['activity', 'Activity', null]
              ] as const
            ).map(([id, label, n]) => (
              <button
                key={id}
                role="tab"
                aria-selected={section === id}
                onClick={() => setSection(id)}
                className={clsx(
                  'flex h-8 items-center gap-1.5 rounded-lg px-3 text-ui font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                  section === id ? 'bg-elev-2 text-fg shadow-[inset_0_0_0_1px_var(--color-line-strong)]' : 'text-muted hover:text-fg'
                )}
              >
                {label}
                {n !== null && n > 0 && <span className="font-normal tabular-nums text-dim">{n}</span>}
              </button>
            ))}
          </div>
          <Button variant="primary" icon={<Plus size={13} />} onClick={() => openAdd()} data-focus-key="add">
            Add server
          </Button>
        </div>

        {section === 'servers' ? (
          <ServerBoard servers={servers} selected={selected} onSelect={select} onAdd={() => openAdd()} top={<ShareCard status={status} setStatus={setStatus} foldByDefault={servers.configs.length > 0} />} />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto pb-6">
            <Activity calls={calls} />
          </div>
        )}
      </div>

      <AddServers
        open={adding}
        tab={addTab}
        onTab={setAddTab}
        onClose={closeAdd}
        servers={servers}
        onAdded={(id) => {
          setAdding(false)
          setSection('servers')
          setSelected(id)
        }}
      />

      {status.error && <PortProblem status={status} setStatus={setStatus} onUsePort={(p) => void updateSettings({ mcpPort: p })} />}
    </div>
  )
}

/** Cloth's server couldn't start (often the port is taken): what happened and the fix, pinned to the bottom. */
function PortProblem({ status, setStatus, onUsePort }: { status: McpStatus; setStatus(s: McpStatus): void; onUsePort(p: number): void }) {
  return (
    <div role="alert" className="absolute inset-x-6 bottom-4 z-30 mx-auto flex max-w-[900px] flex-wrap items-center gap-3 rounded-[12px] border border-warn/40 bg-elev-2 px-4 py-2.5 text-ui shadow-lg shadow-black/40">
      <span className="font-medium text-warn">{status.error}</span>
      <span className="min-w-[200px] flex-1 text-muted">{/in use/.test(status.error ?? '') ? 'Another program, often a second Cloth window, is using it, so other apps can’t reach this Cloth.' : 'Other apps can’t reach Cloth until it starts.'}</span>
      {status.suggestedPort ? (
        <Button size="sm" onClick={() => onUsePort(status.suggestedPort!)}>
          Use port {status.suggestedPort}
        </Button>
      ) : (
        <Button size="sm" icon={<RotateCw size={12} />} onClick={() => void attempt(() => api.mcp.restart()).then((s) => s && setStatus(s))}>
          Try again
        </Button>
      )}
    </div>
  )
}

/** Every tool call either way, newest first: chats calling servers, and apps calling Cloth. */
function Activity({ calls }: { calls: McpCallLog[] }) {
  const [filter, setFilter] = useState<Filter>('all')
  const shown = calls.filter((c) => filter === 'all' || c.direction === filter)
  return (
    <section aria-labelledby="mcp-activity" className="rounded-[12px] border border-line bg-elev">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5">
        <h2 id="mcp-activity" className="text-ui font-semibold">
          Tool calls
        </h2>
        <span className="flex-1" />
        <Segmented
          value={filter}
          onChange={setFilter}
          items={[
            { value: 'all', label: 'All' },
            { value: 'out', label: 'Cloth’s chats' },
            { value: 'in', label: 'Other apps' }
          ]}
        />
      </div>
      <div role="log" aria-label="MCP tool calls">
        {shown.length > 0 && (
          <div className="grid grid-cols-[80px_minmax(0,200px)_minmax(0,1fr)_64px_84px] gap-3 border-b border-line px-4 py-1.5 text-caption text-dim max-[760px]:hidden" aria-hidden="true">
            <span>Time</span>
            <span>Who called</span>
            <span>Tool and input</span>
            <span className="text-right">Took</span>
            <span className="text-right">Result</span>
          </div>
        )}
        {shown.map((c, i) => (
          <div key={`${c.at}-${i}`} className="grid grid-cols-[80px_minmax(0,200px)_minmax(0,1fr)_64px_84px] items-center gap-3 border-t border-line px-4 py-1.5 text-caption first:border-0 max-[760px]:grid-cols-[minmax(0,1fr)_84px]">
            <span className="tabular-nums text-dim max-[760px]:hidden">{clock.format(c.at)}</span>
            <span className="truncate text-muted max-[760px]:hidden">{c.direction === 'out' ? `A chat → ${c.peer ?? 'server'}` : `${appName(c.peer ?? 'An app')} → Cloth`}</span>
            <span className="min-w-0 truncate font-mono text-caption" title={c.error ?? preview(c.args, 400)} translate="no">
              {c.tool} <span className="text-dim">{c.error ?? preview(c.args, 140)}</span>
            </span>
            <span className="text-right tabular-nums text-dim max-[760px]:hidden">{duration(c.durationMs)}</span>
            <span className={clsx('flex items-center justify-end gap-1.5', c.ok ? 'text-dim' : 'text-danger-hi')}>
              <span className={clsx('h-1.5 w-1.5 rounded-full', c.ok ? 'bg-ok' : 'bg-crimson')} aria-hidden="true" />
              {c.ok ? 'Done' : 'Failed'}
            </span>
          </div>
        ))}
        {!shown.length && (
          <p className="px-4 py-5 text-ui text-dim">
            {filter === 'in' ? 'No app has called Cloth yet.' : filter === 'out' ? 'No chat has used a server’s tools yet.' : 'Nothing yet. When a chat uses a server’s tools, or another app calls Cloth, the calls show here.'}
          </p>
        )}
      </div>
    </section>
  )
}
