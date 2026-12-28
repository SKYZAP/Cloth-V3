import { useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import clsx from 'clsx'
import { ArrowClockwise, CaretDown, CaretRight, Code, FolderOpen, PencilSimple, Plus, Trash, Warning } from '@phosphor-icons/react'
import { mcpAllServersJson, mergeMcpJsonConfigs, parseMcpConfigDocument } from '@shared/mcp-config'
import { rulesOf, withRule } from '@shared/mcp-rules'
import { appName } from '@shared/mcp-setup'
import { plural } from '@shared/text'
import type { AppAccess, CustomToolKind, McpApp, McpCallLog, McpClientConfig, McpRules } from '@shared/types'
import { api, useAsync, useEvent } from '@/lib/api'
import { duration, pretty, preview, timeAgo } from '@/lib/format'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { closeSettingsView, openSettingsView, setSettingsLeaveGuard } from '@/lib/settings-place'
import type { SettingsView } from '@/lib/settings-rows'
import { attempt, useApp } from '@/lib/store'
import { Editor } from '@/components/Editor'
import { Badge, Button, Input, Segmented, Switch, confirmAction } from '@/components/ui'
import { AddServersBody, type AddTab } from '@/pages/mcp/AddServers'
import { ABILITIES, AccessSwitches, ConnectAppBody, type ConnectWhat } from '@/pages/mcp/ConnectApp'
import { CopyIcon } from '@/pages/mcp/CopyIcon'
import { ServerForm, aboutOf, commandLine, useExternalServers } from '@/pages/mcp/ExternalServers'
import { GuidedServerForm } from '@/pages/mcp/GuidedServerForm'
import { OffPacks } from '@/pages/mcp/OffPacks'
import { TONE, stateOf, toolsOf } from '@/pages/mcp/ServerBoard'
import { KINDS, ToolMaker } from '@/pages/mcp/ToolMaker'
import { GroupName, Line, NumberInput, Problem, Row, useSettings } from './parts'

type ActivityFilter = 'all' | 'out' | 'in'

const RULE_GROUPS: { id: keyof McpRules; label: string }[] = [
  { id: 'read', label: 'Look things up' },
  { id: 'change', label: 'Make changes' }
]

const TOOL_KIND_DOES: Record<CustomToolKind, string> = {
  http: 'It calls a web address.',
  javascript: 'It runs a script.',
  command: 'It runs a command.',
  prompt: 'It asks a model.'
}

const TOOL_LABELS: Record<string, string> = {
  url: 'Address',
  method: 'Method',
  headers: 'Headers',
  body: 'Body',
  code: 'Script',
  command: 'Program',
  args: 'Arguments',
  cwd: 'Folder',
  timeoutMs: 'Time limit (ms)',
  system: 'Instructions',
  prompt: 'Prompt',
  model: 'Model'
}

const newClientId = () => `mcs_${Math.random().toString(36).slice(2, 10)}`
const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })

interface McpSettingsState {
  serverId: string | null
  addTab: AddTab
  connectWhat: ConnectWhat
  appId: string | null
  waitingToolId: string | null
  toolId: string | null
  toolKind: CustomToolKind
}

const useMcpSettings = create<McpSettingsState>(() => ({
  serverId: null,
  addTab: 'registry',
  connectWhat: {},
  appId: null,
  waitingToolId: null,
  toolId: null,
  toolKind: 'http'
}))

function openMcpServer(serverId: string): void {
  useMcpSettings.setState({ serverId })
  openSettingsView('mcpServer')
}

function openMcpAdd(addTab: AddTab): void {
  useMcpSettings.setState({ addTab })
  openSettingsView('mcpAdd')
}

function openMcpConnect(connectWhat: ConnectWhat = {}): void {
  useMcpSettings.setState({ connectWhat })
  openSettingsView('mcpConnect')
}

function openMcpApp(appId: string): void {
  useMcpSettings.setState({ appId })
  openSettingsView('mcpApp')
}

function openMcpWaiting(waitingToolId: string): void {
  useMcpSettings.setState({ waitingToolId })
  openSettingsView('mcpWaiting')
}

function openMcpToolNew(): void {
  openSettingsView('mcpToolNew')
}

function openMcpToolMaker(opts: { id?: string | null; kind?: CustomToolKind }): void {
  useMcpSettings.setState({ toolId: opts.id ?? null, toolKind: opts.kind ?? 'http' })
  openSettingsView('mcpToolMaker')
}

