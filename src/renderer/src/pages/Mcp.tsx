import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { ArrowClockwise, Plus } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import type { CustomTool, CustomToolKind, McpCallLog, McpStatus } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { duration, preview } from '@/lib/format'
import { Button, Segmented } from '@/components/ui'
import { ExtensionsHeader, useMcpSection } from '@/components/ExtensionsHeader'
import { refocus } from '@/components/Inspector'
import { appName } from '@shared/mcp-setup'
import { useExternalServers } from './mcp/ExternalServers'
import { ShareBar } from './mcp/ShareBar'
import { ServerBoard } from './mcp/ServerBoard'
import { AddServers, type AddTab } from './mcp/AddServers'
import { ConnectionDialog } from './mcp/ConnectionDialog'
import { OffPacks } from './mcp/OffPacks'
import { ToolMaker } from './mcp/ToolMaker'
import { WaitingTools } from './mcp/WaitingTools'
import { PageBody } from '@/components/Page'

type Filter = 'all' | 'out' | 'in'

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function McpPage() {
  const [status, setStatus] = useCachedState<McpStatus | null>('mcp:status', null)
  const [outCalls, setOutCalls] = useCachedState<McpCallLog[]>('mcp:outCalls', [])
  const section = useMcpSection((s) => s.section)
  const setSection = useMcpSection((s) => s.setSection)
  const [selected, setSelected] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [addTab, setAddTab] = useState<AddTab>('registry')
  const [making, setMaking] = useState<{ id?: string; kind?: CustomToolKind } | null>(null)
  const [tools, setTools] = useCachedState<CustomTool[]>('tools:custom', [])
  const [usedBy, setUsedBy] = useCachedState<Record<string, string[]>>('tools:usedBy', {})
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const servers = useExternalServers()
  const loadTools = () => {
    void api.tools.list().then(setTools, warned('listing tools'))
    void api.tools.usedBy().then(setUsedBy, warned('loading where tools are used'))
  }
  useEffect(() => {
    loadTools()
    void api.mcp.status().then(setStatus)
    void api.mcp.externalCalls().then(setOutCalls, () => undefined)
  }, [])
  useEvent('mcp', setStatus)
  useEvent('tools', loadTools)
  useEvent('mcpCalls', (c) => setOutCalls((list) => [c, ...list].slice(0, 50)))

  const calls = useMemo(() => [...(status?.recent ?? []).map((c) => ({ ...c, direction: 'in' as const })), ...outCalls].sort((a, b) => b.at - a.at).slice(0, 60), [status?.recent, outCalls])

  const openAdd = (tab: AddTab = 'registry') => {
    setAddTab(tab)
    setAdding(true)
  }
  const closeAdd = () => {
    setAdding(false)
    refocus('add')
  }
  const added = (id: string) => {
    setAdding(false)
    setSection('servers')
    setSelected(id)
  }
  const managed = servers.configs.find((c) => c.id === selected)
  const closeManaged = () => {
    setSelected(null)
    refocus(selected)
  }

  if (making) {
    const tool = tools.find((t) => t.id === making.id) ?? null
    return (
      <ToolMaker
        key={making.id ?? 'new'}
        tool={tool}
        kind={making.kind}
        taken={tools.filter((t) => t.id !== making.id).map((t) => t.name)}
        usedBy={(tool && usedBy[tool.name]) || []}
        onClose={() => {
          setMaking(null)
          loadTools()
        }}
      />
    )
  }

  return (
    <div className="relative flex h-full flex-col bg-bg">
      <ExtensionsHeader
        view={section}
        action={
          section === 'servers' && (
            <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => openAdd()} data-focus-key="add">
              Add extension
            </Button>
          )
        }
      />
      <PageBody className="flex h-full flex-col gap-4">
          {section === 'activity' ? (
            <Activity calls={calls} />
          ) : status && settings ? (
            <div className="grid gap-6">
              <ShareBar status={status} setStatus={setStatus} />
              <WaitingTools tools={tools} onChanged={loadTools} />
              <OffPacks />
              <ServerBoard servers={servers} tools={tools} onManage={setSelected} onTool={(id) => setMaking({ id })} onAdd={() => openAdd()} />
            </div>
          ) : null}
      </PageBody>

      {managed && section === 'servers' && <ConnectionDialog key={managed.id} config={managed} servers={servers} onClose={closeManaged} onReopen={() => setSelected(managed.id)} />}

      <AddServers open={adding} tab={addTab} onTab={setAddTab} onClose={closeAdd} servers={servers} onAdded={added} onMakeTool={(kind) => (setAdding(false), setMaking({ kind }))} />

      {status?.error && <PortProblem status={status} setStatus={setStatus} onUsePort={(p) => void updateSettings({ mcpPort: p })} />}
    </div>
  )
}

