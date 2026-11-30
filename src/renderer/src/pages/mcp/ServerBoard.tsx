import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { LayoutGrid, List, Plus, Search, X } from 'lucide-react'
import type { McpClientConfig } from '@shared/types'
import { STATE, aboutOf, type ExternalServers } from './ExternalServers'
import { ServerDrawer } from './ServerDrawer'

type Group = 'needs' | 'ready' | 'off'
type Filter = 'all' | Group
type View = 'cards' | 'list'

const VIEW_KEY = 'cloth.mcp.view'
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** What a server is doing, in a few words, and which section it belongs in. */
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
      return { short: 'Starts when used', tone: 'dim', group: 'ready', dot: 'bg-info' }
  }
}

export const TONE = { ok: 'text-ok', warn: 'text-warn', bad: 'text-danger-hi', dim: 'text-dim' }

export function toolsOf(c: McpClientConfig, servers: ExternalServers) {
  const st = servers.status.find((s) => s.id === c.id)
  return st?.state === 'ready' ? st.tools : (st?.knownTools ?? [])
}

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'cards'
  } catch {
    return 'cards'
  }
}

/**
 * Every server Cloth uses, as cards (or a dense list), in sections: the ones that need the user first, then
 * the ready ones, then the ones turned off. One search finds servers by name or description and by their
 * tools. A server's details open in a drawer beside them, so the rest stay in view.
 */