function useMcpStatus() {
  const { data, setData } = useAsync(() => api.mcp.status(), [], 'mcp:status')
  useEvent('mcp', setData)
  return { status: data, setStatus: setData }
}

function useCustomTools() {
  const { data, reload } = useAsync(() => api.tools.list(), [], 'tools:custom')
  useEvent('tools', () => void reload())
  return { tools: data ?? [], reload }
}

function useMcpCalls() {
  const { data, setData } = useAsync(() => api.mcp.externalCalls(), [], 'mcp:outCalls')
  useEvent('mcpCalls', (call) => setData((list) => [call, ...(list ?? [])].slice(0, 50)))
  return data ?? []
}

function useMergedCalls(): McpCallLog[] {
  const { status } = useMcpStatus()
  const outCalls = useMcpCalls()
  return useMemo(() => [...(status?.recent ?? []).map((c) => ({ ...c, direction: 'in' as const })), ...outCalls].sort((a, b) => b.at - a.at).slice(0, 60), [status?.recent, outCalls])
}

export function useMcpNeedsAttention(): boolean {
  const mcpEnabled = useApp((s) => s.settings?.mcpEnabled ?? false)
  const configs = useApp((s) => s.settings?.mcpClients ?? [])
  const { status } = useMcpStatus()
  const { data: clients } = useAsync(() => api.mcp.clients(), [], 'mcp:clients')
  const { tools } = useCustomTools()
  const serverBad = mcpEnabled && !!status && !status.running
  const clientBad = configs.some((c) => c.enabled && clients?.some((s) => s.id === c.id && (s.state === 'error' || s.state === 'auth')))
  const waitingBad = tools.some((t) => !!t.waitingFrom)
  return serverBad || clientBad || waitingBad
}

export function useMcpViewTitle(view: SettingsView | null): string | undefined {
  const { serverId, appId, waitingToolId, toolId } = useMcpSettings()
  const configs = useApp((s) => s.settings?.mcpClients ?? [])
  const { status } = useMcpStatus()
  const { tools } = useCustomTools()
  if (view === 'mcpServer') return configs.find((c) => c.id === serverId)?.name
  if (view === 'mcpApp') {
    const app = status?.apps.find((a) => a.id === appId)
    return app ? appName(app.name) : undefined
  }
  if (view === 'mcpWaiting') {
    const tool = tools.find((t) => t.id === waitingToolId)
    return tool ? `Check “${tool.name}”` : undefined
  }
  if (view === 'mcpToolMaker') {
    return tools.find((t) => t.id === toolId)?.name ?? 'New tool'
  }
  return undefined
}

