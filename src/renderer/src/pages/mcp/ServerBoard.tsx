import { useEffect, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { MagnifyingGlass, X } from '@phosphor-icons/react'
import type { McpClientConfig } from '@shared/types'
import { STATE, aboutOf, type ExternalServers } from './ExternalServers'
import { ServerDrawer } from './ServerDrawer'

type Group = 'needs' | 'ready' | 'off'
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

/**
 * Layout C's servers view: on the left, whether other apps can use Cloth (`top`) above a list of every server
 * Cloth's chats use, the ones that need the user first; on the right, always, the details of the picked server
 * (the first one until the user picks). One search finds servers by name or description and by their tools.
 */
export function ServerBoard({ servers, selected, onSelect, top }: { servers: ExternalServers; selected: string | null; onSelect(id: string | null): void; top?: ReactNode }) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const order = { needs: 0, ready: 1, off: 2 } as const
  const all = servers.configs
    .map((c) => ({ c, tools: toolsOf(c, servers), about: aboutOf(c, servers.presets), look: stateOf(c, servers) }))
    .sort((a, b) => order[a.look.group] - order[b.look.group])
  const shown = all
    .map((m) => ({ ...m, hits: q ? m.tools.filter((t) => t.name.toLowerCase().includes(q)).map((t) => t.name) : [] }))
    .filter((m) => !q || m.c.name.toLowerCase().includes(q) || m.about.toLowerCase().includes(q) || m.hits.length > 0)
  // The sidebar always shows a server: the picked one, else the first in the list.
  const open = (selected ? servers.configs.find((c) => c.id === selected) : undefined) ?? all[0]?.c
  // A server that was removed lets the sidebar fall back to the first one.
  useEffect(() => {
    if (selected && !servers.configs.some((c) => c.id === selected)) onSelect(null)
  }, [selected, servers.configs, onSelect])
  const searchRef = useRef<HTMLInputElement>(null)

  return (
    <div className="flex min-h-0 flex-1 gap-4 max-[960px]:flex-col max-[960px]:overflow-y-auto">
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto pb-6 pr-1 max-[960px]:flex-none max-[960px]:overflow-visible max-[960px]:pb-0">
        <div className="grid gap-4">
          {top}
          <section aria-labelledby="mcp-servers" className="overflow-hidden rounded-[12px] border border-line bg-elev">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5">
              <h2 id="mcp-servers" className="text-ui font-semibold">
                Servers Cloth’s chats use <span className="font-normal tabular-nums text-dim">{all.length}</span>
              </h2>
              <span className="flex-1" />
              <label className="flex h-8 w-[240px] max-w-full items-center gap-2 rounded-md border border-line bg-panel px-2.5 focus-within:border-crimson-line">
                <MagnifyingGlass size={14} className="shrink-0 text-dim" aria-hidden="true" />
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
            </div>
            <ul className="divide-y divide-line">
              {shown.map((m) => (
                <li key={m.c.id}>
                  <ServerLine m={m} selected={m.c.id === open?.id} onPick={() => onSelect(m.c.id)} />
                </li>
              ))}
            </ul>
            {q && !shown.length && <p className="px-4 py-4 text-ui text-dim">No server or tool matches “{query.trim()}”.</p>}
          </section>
        </div>
      </div>

      {open && (
        <aside aria-label={open.name} className="mb-6 flex w-[420px] shrink-0 flex-col overflow-hidden rounded-[14px] border border-line bg-elev max-[960px]:w-full max-[960px]:flex-none">
          <ServerDrawer key={open.id} config={open} servers={servers} />
        </aside>
      )}
    </div>
  )
}

type Match = { c: McpClientConfig; tools: { name: string }[]; hits: string[]; about: string; look: ReturnType<typeof stateOf> }

/** One server as a row: dot, name and what it does, Local or Web, its state, and how many tools it gives. */
function ServerLine({ m, selected, onPick }: { m: Match; selected: boolean; onPick(): void }) {
  const { c, look } = m
  return (
    <button
      type="button"
      data-focus-key={c.id}
      onClick={onPick}
      aria-current={selected ? 'true' : undefined}
      aria-label={`${c.name}: ${look.short}`}
      className={clsx(
        'grid w-full grid-cols-[10px_minmax(0,1fr)_48px_minmax(0,150px)_64px] items-center gap-3 px-4 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line max-[720px]:grid-cols-[10px_minmax(0,1fr)_auto]',
        selected ? 'bg-elev-2 shadow-[inset_2px_0_0_var(--color-crimson)]' : 'hover:bg-elev-2/60'
      )}
    >
      <span className={clsx('h-2 w-2 rounded-full', look.dot)} aria-hidden="true" />
      <span className={clsx('min-w-0', !c.enabled && 'opacity-70')}>
        <span className="block truncate text-ui font-semibold" translate="no">
          {c.name}
          {m.hits.length > 0 && <span className="ml-2 font-mono text-micro font-normal text-dim">{m.hits.slice(0, 2).join(', ')}</span>}
        </span>
        <span className="block truncate text-caption text-muted">{m.about}</span>
      </span>
      <span className="text-caption text-dim max-[720px]:hidden">{c.transport === 'http' ? 'Web' : 'Local'}</span>
      <span className={clsx('truncate text-caption', TONE[look.tone])}>{look.short}</span>
      <span className="text-right text-caption tabular-nums text-dim max-[720px]:hidden">{m.tools.length ? plural(m.tools.length, 'tool') : ''}</span>
    </button>
  )
}