function PortProblem({ status, setStatus, onUsePort }: { status: McpStatus; setStatus(s: McpStatus): void; onUsePort(p: number): void }) {
  return (
    <div role="alert" className="absolute inset-x-6 bottom-4 z-30 mx-auto flex max-w-[900px] flex-wrap items-center gap-3 rounded-xl border border-warn/40 bg-elev-2 px-4 py-2.5 text-ui shadow-lg shadow-black/40">
      <span className="font-medium text-warn">{status.error}</span>
      <span className="min-w-[200px] flex-1 text-muted">{/in use/.test(status.error ?? '') ? 'Another program, often a second Cloth window, is using it, so other apps can’t reach this Cloth.' : 'Other apps can’t reach Cloth until it starts.'}</span>
      {status.suggestedPort ? (
        <Button size="sm" onClick={() => onUsePort(status.suggestedPort!)}>
          Use port {status.suggestedPort}
        </Button>
      ) : (
        <Button size="sm" icon={<ArrowClockwise size={12} />} onClick={() => void attempt(() => api.mcp.restart()).then((s) => s && setStatus(s))}>
          Try again
        </Button>
      )}
    </div>
  )
}

function Activity({ calls }: { calls: McpCallLog[] }) {
  const [filter, setFilter] = useState<Filter>('all')
  const shown = calls.filter((c) => filter === 'all' || c.direction === filter)
  return (
    <section aria-labelledby="mcp-activity" className="rounded-xl border border-line bg-elev">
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
          <div className="grid grid-cols-[80px_minmax(0,200px)_minmax(0,1fr)_64px_84px] gap-3 @min-[1100px]:grid-cols-[110px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,2.6fr)_80px_100px] @min-[1100px]:gap-x-6 border-b border-line px-4 py-1.5 text-caption text-dim max-[760px]:hidden" aria-hidden="true">
            <span>Time</span>
            <span>Who called</span>
            <span className="@min-[1100px]:hidden">Tool and input</span>
            <span className="hidden @min-[1100px]:block">Tool</span>
            <span className="hidden @min-[1100px]:block">Input</span>
            <span className="text-right">Took</span>
            <span className="text-right">Result</span>
          </div>
        )}
        {shown.map((c, i) => (
          <div key={`${c.at}-${i}`} className="grid grid-cols-[80px_minmax(0,200px)_minmax(0,1fr)_64px_84px] items-center gap-3 @min-[1100px]:grid-cols-[110px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,2.6fr)_80px_100px] @min-[1100px]:gap-x-6 border-t border-line px-4 py-1.5 text-caption first:border-0 max-[760px]:grid-cols-[minmax(0,1fr)_84px]">
            <span className="tabular-nums text-dim max-[760px]:hidden">{clock.format(c.at)}</span>
            <span className="truncate text-muted max-[760px]:hidden">{c.direction === 'out' ? `A chat → ${c.peer ?? 'server'}` : `${appName(c.peer ?? 'An app')} → Cloth`}</span>
            <span className="min-w-0 truncate font-mono text-caption @min-[1100px]:contents" title={c.error ?? preview(c.args, 400)} translate="no">
              <span className="@min-[1100px]:truncate">{c.tool} </span>
              <span className="text-dim @min-[1100px]:truncate" title={c.error ?? preview(c.args, 400)}>{c.error ?? preview(c.args, 140)}</span>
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
