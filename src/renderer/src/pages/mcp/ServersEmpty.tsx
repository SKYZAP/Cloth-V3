import { useState, type ReactNode } from 'react'
import { MagnifyingGlass, Plus } from '@phosphor-icons/react'
import type { McpPreset } from '@shared/types'
import { attempt } from '@/lib/store'
import { Button } from '@/components/ui'
import type { ExternalServers } from './ExternalServers'
import type { AddSeed, AddTab } from './AddServers'

/**
 * The MCP page before any server is added: what a server is for, a search of the MCP registry, the servers
 * people add first (one click each), and the ways to bring over servers set up elsewhere. Whether other apps
 * can use Cloth (`side`) sits beside it.
 */
export function ServersEmpty({ servers, onOpen, onAdded, side }: { servers: ExternalServers; onOpen(tab: AddTab, seed?: AddSeed): void; onAdded(id: string): void; side: ReactNode }) {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const first = servers.unused.slice(0, 6)

  const add = async (p: McpPreset) => {
    // A server that needs a token opens in the registry, where its token is pasted.
    if (p.needsToken) return onOpen('registry', { preset: p.name })
    const { about: _a, needsToken: _n, tokenQuery: _t, ...config } = p
    setBusy(p.name)
    const id = await attempt(() => servers.add({ ...config, enabled: true }))
    setBusy(null)
    if (id) onAdded(id)
  }

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_360px] items-start gap-4 overflow-y-auto pb-6 max-[960px]:grid-cols-[minmax(0,1fr)]">
      <section aria-labelledby="mcp-empty" className="grid gap-5 rounded-[12px] border border-line bg-elev p-6 mobile:p-4">
        <div className="grid max-w-[62ch] gap-1.5">
          <h2 id="mcp-empty" className="text-title font-semibold">
            Give Cloth’s chats more tools
          </h2>
          <p className="text-ui text-muted">An MCP server lets a chat work in another app: read issues, drive a browser, query a database. Add one and its tools show up in every chat.</p>
        </div>

        <form
          role="search"
          className="flex max-w-[560px] items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            onOpen('registry', { query: query.trim() })
          }}
        >
          <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-line bg-panel px-2.5 focus-within:border-crimson-line">
            <MagnifyingGlass size={14} className="shrink-0 text-dim" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the MCP registry, e.g. github, postgres, browser…"
              aria-label="Search the MCP registry"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-ui text-fg placeholder:text-dim focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
          </label>
          <Button type="submit">Search</Button>
        </form>

        {first.length > 0 && (
          <div className="grid gap-2">
            <h3 className="text-ui font-semibold">Often added first</h3>
            <ul className="grid grid-cols-2 gap-2 max-[720px]:grid-cols-1">
              {first.map((p) => (
                <li key={p.name} className="flex items-center gap-3 rounded-[10px] border border-line bg-panel px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-ui font-semibold" translate="no">
                      {p.name}
                    </div>
                    {p.about && <div className="line-clamp-2 text-caption leading-snug text-muted">{p.about}</div>}
                  </div>
                  <Button size="sm" icon={<Plus size={12} />} loading={busy === p.name} disabled={!!busy && busy !== p.name} onClick={() => void add(p)} aria-label={`Add ${p.name}`}>
                    Add
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid gap-2 border-t border-line pt-4">
          <h3 className="text-ui font-semibold">Already set up elsewhere?</h3>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => onOpen('import')}>Import from Claude Code, Cursor or VS Code</Button>
            <Button variant="ghost" onClick={() => onOpen('new')}>
              Paste a config
            </Button>
          </div>
        </div>
      </section>
      {side}
    </div>
  )
}