export function McpServersRow() {
  const servers = useExternalServers()
  const { tools, reload } = useCustomTools()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const waiting = tools.filter((t) => t.waitingFrom)
  const order = { needs: 0, ready: 1, off: 2 } as const
  const sorted = [...servers.configs].map((c) => ({ c, look: stateOf(c, servers), state: servers.stateOf(c), toolCount: toolsOf(c, servers).length })).sort((a, b) => order[a.look.group] - order[b.look.group])
  const connected = sorted.filter((x) => x.state === 'ready' && x.c.enabled).length
  const summary = servers.configs.length ? `${connected} of ${plural(servers.configs.length, 'server')} connected` : 'Connect external tools to Cloth over stdio or HTTP'

  useWindowKey(
    (e) => {
      if (!menuOpen || e.key !== 'Escape' || document.querySelector('[role=alertdialog]')) return
      e.preventDefault()
      e.stopPropagation()
      setMenuOpen(false)
    },
    [menuOpen],
    true
  )

  useSyncEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menuOpen])

  const removeWaiting = async (id: string, name: string, from: string) => {
    if (!(await confirmAction(`This deletes the tool ${appName(from)} made.`, { title: `Remove “${name}”?`, confirmLabel: 'Remove', danger: true }))) return
    await attempt(() => api.tools.remove(id))
    void reload()
  }

  const pickAdd = (tab: AddTab) => {
    setMenuOpen(false)
    openMcpAdd(tab)
  }

  const extras =
    waiting.length > 0 ? (
      <div className="mt-2 grid gap-2">
        {waiting.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center gap-2.5 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-caption">
            <Warning size={15} className="shrink-0 text-warn" aria-hidden="true" />
            <div className="min-w-[160px] flex-1">
              <div className="font-medium text-fg">
                {appName(t.waitingFrom ?? '')} made “{t.name}”
              </div>
              <div className="text-muted">{TOOL_KIND_DOES[t.kind]} Off until you check it.</div>
            </div>
            {!isMobile && (
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="primary" onClick={() => openMcpWaiting(t.id)}>
                  Check it
                </Button>
                <Button size="sm" variant="danger" onClick={() => void removeWaiting(t.id, t.name, t.waitingFrom ?? '')}>
                  Remove
                </Button>
              </div>
            )}
          </div>
        ))}
        <OffPacks />
      </div>
    ) : (
      <OffPacks />
    )

  return (
    <>
      <Row id="mcpServers" hint={summary} below={extras}>
        <Button size="sm" icon={<Code size={13} aria-hidden="true" />} onClick={() => openSettingsView('mcpJson')}>
          Edit mcp.json
        </Button>
        <div ref={menuRef} className="relative">
          <Button size="sm" variant="primary" aria-haspopup="menu" aria-expanded={menuOpen} icon={<Plus size={13} aria-hidden="true" />} trailingIcon={<CaretDown size={12} aria-hidden="true" />} onClick={() => setMenuOpen((o) => !o)}>
            Add server
          </Button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 top-9 z-30 w-56 rounded-xl border border-line-strong bg-elev-2 p-1.5 shadow-xl shadow-black/30">
              <MenuOption title="Browse GitHub MCP Registry" hint="Official and community servers" onClick={() => pickAdd('registry')} />
              <MenuOption title="Paste or enter config" hint="Command, URL, JSON or fields" onClick={() => pickAdd('new')} />
              <MenuOption title="Import from other apps" hint="Claude, Cursor, Codex, Copilot" onClick={() => pickAdd('import')} />
            </div>
          )}
        </div>
      </Row>
      {!sorted.length && <p className="border-t border-line py-3 text-caption text-dim">No external servers connected yet.</p>}
      {sorted.map(({ c, look, state, toolCount }) => (
        <Line
          key={c.id}
          name={
            <>
              <span className={clsx('h-2 w-2 shrink-0 rounded-full', look.dot)} aria-hidden="true" />
              <span className="min-w-0 truncate" translate="no">
                {c.name}
              </span>
            </>
          }
          hint={
            <span className={TONE[look.tone]}>
              {c.transport === 'http' ? 'HTTP' : 'stdio'} · {state === 'ready' && c.enabled ? plural(toolCount, 'tool') : look.short}
            </span>
          }
        >
          {state === 'auth' && c.enabled && (
            <Button size="sm" variant="primary" onClick={() => servers.signIn(c.id)}>
              Sign in
            </Button>
          )}
          {state === 'error' && c.enabled && (
            <Button size="sm" variant="danger" onClick={() => servers.restart(c.id)}>
              Retry
            </Button>
          )}
          <Switch checked={c.enabled} onChange={(enabled) => servers.patch(c.id, { enabled })} ariaLabel={`Use ${c.name} in chats`} />
          <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openMcpServer(c.id)}>
            Configure
          </Button>
        </Line>
      ))}
    </>
  )
}

function MenuOption({ title, hint, onClick }: { title: string; hint: string; onClick(): void }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className="block w-full rounded-lg px-2.5 py-2 text-left outline-none hover:bg-hover focus-visible:bg-hover">
      <span className="block text-ui font-medium text-fg">{title}</span>
      <span className="block text-caption text-dim">{hint}</span>
    </button>
  )
}

export function McpShareRow() {
  const [s, update] = useSettings()
  const { status, setStatus } = useMcpStatus()
  const state = !s.mcpEnabled
    ? { label: 'Off', tone: 'text-dim', dot: 'bg-line-strong' }
    : status?.running
      ? { label: 'On', tone: 'text-ok', dot: 'bg-ok' }
      : status?.error
        ? { label: 'Not running', tone: 'text-danger-hi', dot: 'bg-danger' }
        : { label: 'Starting…', tone: 'text-warn', dot: 'bg-warn' }
  const refused = status?.refused
  const hint = (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span role="status" className={clsx('inline-flex items-center gap-1.5', state.tone)}>
        <span className={clsx('h-2 w-2 rounded-full', state.dot)} aria-hidden="true" />
        {state.label}
      </span>
      {s.mcpEnabled && status?.url && (
        <span className="inline-flex min-w-0 items-center gap-1">
          <code className="selectable truncate rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-caption text-muted" translate="no">
            {status.url}
          </code>
          <CopyIcon text={status.url} label="Copy address" />
          <Button size="sm" variant="ghost" icon={<ArrowClockwise size={12} />} onClick={() => void attempt(() => api.mcp.restart()).then((next) => next && setStatus(next))}>
            Restart
          </Button>
        </span>
      )}
    </span>
  )
  return (
    <Row
      id="mcpEnabled"
      hint={hint}
      below={
        refused && (
          <div role="status" className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-warn/35 bg-warn/10 px-3 py-2 text-caption">
            <Warning size={14} className="shrink-0 text-warn" aria-hidden="true" />
            <span className="min-w-0 flex-1 text-fg">
              {appName(refused.name)} tried to connect {refused.withKey ? 'with a key Cloth doesn’t know' : 'without a key'}, {timeAgo(refused.at)}.
            </span>
            {!isMobile && (
              <Button size="sm" onClick={() => openMcpConnect({ name: refused.name })}>
                Connect it
              </Button>
            )}
          </div>
        )
      }
    >
      <Switch checked={s.mcpEnabled} onChange={(mcpEnabled) => update({ mcpEnabled })} />
    </Row>
  )
}