export function ServerBoard({ servers, selected, onSelect, onAdd, top }: { servers: ExternalServers; selected: string | null; onSelect(id: string | null): void; onAdd(): void; top?: ReactNode }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [view, setViewState] = useState<View>(readView)
  const setView = (v: View) => {
    setViewState(v)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      /* not kept */
    }
  }
  const q = query.trim().toLowerCase()
  const matches = useMemo(
    () =>
      servers.configs
        .map((c) => {
          const tools = toolsOf(c, servers)
          const hits = q ? tools.filter((t) => t.name.toLowerCase().includes(q)).map((t) => t.name) : []
          const about = aboutOf(c, servers.presets)
          const ok = !q || c.name.toLowerCase().includes(q) || about.toLowerCase().includes(q) || hits.length > 0
          return ok ? { c, tools, hits, about, look: stateOf(c, servers) } : null
        })
        .filter((m): m is NonNullable<typeof m> => !!m),
    [servers, q]
  )
  const count = (f: Filter) => matches.filter((m) => f === 'all' || m.look.group === f).length
  const shown = matches.filter((m) => filter === 'all' || m.look.group === filter)
  const sections = (
    [
      ['needs', 'Needs you'],
      ['ready', 'Ready'],
      ['off', 'Off']
    ] as const
  )
    .map(([g, title]) => ({ g, title, items: shown.filter((m) => m.look.group === g) }))
    .filter((s) => s.items.length)
  const open = selected ? servers.configs.find((c) => c.id === selected) : undefined
  // A server that was removed closes its drawer.
  useEffect(() => {
    if (selected && !open && servers.configs.length) onSelect(null)
  }, [selected, open, servers.configs.length, onSelect])
  // Esc closes the drawer, unless a dialog is open over it.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"][aria-modal="true"]') && !e.defaultPrevented) onSelect(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onSelect])
  const searchRef = useRef<HTMLInputElement>(null)
  const pick = (id: string) => onSelect(id === selected ? null : id)

  return (
    <div className="flex min-h-0 flex-1 gap-4">
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto pb-6 pr-1">
        <div className="grid gap-4">
          {top}
          {servers.configs.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <label className="flex h-8 min-w-[180px] max-w-[300px] flex-1 items-center gap-2 rounded-md border border-line bg-panel px-2.5 focus-within:border-crimson-line">
                <Search size={14} className="shrink-0 text-dim" aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && query) {
                      e.preventDefault()
                      setQuery('')
                    }
                  }}
                  placeholder="Find a server or a tool…"
                  aria-label="Find a server or a tool"
                  autoComplete="off"
                  spellCheck={false}
                  className="min-w-0 flex-1 bg-transparent text-ui text-fg placeholder:text-dim focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                />
                {query && (
                  <button type="button" onClick={() => (setQuery(''), searchRef.current?.focus())} aria-label="Clear the search" className="flex h-5 w-5 items-center justify-center rounded text-dim hover:text-fg">
                    <X size={12} />
                  </button>
                )}
              </label>
              <div role="group" aria-label="Show" className="flex flex-wrap gap-0.5">
                {(
                  [
                    ['all', 'All'],
                    ['needs', 'Needs you'],
                    ['ready', 'Ready'],
                    ['off', 'Off']
                  ] as const
                ).map(([f, label]) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                    className={clsx(
                      'h-8 rounded-md px-2.5 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                      filter === f ? 'bg-elev-2 text-fg shadow-[inset_0_0_0_1px_var(--color-line-strong)]' : 'text-muted hover:text-fg'
                    )}
                  >
                    {label} <span className="font-normal tabular-nums text-dim">{count(f)}</span>
                  </button>
                ))}
              </div>
              <span className="flex-1" />
              <div role="group" aria-label="View" className="inline-flex rounded-md border border-line bg-panel p-0.5">
                {(
                  [
                    ['cards', 'Cards', LayoutGrid],
                    ['list', 'List', List]
                  ] as const
                ).map(([v, label, Icon]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={view === v}
                    onClick={() => setView(v)}
                    className={clsx('flex h-7 items-center gap-1.5 rounded px-2.5 text-caption font-medium transition-colors', view === v ? 'bg-elev-2 text-fg shadow-sm' : 'text-dim hover:text-muted')}
                  >
                    <Icon size={13} aria-hidden="true" />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {sections.map((s) => (
            <section key={s.g} aria-labelledby={`mcp-sec-${s.g}`} className="grid gap-2">
              <h2 id={`mcp-sec-${s.g}`} className="px-0.5 text-ui font-semibold text-muted">
                {s.title} <span className="font-normal tabular-nums text-dim">{s.items.length}</span>
              </h2>
              {view === 'cards' ? (
                <ul className={clsx('grid gap-2.5', open ? 'grid-cols-[repeat(auto-fill,minmax(230px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(250px,1fr))]')}>
                  {s.items.map((m) => (
                    <li key={m.c.id} className="grid">
                      <ServerCard m={m} selected={m.c.id === selected} onPick={() => pick(m.c.id)} />
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="divide-y divide-line overflow-hidden rounded-[12px] border border-line bg-elev">
                  {s.items.map((m) => (
                    <li key={m.c.id}>
                      <ServerLine m={m} selected={m.c.id === selected} onPick={() => pick(m.c.id)} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}

          {q && !matches.length && <p className="px-0.5 text-ui text-dim">No server or tool matches “{query.trim()}”.</p>}
          {!q && matches.length > 0 && !shown.length && <p className="px-0.5 text-ui text-dim">No server is in “{filter === 'needs' ? 'Needs you' : filter === 'ready' ? 'Ready' : 'Off'}”.</p>}

          {/* With no servers yet, the board's only content is a way to add one. */}
          {servers.configs.length === 0 && (
            <button
              onClick={onAdd}
              className="flex w-full items-center justify-center gap-1.5 rounded-[12px] border border-dashed border-line-strong px-4 py-3.5 text-ui font-semibold text-muted transition-colors hover:border-muted/50 hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              <Plus size={14} aria-hidden="true" /> Add an MCP server
            </button>
          )}
        </div>
      </div>

      {open && (
        <aside
          aria-label={open.name}
          className="flex w-[440px] shrink-0 flex-col overflow-hidden rounded-[14px] border border-line-strong bg-elev shadow-[-12px_0_32px_rgb(0_0_0/0.35)] max-[960px]:absolute max-[960px]:inset-y-3 max-[960px]:right-3 max-[960px]:z-20 max-[960px]:w-[min(440px,calc(100%-24px))] mb-6"
        >
          <ServerDrawer key={open.id} config={open} servers={servers} onClose={() => onSelect(null)} />
        </aside>
      )}
    </div>
  )
}

type Match = { c: McpClientConfig; tools: { name: string }[]; hits: string[]; about: string; look: ReturnType<typeof stateOf> }

function ServerCard({ m, selected, onPick }: { m: Match; selected: boolean; onPick(): void }) {
  const { c, look } = m
  return (
    <button
      type="button"
      data-focus-key={c.id}
      onClick={onPick}
      aria-pressed={selected}
      aria-label={`${c.name}: ${look.short}`}
      className={clsx(
        'flex min-w-0 flex-col items-start gap-2 rounded-[12px] border px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
        selected ? 'border-crimson bg-crimson-soft' : 'border-line bg-elev hover:border-line-strong hover:bg-elev-2',
        !c.enabled && !selected && 'opacity-70'
      )}
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <span className={clsx('h-2 w-2 shrink-0 rounded-full', look.dot)} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-ui font-semibold" translate="no">
          {c.name}
        </span>
        <span className="shrink-0 text-caption text-dim">{c.transport === 'http' ? 'Web' : 'Local'}</span>
      </span>
      <span className="line-clamp-2 min-h-[2.6em] text-caption leading-snug text-muted">{m.about}</span>
      <span className="flex w-full items-center gap-2 text-caption">
        <span className={clsx('truncate', TONE[look.tone])}>{look.short}</span>
        <span className="flex-1" />
        {m.tools.length > 0 && <span className="shrink-0 tabular-nums text-dim">{plural(m.tools.length, 'tool')}</span>}
      </span>
      {m.hits.length > 0 && (
        <span className="flex w-full flex-wrap gap-1">
          {m.hits.slice(0, 4).map((h) => (
            <span key={h} className="max-w-full truncate rounded-md bg-elev-2 px-1.5 py-px font-mono text-micro text-fg/90" translate="no">
              {h}
            </span>
          ))}
          {m.hits.length > 4 && <span className="px-1 text-micro text-dim">+{m.hits.length - 4}</span>}
        </span>
      )}
    </button>
  )
}

function ServerLine({ m, selected, onPick }: { m: Match; selected: boolean; onPick(): void }) {
  const { c, look } = m
  return (
    <button
      type="button"
      data-focus-key={c.id}
      onClick={onPick}
      aria-pressed={selected}
      className={clsx(
        'grid w-full grid-cols-[10px_minmax(0,160px)_minmax(0,1fr)_minmax(0,150px)_70px] items-center gap-3 px-3.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line max-[720px]:grid-cols-[10px_minmax(0,1fr)_auto]',
        selected ? 'bg-elev-2' : 'hover:bg-elev-2/60',
        !c.enabled && 'opacity-70'
      )}
    >
      <span className={clsx('h-2 w-2 rounded-full', look.dot)} aria-hidden="true" />
      <span className="truncate text-ui font-semibold" translate="no">
        {c.name}
        {m.hits.length > 0 && <span className="ml-2 font-mono text-micro font-normal text-dim">{m.hits.slice(0, 2).join(', ')}</span>}
      </span>
      <span className="truncate text-caption text-muted max-[720px]:hidden">{m.about}</span>
      <span className={clsx('truncate text-caption', TONE[look.tone])}>{look.short}</span>
      <span className="text-right text-caption tabular-nums text-dim max-[720px]:hidden">{m.tools.length ? plural(m.tools.length, 'tool') : ''}</span>
    </button>
  )
}
