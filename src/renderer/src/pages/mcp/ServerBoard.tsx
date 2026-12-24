import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { MagnifyingGlass, Plug } from '@phosphor-icons/react'
import type { McpClientConfig, McpPreset } from '@shared/types'
import { STATE, aboutOf, type ExternalServers } from './ExternalServers'
import type { AddSeed, AddTab } from './AddServers'
import { attempt } from '@/lib/store'
import { Button } from '@/components/ui'
import { plural } from '@shared/text'

type Group = 'needs' | 'ready' | 'off'

export function stateOf(c: McpClientConfig, servers: ExternalServers): { short: string; tone: 'ok' | 'warn' | 'bad' | 'dim'; group: Group; dot: string } {
  if (!c.enabled) return { short: 'Off', tone: 'dim', group: 'off', dot: 'bg-line-strong' }
  const state = servers.stateOf(c)
  switch (state) {
    case 'ready':
      return { short: 'Running', tone: 'ok', group: 'ready', dot: STATE.ready.dot }
    case 'starting':
      return { short: 'Starting…', tone: 'warn', group: 'ready', dot: STATE.starting.dot }
    case 'auth':
      return { short: 'Needs you to sign in', tone: 'warn', group: 'needs', dot: STATE.auth.dot }
    case 'error':
      return { short: c.transport === 'http' ? 'Couldn’t connect' : 'Couldn’t start', tone: 'bad', group: 'needs', dot: STATE.error.dot }
    default:
      return { short: 'Stopped', tone: 'dim', group: 'ready', dot: STATE.off.dot }
  }
}

export const TONE = { ok: 'text-ok', warn: 'text-warn', bad: 'text-danger-hi', dim: 'text-dim' }

export function toolsOf(c: McpClientConfig, servers: ExternalServers) {
  const st = servers.status.find((s) => s.id === c.id)
  return st?.state === 'ready' ? st.tools : (st?.knownTools ?? [])
}

export function ServerBoard({ servers, onManage, onOpen, onAdded }: { servers: ExternalServers; onManage(id: string): void; onOpen(tab: AddTab, seed?: AddSeed): void; onAdded(id: string): void }) {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const q = query.trim().toLowerCase()
  const order = { needs: 0, ready: 1, off: 2 } as const
  const connected = servers.configs
    .map((c) => ({ c, tools: toolsOf(c, servers), about: aboutOf(c, servers.presets), look: stateOf(c, servers) }))
    .filter((m) => !q || `${m.c.name} ${m.about} ${m.tools.map((t) => t.name).join(' ')}`.toLowerCase().includes(q))
    .sort((a, b) => order[a.look.group] - order[b.look.group])
  const matching = servers.unused.filter((p) => !q || `${p.name} ${p.about ?? ''}`.toLowerCase().includes(q))
  const suggested = q ? matching : matching.slice(0, 4)

  const add = async (p: McpPreset) => {
    if (p.needsToken) return onOpen('registry', { preset: p.name })
    const { about: _a, needsToken: _n, tokenQuery: _t, ...config } = p
    setBusy(p.name)
    const id = await attempt(() => servers.add({ ...config, enabled: true }))
    setBusy(null)
    if (id) onAdded(id)
  }

  return (
    <section aria-labelledby="mcp-servers" className="grid content-start gap-3 rounded-xl border border-line bg-elev p-4">
      <div className="grid gap-1.5">
        <h2 id="mcp-servers" className="text-section font-semibold">
          Let Cloth use other apps
        </h2>
        <p className="text-ui text-muted">Connect an app and chats can read issues, drive a browser or query a database.</p>
      </div>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          onOpen('registry', { query: query.trim() })
        }}
      >
        <label className="flex h-9 items-center gap-2 rounded-md border border-line-strong bg-panel px-2.5 focus-within:border-crimson-line">
          <MagnifyingGlass size={14} className="shrink-0 text-dim" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search, for example GitHub, Postgres or browser"
            aria-label="Search connections"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-ui text-fg placeholder:text-dim focus:outline-none"
          />
        </label>
      </form>
      {connected.length + suggested.length > 0 && (
        <ul className="divide-y divide-line border-y border-line">
          {connected.map((m) => (
            <Row key={m.c.id} name={m.c.name} about={aboutLine(m)} dot={m.look.dot} tone={m.look.group === 'needs' ? TONE[m.look.tone] : 'text-muted'}>
              <Button size="sm" data-focus-key={m.c.id} aria-label={`Manage ${m.c.name}`} onClick={() => onManage(m.c.id)}>
                Manage
              </Button>
            </Row>
          ))}
          {suggested.map((p) => (
            <Row key={p.name} name={p.name} about={p.about ?? ''} tone="text-muted">
              <Button size="sm" loading={busy === p.name} disabled={!!busy} aria-label={`Add ${p.name}`} onClick={() => void add(p)}>
                Add
              </Button>
            </Row>
          ))}
        </ul>
      )}
      {q && (
        <div className="flex flex-wrap items-center gap-2 text-ui text-muted">
          {!connected.length && !suggested.length && <span>Nothing here matches “{query.trim()}”.</span>}
          <Button size="sm" onClick={() => onOpen('registry', { query: query.trim() })}>
            Search the MCP registry
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ui text-muted">
        <span>Already use Claude Code, Cursor or VS Code?</span>
        <LinkButton onClick={() => onOpen('import')}>Import from them</LinkButton>
        <LinkButton onClick={() => onOpen('new')}>Paste a config</LinkButton>
      </div>
    </section>
  )
}

type Match = { c: McpClientConfig; tools: { name: string }[]; about: string; look: ReturnType<typeof stateOf> }

function aboutLine({ c, tools, look, about }: Match): string {
  if (look.tone !== 'ok') return `${look.short}. ${about}`
  return tools.length ? `Connected. ${plural(tools.length, 'tool')}, used when a chat needs ${tools.length === 1 ? 'it' : 'them'}` : `Connected. ${c.name} has no tools`
}

function Row({ name, about, dot, tone, children }: { name: string; about: string; dot?: string; tone: string; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-3">
      <Plug size={16} className="shrink-0 text-muted" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-ui font-semibold" translate="no">
          {name}
        </div>
        <div className={clsx('line-clamp-2 text-caption', tone)}>{about}</div>
      </div>
      {dot && <span className={clsx('h-2 w-2 shrink-0 rounded-full', dot)} aria-hidden="true" />}
      {children}
    </li>
  )
}

function LinkButton({ onClick, children }: { onClick(): void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded font-medium text-crimson-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
      {children}
    </button>
  )
}