export function McpPortRow() {
  const [s, update] = useSettings()
  const { status } = useMcpStatus()
  return (
    <Row id="mcpPort" hint={status?.error ? <span className="text-danger-hi">{status.error}</span> : undefined}>
      {status?.error && status.suggestedPort && (
        <Button size="sm" onClick={() => update({ mcpPort: status.suggestedPort! })}>
          Use port {status.suggestedPort}
        </Button>
      )}
      <NumberInput value={s.mcpPort} min={1024} max={65535} showRange onCommit={(mcpPort) => update({ mcpPort })} />
    </Row>
  )
}

export function McpAppsRow() {
  const { status } = useMcpStatus()
  const apps = status?.apps ?? []
  const below =
    apps.length > 0 ? (
      <ul aria-label="Apps using Cloth" className="mt-2 flex flex-wrap gap-1.5">
        {apps.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              aria-label={`Manage ${appName(a.name)}`}
              onClick={() => openMcpApp(a.id)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line-strong bg-panel px-3 text-caption font-medium text-fg outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              {a.withoutKey && <Warning size={13} className="text-warn" aria-hidden="true" />}
              <span>{appName(a.name)}</span>
              <span className="font-normal text-dim">{a.lastUsedAt ? timeAgo(a.lastUsedAt) : 'Not used yet'}</span>
            </button>
          </li>
        ))}
      </ul>
    ) : undefined
  return (
    <Row id="mcpApps" below={below}>
      {!apps.length && <span className="text-ui text-muted">None</span>}
      {!isMobile && (
        <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openMcpConnect({})}>
          Connect an app
        </Button>
      )}
    </Row>
  )
}

export function McpExposedRow() {
  const { status } = useMcpStatus()
  const hint = status ? `${plural(status.tools.length, 'tool')} available to connected apps` : undefined
  return (
    <Row id="mcpExposed" hint={hint}>
      <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openSettingsView('mcpExposed')}>
        View list
      </Button>
    </Row>
  )
}

export function McpCustomToolsRow() {
  const { tools } = useCustomTools()
  const mine = tools.filter((t) => !t.waitingFrom)
  return (
    <>
      <Row id="mcpCustomTools" hint={mine.length ? plural(mine.length, 'custom tool') : 'None made yet'}>
        <Button size="sm" icon={<Plus size={13} aria-hidden="true" />} trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={openMcpToolNew}>
          Make a tool
        </Button>
      </Row>
      {mine.map((t) => (
        <Line
          key={t.id}
          name={
            <>
              <span className={clsx('h-2 w-2 shrink-0 rounded-full', t.enabled ? 'bg-ok' : 'bg-line-strong')} aria-hidden="true" />
              <span className="min-w-0 truncate font-mono" translate="no">
                {t.name}
              </span>
              <Badge>{KINDS[t.kind].label}</Badge>
            </>
          }
          hint={t.description || KINDS[t.kind].blurb}
        >
          <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openMcpToolMaker({ id: t.id })}>
            Edit
          </Button>
        </Line>
      ))}
    </>
  )
}

export function McpToolNewView() {
  return (
    <div className="grid grid-cols-1 gap-3 @min-[520px]:grid-cols-2">
      {(Object.keys(KINDS) as CustomToolKind[]).map((k) => {
        const { icon: Glyph, label, blurb } = KINDS[k]
        return (
          <button key={k} type="button" onClick={() => openMcpToolMaker({ id: null, kind: k })} className="flex gap-3 rounded-xl border border-line bg-card p-4 text-left outline-none hover:border-line-strong hover:bg-elev-2 focus-visible:ring-2 focus-visible:ring-crimson-line">
            <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-elev-2 text-fg">
              <Glyph size={18} />
            </span>
            <span className="grid content-start gap-0.5">
              <span className="text-ui font-semibold">{label}</span>
              <span className="text-caption text-muted">{blurb}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function McpToolMakerView() {
  const toolId = useMcpSettings((s) => s.toolId)
  const toolKind = useMcpSettings((s) => s.toolKind)
  const { tools, reload } = useCustomTools()
  const { data: usedBy } = useAsync(() => api.tools.usedBy(), [], 'tools:usedBy')
  const tool = tools.find((t) => t.id === toolId) ?? null
  return (
    <ToolMaker
      key={toolId ?? `new:${toolKind}`}
      tool={tool}
      kind={toolKind}
      taken={tools.filter((t) => t.id !== toolId).map((t) => t.name)}
      usedBy={(tool && usedBy?.[tool.name]) || []}
      onClose={() => {
        void reload()
        closeSettingsView()
      }}
    />
  )
}

export function McpActivityRow() {
  const calls = useMergedCalls()
  const last = calls[0]
  return (
    <Row id="mcpActivity" hint={last ? `Last call ${timeAgo(last.at)} (${last.tool})` : 'No calls yet'}>
      <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openSettingsView('mcpActivity')}>
        View
      </Button>
    </Row>
  )
}

export function McpServerView() {
  const serverId = useMcpSettings((s) => s.serverId)
  const servers = useExternalServers()
  const [editing, setEditing] = useState(false)
  const [asJson, setAsJson] = useState(false)
  const [toolQuery, setToolQuery] = useState('')
  useWindowKey(
    (e) => {
      if (e.key !== 'Escape' || !editing || e.defaultPrevented || document.querySelector('[role="alertdialog"]')) return
      e.preventDefault()
      e.stopPropagation()
      setEditing(false)
    },
    [editing],
    true
  )
  const config = servers.configs.find((c) => c.id === serverId)
  if (!config) {
    return <p className="py-6 text-ui text-muted">That server is no longer configured.</p>
  }
  const st = servers.status.find((s) => s.id === config.id)
  const state = servers.stateOf(config)
  const look = stateOf(config, servers)
  const tools = toolsOf(config, servers)
  const q = toolQuery.trim().toLowerCase()
  const shownTools = q ? tools.filter((t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)) : tools
  const taken = servers.configs.filter((x) => x.id !== config.id).map((x) => x.name)

  const remove = async () => {
    if (await servers.remove(config)) closeSettingsView()
  }

  if (editing) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented
            value={asJson ? 'json' : 'fields'}
            onChange={(v) => setAsJson(v === 'json')}
            items={[
              { value: 'fields', label: 'Fields' },
              { value: 'json', label: 'JSON' }
            ]}
          />
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Back to details
          </Button>
        </div>
        <div className="rounded-xl border border-line bg-card p-4">
          {asJson ? (
            <ServerForm
              initial={config}
              taken={taken}
              onSave={([next]) => {
                servers.patch(config.id, { oauth: undefined, ...next })
                setEditing(false)
              }}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <GuidedServerForm
              initial={config}
              taken={taken}
              onSave={(next) => {
                servers.patch(config.id, next)
                setEditing(false)
              }}
              onCancel={() => setEditing(false)}
            />
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <section>
        <GroupName>Connection</GroupName>
        <div className="rounded-xl border border-line bg-card px-4">
          <Line
            name={
              <>
                <span className={clsx('h-2 w-2 shrink-0 rounded-full', look.dot)} aria-hidden="true" />
                <span className={TONE[look.tone]}>{state === 'auth' && config.enabled ? 'Needs you to sign in' : look.short}</span>
                <Badge>{config.transport === 'http' ? 'HTTP' : 'stdio'}</Badge>
              </>
            }
            hint={
              <span className="grid gap-1">
                <span>{aboutOf(config, servers.presets)}</span>
                <code className="selectable break-all font-mono text-caption text-dim" translate="no">
                  {commandLine(config)}
                </code>
              </span>
            }
            below={
              st?.state === 'error' && st.error ? (
                <Problem>
                  <div className="selectable max-h-[140px] overflow-y-auto whitespace-pre-wrap break-words font-mono">{st.error}</div>
                </Problem>
              ) : undefined
            }
          >
            {state === 'auth' && config.enabled && (
              <Button size="sm" variant="primary" onClick={() => servers.signIn(config.id)}>
                Sign in
              </Button>
            )}
            {config.transport === 'http' && st?.signedIn && (
              <Button size="sm" variant="ghost" onClick={() => servers.signOut(config.id)}>
                Sign out
              </Button>
            )}
            {config.enabled && state !== 'auth' && (
              <Button size="sm" icon={<ArrowClockwise size={13} />} disabled={state === 'starting'} onClick={() => servers.restart(config.id)}>
                Restart
              </Button>
            )}
            <Button size="sm" icon={<PencilSimple size={13} />} onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Switch checked={config.enabled} onChange={(enabled) => servers.patch(config.id, { enabled })} ariaLabel={`Use ${config.name} in chats`} />
          </Line>
        </div>
      </section>

      <section>
        <GroupName>What Cloth may do</GroupName>
        <div className="rounded-xl border border-line bg-card px-4">
          {RULE_GROUPS.map((g) => (
            <div key={g.id} role="group" aria-label={g.label} className="border-t border-line py-3 first:border-t-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-ui font-medium text-fg">{g.label}</div>
                  <div className="text-caption text-dim">{g.id === 'read' ? 'Read-only tools such as search and list' : 'Tools that write, edit, post, or delete'}</div>
                </div>
                <Segmented
                  value={rulesOf(config)[g.id]}
                  onChange={(rule) => servers.patch(config.id, withRule(config, g.id, rule))}
                  items={[
                    { value: 'allow', label: 'Allow' },
                    { value: 'ask', label: 'Ask first' },
                    { value: 'off', label: 'Off' }
                  ]}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <GroupName>{`Tools (${tools.length})`}</GroupName>
        <div className="rounded-xl border border-line bg-card px-4">
          {tools.length > 5 && (
            <div className="border-b border-line py-3">
              <Input type="search" aria-label="Filter tools" placeholder="Filter tools" value={toolQuery} onChange={(e) => setToolQuery(e.target.value)} />
            </div>
          )}
          {!tools.length ? (
            <p className="py-3 text-caption text-dim">Tools appear here once {config.name} connects.</p>
          ) : !shownTools.length ? (
            <p className="py-3 text-caption text-dim">No tool matches “{toolQuery.trim()}”.</p>
          ) : (
            shownTools.map((t) => (
              <div key={t.name} className="flex items-start justify-between gap-3 border-t border-line py-2.5 first:border-t-0">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-caption font-medium text-fg" translate="no">
                    {t.name}
                  </div>
                  {t.description && <div className="truncate text-caption text-dim">{t.description.split('\n')[0]}</div>}
                </div>
                <Badge tone={t.readOnly ? 'ok' : 'warn'} pill>
                  {t.readOnly ? 'Read' : 'Write'}
                </Badge>
              </div>
            ))
          )}
        </div>
      </section>

      <section>
        <GroupName>Danger zone</GroupName>
        <div className="rounded-xl border border-line bg-card px-4">
          <Line name={`Remove ${config.name}`} hint="Removes this server entry from mcp.json">
            <Button size="sm" variant="danger" icon={<Trash size={13} />} onClick={() => void remove()}>
              Remove server
            </Button>
          </Line>
        </div>
      </section>
    </div>
  )
}

export function McpAddView() {
  const addTab = useMcpSettings((s) => s.addTab)
  const servers = useExternalServers()
  return <AddServersBody active compact tab={addTab} onTab={(t) => useMcpSettings.setState({ addTab: t })} servers={servers} onAdded={(id) => openMcpServer(id)} />
}

export function McpJsonView() {
  const configs = useApp((s) => s.settings?.mcpClients ?? [])
  const updateSettings = useApp((s) => s.updateSettings)
  const { data: info } = useAsync(() => api.app.info(), [], 'app:info')
  const saved = useMemo(() => mcpAllServersJson(configs), [configs])
  const [text, setText] = useState(saved)
  useSyncEffect(() => {
    setText(saved)
  }, [saved])
  const parsed = useMemo(() => parseMcpConfigDocument(text), [text])
  const dirty = text !== saved
  useSyncEffect(() => {
    if (!dirty) {
      setSettingsLeaveGuard(null)
      return
    }
    setSettingsLeaveGuard(() => confirmAction('You have unsaved changes to mcp.json.', { title: 'Discard changes?', confirmLabel: 'Discard', danger: true }))
    return () => setSettingsLeaveGuard(null)
  }, [dirty])

  const save = async () => {
    if (parsed.error) return
    const next: McpClientConfig[] = mergeMcpJsonConfigs(configs, parsed.entries, newClientId)
    await updateSettings({ mcpClients: next })
    useApp.getState().toast('Saved mcp.json', 'ok')
  }

  return (
    <div className="space-y-4">
      <p className="text-caption text-dim">Edits apply to the mcpServers block saved in ~/.cloth/mcp.json.</p>
      <div className="h-[320px] overflow-hidden rounded-xl border border-line bg-card focus-within:border-crimson-line">
        <Editor value={text} onChange={setText} lang="json" />
      </div>
      {parsed.error && <Problem>{parsed.error}</Problem>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {!isMobile && info && (
            <Button size="sm" icon={<FolderOpen size={13} aria-hidden="true" />} onClick={() => void api.app.openPath(info.configDir)}>
              Open folder
            </Button>
          )}
          <CopyIcon text={text} label="Copy JSON" />
        </div>
        <div className="flex items-center gap-2">
          {dirty && (
            <Button size="sm" variant="ghost" onClick={() => setText(saved)}>
              Undo changes
            </Button>
          )}
          <Button size="sm" variant="primary" disabled={!dirty || !!parsed.error} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </div>
    </div>
  )
}

export function McpConnectView() {
  const connectWhat = useMcpSettings((s) => s.connectWhat)
  const { status, setStatus } = useMcpStatus()
  if (!status) return <p className="py-6 text-ui text-muted">Loading…</p>
  return <ConnectAppBody what={connectWhat} url={status.url} onDone={closeSettingsView} onStatus={setStatus} />
}

export function McpAppView() {
  const appId = useMcpSettings((s) => s.appId)
  const { status, setStatus } = useMcpStatus()
  const app = status?.apps.find((a) => a.id === appId)
  if (!app) return <p className="py-6 text-ui text-muted">That app is no longer connected.</p>
  const name = appName(app.name)
  const setAccess = (can: AppAccess) => void attempt(() => api.mcp.setAppAccess(app.id, can)).then((s) => s && setStatus(s))
  const disconnect = async (target: McpApp) => {
    const label = appName(target.name)
    if (!(await confirmAction(`${label} can’t use Cloth until you connect it again with a new key.`, { title: `Disconnect ${label}?`, confirmLabel: 'Disconnect', danger: true }))) return
    const next = await attempt(() => api.mcp.disconnectApp(target.id))
    if (next) {
      setStatus(next)
      closeSettingsView()
    }
  }
  return (
    <div className="space-y-6">
      {app.withoutKey && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warn/35 bg-warn/10 px-4 py-3 text-caption">
          <span className="min-w-[180px] flex-1 text-fg">{app.hasKey ? 'Key made, but it hasn’t used it yet. It still gets in without one.' : 'It connected before keys existed, so it still gets in without one.'}</span>
          {!isMobile && (
            <Button size="sm" onClick={() => openMcpConnect({ id: app.id, name })}>
              {app.hasKey ? 'Make a new key' : 'Give it a key'}
            </Button>
          )}
        </div>
      )}
      <section>
        <GroupName>{`What ${name} may do`}</GroupName>
        <div className="rounded-xl border border-line bg-card p-4">
          <AccessSwitches can={app.can} onChange={setAccess} disabled={isMobile} />
          {isMobile && <p className="mt-3 text-caption text-dim">Change this in Cloth on your computer.</p>}
        </div>
      </section>
      {!isMobile && (
        <section>
          <GroupName>Danger zone</GroupName>
          <div className="rounded-xl border border-line bg-card px-4">
            <Line name={`Disconnect ${name}`} hint="Revokes this app’s key immediately">
              <Button size="sm" variant="danger" onClick={() => void disconnect(app)}>
                Disconnect {name}
              </Button>
            </Line>
          </div>
        </section>
      )}
    </div>
  )
}

export function McpExposedView() {
  const { status, setStatus } = useMcpStatus()
  if (!status) return <p className="py-6 text-ui text-muted">Loading…</p>
  return (
    <div className="space-y-6">
      <section>
        <GroupName>Endpoint</GroupName>
        <div className="rounded-xl border border-line bg-card px-4">
          <Line
            name={
              <code className="selectable break-all font-mono text-caption text-fg" translate="no">
                {status.url}
              </code>
            }
            hint={status.running ? 'Listening on this computer' : status.error ?? 'Stopped'}
          >
            <CopyIcon text={status.url} label="Copy address" />
            <Button size="sm" icon={<ArrowClockwise size={12} />} onClick={() => void attempt(() => api.mcp.restart()).then((s) => s && setStatus(s))}>
              Restart
            </Button>
          </Line>
        </div>
      </section>
      {ABILITIES.map((ability) => {
        const list = status.tools.filter((t) => t.needs === ability.id)
        if (!list.length) return null
        return (
          <section key={ability.id}>
            <GroupName>{ability.label}</GroupName>
            <div className="flex flex-wrap gap-1.5 rounded-xl border border-line bg-card p-4">
              {list.map((t) => (
                <span key={t.name} title={t.description} translate="no" className="rounded-md bg-elev-2 px-2 py-1 font-mono text-caption text-fg/90">
                  {t.name}
                </span>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

export function McpActivityView() {
  const [filter, setFilter] = useState<ActivityFilter>('all')
  const calls = useMergedCalls()
  const shown = calls.filter((c) => filter === 'all' || c.direction === filter)
  return (
    <div className="space-y-4">
      <Segmented
        value={filter}
        onChange={setFilter}
        items={[
          { value: 'all', label: 'All' },
          { value: 'out', label: 'Cloth’s chats' },
          { value: 'in', label: 'Other apps' }
        ]}
      />
      <div role="log" aria-label="MCP tool calls" className="rounded-xl border border-line bg-card px-4">
        {!shown.length ? (
          <p className="py-5 text-ui text-dim">{filter === 'in' ? 'No app has called Cloth yet.' : filter === 'out' ? 'No chat has used a server’s tools yet.' : 'Nothing yet. When a chat uses a server’s tools, or another app calls Cloth, the calls show here.'}</p>
        ) : (
          shown.map((c, i) => (
            <div key={`${c.at}-${i}`} className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2.5 text-caption first:border-t-0">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className={clsx('h-2 w-2 shrink-0 rounded-full', c.ok ? 'bg-ok' : 'bg-danger')} aria-hidden="true" />
                  <span className="truncate font-mono font-medium text-fg" translate="no">
                    {c.tool}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-dim">
                  {c.direction === 'out' ? `A chat → ${c.peer ?? 'server'}` : `${appName(c.peer ?? 'An app')} → Cloth`} · {clock.format(c.at)}
                  {c.error || preview(c.args, 80) ? ` · ${c.error ?? preview(c.args, 80)}` : ''}
                </div>
              </div>
              <span className={clsx('shrink-0 tabular-nums', c.ok ? 'text-muted' : 'text-danger-hi')}>{c.ok ? duration(c.durationMs) : 'Failed'}</span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

export function McpWaitingView() {
  const waitingToolId = useMcpSettings((s) => s.waitingToolId)
  const { tools, reload } = useCustomTools()
  const tool = tools.find((t) => t.id === waitingToolId && t.waitingFrom)
  if (!tool) return <p className="py-6 text-ui text-muted">That tool is no longer waiting for review.</p>
  const approve = async () => {
    if (await attempt(() => api.tools.approve(tool.id, tool.updatedAt), 'Tool turned on')) {
      void reload()
      closeSettingsView()
    }
  }
  return (
    <div className="space-y-4">
      <p className="text-ui text-muted">{TOOL_KIND_DOES[tool.kind]} Once it’s on, every chat can use it.</p>
      <div className="space-y-3 rounded-xl border border-line bg-card p-4">
        <div>
          <div className="text-caption font-semibold text-muted">{`What ${appName(tool.waitingFrom ?? '')} says it does`}</div>
          <div className="mt-1 text-ui text-fg">{tool.description}</div>
        </div>
        {Object.entries(tool.config)
          .filter(([, v]) => v !== '' && v !== null && v !== undefined)
          .map(([k, v]) => (
            <div key={k}>
              <div className="text-caption font-semibold text-muted">{TOOL_LABELS[k] ?? k}</div>
              <pre className="selectable mt-1 max-h-[200px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-panel p-2.5 font-mono text-caption text-fg" translate="no">
                {typeof v === 'string' ? v : pretty(v)}
              </pre>
            </div>
          ))}
        {tool.params.length > 0 && (
          <div>
            <div className="text-caption font-semibold text-muted">What a chat gives it</div>
            <pre className="selectable mt-1 whitespace-pre-wrap break-words rounded-lg border border-line bg-panel p-2.5 font-mono text-caption text-fg">{tool.params.map((p) => `${p.name}: ${p.description || p.type}`).join('\n')}</pre>
          </div>
        )}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={closeSettingsView}>
          Leave it off
        </Button>
        <Button variant="primary" onClick={() => void approve()}>
          Turn on
        </Button>
      </div>
    </div>
  )
}
