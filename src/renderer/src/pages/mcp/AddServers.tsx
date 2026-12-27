import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { ArrowSquareOut, Check, MagnifyingGlass } from '@phosphor-icons/react'
import type { CustomToolKind, McpClientConfig, McpPreset } from '@shared/types'
import type { ImportSource, ImportSourceId } from '@shared/onboarding'
import { fillWay, type McpRegistryServer } from '@shared/mcp-registry'
import { detectServers } from '@shared/mcp-config'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Empty, Input, ListItem, Modal, Spinner, Tabs, Textarea } from '@/components/ui'
import type { ExternalServers } from './ExternalServers'
import { KINDS } from './ToolMaker'
import { GuidedServerForm } from './GuidedServerForm'

export type AddTab = 'registry' | 'import' | 'new' | 'tool'

type NewServer = Omit<McpClientConfig, 'id'>
const fresh = (c: Pick<McpClientConfig, 'name' | 'transport' | 'command' | 'args' | 'env' | 'url' | 'headers' | 'oauth'>): NewServer => ({ ...c, enabled: true, defaultOn: false, approval: 'ask' })

function freeName(want: string, taken: string[]): string {
  const base = want.slice(0, 29) || 'server'
  if (!taken.includes(base)) return base
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`
}

export function AddServers({ open, tab, onTab, onClose, servers, onAdded, onMakeTool }: { open: boolean; tab: AddTab; onTab(t: AddTab): void; onClose(): void; servers: ExternalServers; onAdded(id: string): void; onMakeTool(kind: CustomToolKind): void }) {
  return (
    <Modal open={open} onClose={onClose} title="Add extension" width={900}>
      <AddServersBody active={open} tab={tab} onTab={onTab} servers={servers} onAdded={onAdded} onMakeTool={onMakeTool} />
    </Modal>
  )
}

export function AddServersBody({ active, tab, onTab, servers, onAdded, onMakeTool, compact }: { active: boolean; tab: AddTab; onTab(t: AddTab): void; servers: ExternalServers; onAdded(id: string): void; onMakeTool?(kind: CustomToolKind): void; compact?: boolean }) {
  const [importable, setImportable] = useState<ImportItem[] | null>(null)
  useEffect(() => {
    if (active) void api.onboarding.importSources().then((s) => setImportable(importItems(s)), () => setImportable([]))
  }, [active])
  const waiting = importable?.filter((i) => !i.imported).length ?? 0
  const items: { value: AddTab; label: React.ReactNode }[] = [
    { value: 'registry', label: 'Find an app' },
    { value: 'import', label: <span className="flex items-center gap-1.5">Import{waiting > 0 && <span className="font-normal tabular-nums text-dim">{waiting}</span>}</span> },
    { value: 'new', label: 'Paste a config' },
    ...(onMakeTool ? [{ value: 'tool' as const, label: 'Make a tool' }] : [])
  ]
  const current = !onMakeTool && tab === 'tool' ? 'registry' : tab
  return (
    <>
      <Tabs className={compact ? 'mb-4' : '-mx-4 -mt-4 mb-4 px-3'} value={current} onChange={onTab} items={items} />
      {current === 'registry' && <Registry servers={servers} onAdded={onAdded} compact={compact} />}
      {current === 'import' && <Import items={importable} servers={servers} onAdded={onAdded} compact={compact} />}
      {current === 'new' && <NewServerTab servers={servers} onAdded={onAdded} compact={compact} />}
      {current === 'tool' && onMakeTool && <ToolKinds onPick={onMakeTool} />}
    </>
  )
}

function ToolKinds({ onPick }: { onPick(kind: CustomToolKind): void }) {
  return (
    <div className="grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
      {(Object.keys(KINDS) as CustomToolKind[]).map((k) => {
        const { icon: Glyph, label, blurb } = KINDS[k]
        return (
          <button key={k} type="button" onClick={() => onPick(k)} className="flex gap-3 rounded-[12px] border border-line bg-elev p-4 text-left outline-none hover:border-line-strong hover:bg-elev-2 focus-visible:ring-2 focus-visible:ring-crimson-line">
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

const TOPICS = ['github', 'postgres', 'browser', 'filesystem', 'sentry', 'notion', 'slack', 'docker']

type Chosen = { kind: 'preset'; name: string } | { kind: 'registry'; id: string }

function Registry({ servers, onAdded, compact }: { servers: ExternalServers; onAdded(id: string): void; compact?: boolean }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<McpRegistryServer[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pick, setPick] = useState<Chosen | null>(servers.unused[0] ? { kind: 'preset', name: servers.unused[0].name } : null)

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setResults(null)
      setError(null)
      setSearching(false)
      return
    }
    setSearching(true)
    let live = true
    const t = setTimeout(() => {
      api.mcp
        .registrySearch(q)
        .then((r) => {
          if (!live) return
          setResults(r)
          setError(null)
          setPick((p) => (p?.kind === 'registry' && r.some((x) => x.id === p.id) ? p : r[0] ? { kind: 'registry', id: r[0].id } : null))
        })
        .catch((err) => live && setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)))
        .finally(() => live && setSearching(false))
    }, 300)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [query])

  const preset = pick?.kind === 'preset' ? servers.unused.find((p) => p.name === pick.name) : undefined
  const entry = pick?.kind === 'registry' ? results?.find((r) => r.id === pick.id) : undefined
  const added = (r: McpRegistryServer) => servers.configs.some((c) => r.ways.some((w) => (w.config.url && c.url === w.config.url) || (w.config.transport === 'stdio' && c.command === w.config.command && c.args.join(' ') === (w.config.args ?? []).filter((a) => !a.includes('{')).join(' '))))

  return (
    <div className={clsx('grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-4 max-[760px]:grid-cols-1', compact ? 'min-h-[340px]' : 'h-[min(540px,62vh)]')}>
      <div className="flex min-h-0 flex-col gap-2">
        <div className="relative">
          <MagnifyingGlass size={13} className="absolute left-2.5 top-2.5 text-dim" aria-hidden="true" />
          <Input autoFocus aria-label="Search the MCP registry" className="pl-7" placeholder="Search the MCP registry, e.g. github, postgres, browser…" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} autoComplete="off" />
          {searching && <Spinner size={13} className="absolute right-2.5 top-2.5" />}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {error && <div className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">{error}</div>}
          {!results && !error && (
            <>
              {servers.unused.length > 0 && (
                <div className="grid gap-0.5 pb-3">
                  <div className="px-1 pb-1 text-caption font-medium text-muted">Ready to add</div>
                  {servers.unused.map((p) => (
                    <ListItem key={p.name} active={preset?.name === p.name} onClick={() => setPick({ kind: 'preset', name: p.name })}>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-ui font-semibold text-fg" translate="no">
                          {p.name}
                        </div>
                        {p.about && <div className="truncate text-caption text-dim">{p.about}</div>}
                      </div>
                      <span className="shrink-0 text-caption text-dim">{p.transport === 'http' ? 'On the web' : 'Local'}</span>
                    </ListItem>
                  ))}
                </div>
              )}
              <div className="px-1 pb-2 text-caption text-dim">Servers published to the official MCP registry. Try:</div>
              <div className="flex flex-wrap gap-1.5 px-1">
                {TOPICS.map((t) => (
                  <button key={t} onClick={() => setQuery(t)} className="rounded-full border border-line px-2.5 py-1 text-caption text-muted hover:border-crimson-line hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
                    {t}
                  </button>
                ))}
              </div>
            </>
          )}
          {results && !results.length && <p className="p-2 text-caption text-dim">Nothing in the registry matches “{query.trim()}”. If you have its command or address, paste it under Paste a config.</p>}
          {results?.map((r) => {
            const web = r.ways.some((w) => w.config.transport === 'http')
            const local = r.ways.some((w) => w.config.transport !== 'http')
            return (
              <ListItem key={r.id} active={entry?.id === r.id} onClick={() => setPick({ kind: 'registry', id: r.id })}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-ui font-semibold text-fg">{r.title}</span>
                    {added(r) && <span className="shrink-0 text-caption text-ok">Added</span>}
                  </div>
                  <div className="truncate font-mono text-micro text-dim" translate="no">
                    {r.id}
                  </div>
                </div>
                <span className="shrink-0 text-caption text-dim">{web && local ? 'Web or local' : web ? 'On the web' : 'Local'}</span>
              </ListItem>
            )
          })}
        </div>
      </div>

      <div className="flex min-h-0 flex-col overflow-hidden rounded-card border border-line bg-bg max-[760px]:hidden">
        {preset ? (
          <PresetPreview key={preset.name} preset={preset} servers={servers} onAdded={onAdded} />
        ) : entry ? (
          <RegistryPreview key={entry.id} entry={entry} added={added(entry)} servers={servers} onAdded={onAdded} />
        ) : (
          <Empty title="MCP registry">Search the official registry of MCP servers, pick one to see how it runs and what it needs, then add it.</Empty>
        )}
      </div>
    </div>
  )
}

function RegistryPreview({ entry, added, servers, onAdded }: { entry: McpRegistryServer; added: boolean; servers: ExternalServers; onAdded(id: string): void }) {
  const [wayIndex, setWayIndex] = useState(0)
  const [values, setValues] = useState<Record<string, string>>({})
  const [name, setName] = useState(() => freeName(entry.suggestedName, servers.configs.map((c) => c.name)))
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const way = entry.ways[Math.min(wayIndex, entry.ways.length - 1)]
  const nameProblem = !/^[a-zA-Z0-9_-]{1,32}$/.test(name) ? 'Names use up to 32 letters, digits, - or _.' : servers.configs.some((c) => c.name === name) ? `There’s already a server called “${name}”.` : null
  const add = async () => {
    const filled = fillWay(way, values)
    const why = nameProblem ?? filled.missing
    if (why) return setProblem(why)
    setBusy(true)
    const id = await attempt(() => servers.add(fresh({ name, ...filled.config })))
    setBusy(false)
    if (id) onAdded(id)
  }
  const signIn = way.config.transport === 'http' && !way.inputs.some((i) => i.required)
  return (
    <>
      <div className="flex items-start gap-3 border-b border-line p-4">
        <div className="min-w-0 flex-1">
          <div className="text-body font-semibold">{entry.title}</div>
          {entry.description && <p className="mt-1 text-ui leading-relaxed text-muted">{entry.description}</p>}
          {(entry.repo || entry.website) && (
            <button onClick={() => void api.app.openExternal((entry.repo || entry.website)!)} className="mt-1.5 flex max-w-full items-center gap-1 font-mono text-caption text-dim hover:text-fg" title={entry.repo || entry.website}>
              <ArrowSquareOut size={11} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{(entry.repo || entry.website)!.replace(/^https?:\/\//, '')}</span>
            </button>
          )}
        </div>
        {added ? (
          <span className="flex h-8 shrink-0 items-center gap-1 text-ui text-ok">
            <Check size={14} aria-hidden="true" /> Added
          </span>
        ) : (
          <Button variant="primary" loading={busy} onClick={() => void add()}>
            Add {entry.title.length > 18 ? 'server' : entry.title}
          </Button>
        )}
      </div>
      <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto p-4">
        {entry.ways.length > 1 && (
          <fieldset className="grid gap-1.5">
            <legend className="mb-2 text-ui font-semibold">How it runs</legend>
            {entry.ways.map((w, i) => (
              <label key={i} className={clsx('flex cursor-default items-start gap-2.5 rounded-lg border px-3 py-2.5', w === way ? 'border-line-strong bg-elev' : 'border-line hover:bg-elev')}>
                <input type="radio" name="way" checked={w === way} onChange={() => setWayIndex(i)} className="mt-0.5 accent-[var(--color-crimson)]" />
                <span className="grid min-w-0 gap-0.5">
                  <span className="text-ui">{w.label}</span>
                  <code className="break-all font-mono text-caption text-dim" translate="no">
                    {w.where}
                  </code>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {entry.ways.length === 1 && (
          <div className="grid gap-1">
            <div className="text-ui font-semibold">{way.label}</div>
            <code className="break-all font-mono text-caption text-dim" translate="no">
              {way.where}
            </code>
          </div>
        )}
        {way.inputs.length > 0 && (
          <div className="grid gap-3">
            <div className="text-ui font-semibold">It needs</div>
            {way.inputs.map((i) => (
              <label key={i.key} className="grid gap-1.5">
                <span className="text-caption">
                  <span className="font-mono text-fg" translate="no">
                    {i.label}
                  </span>{' '}
                  <span className="text-dim">
                    {i.kind === 'env' ? 'environment variable' : i.kind === 'header' ? 'header' : i.kind === 'address' ? 'part of the address' : 'argument'}
                    {i.required ? '' : ', optional'}
                  </span>
                </span>
                <Input type={i.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false} placeholder={i.default ?? ''} value={values[i.key] ?? ''} onChange={(e) => (setValues({ ...values, [i.key]: e.target.value }), setProblem(null))} />
                {(i.description || i.secret) && <span className="text-caption text-dim">{[i.description.trim().replace(/([^.!?])$/, '$1.'), i.secret ? 'Saved encrypted.' : ''].filter(Boolean).join(' ')}</span>}
              </label>
            ))}
          </div>
        )}
        {signIn && way.inputs.length === 0 && <p className="text-ui text-muted">Nothing to fill in. If it needs a sign-in, Cloth opens its sign-in page when it connects.</p>}
        <label className="grid gap-1.5">
          <span className="text-caption text-muted">Name in Cloth (its tools are labelled with it)</span>
          <Input value={name} onChange={(e) => (setName(e.target.value), setProblem(null))} spellCheck={false} autoComplete="off" className="w-[240px] font-mono" />
        </label>
        {problem && (
          <p role="alert" className="text-caption text-danger-hi">
            {problem}
          </p>
        )}
        <p className="text-caption text-dim">
          From the MCP registry{entry.version ? `, version ${entry.version}` : ''}. Its tools ask before they run until you change that.
        </p>
      </div>
    </>
  )
}

function PresetPreview({ preset, servers, onAdded }: { preset: McpPreset; servers: ExternalServers; onAdded(id: string): void }) {
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async () => {
    const { about: _a, needsToken: _n, tokenQuery, ...config } = preset
    let c: NewServer = { ...config }
    if (preset.needsToken) {
      if (!token.trim()) return
      if (tokenQuery) {
        const url = new URL(c.url ?? '')
        url.searchParams.set(tokenQuery, token.trim())
        c = { ...c, url: url.toString() }
      } else c = { ...c, headers: { ...c.headers, Authorization: `Bearer ${token.trim()}` } }
    }
    setBusy(true)
    const id = await attempt(() => servers.add(c))
    setBusy(false)
    if (id) onAdded(id)
  }
  return (
    <>
      <div className="flex items-start gap-3 border-b border-line p-4">
        <div className="min-w-0 flex-1">
          <div className="text-body font-semibold" translate="no">
            {preset.name}
          </div>
          {preset.about && <p className="mt-1 text-ui leading-relaxed text-muted">{preset.about}.</p>}
        </div>
        <Button variant="primary" loading={busy} disabled={preset.needsToken && !token.trim()} onClick={() => void add()}>
          Add {preset.name}
        </Button>
      </div>
      <div className="grid content-start gap-4 overflow-y-auto p-4">
        <div className="grid gap-1">
          <div className="text-ui font-semibold">{preset.transport === 'http' ? 'On the web' : 'On this computer'}</div>
          <code className="break-all font-mono text-caption text-dim" translate="no">
            {preset.transport === 'http' ? preset.url : [preset.command, ...preset.args].join(' ')}
          </code>
        </div>
        {preset.needsToken ? (
          <label className="grid gap-1.5">
            <span className="text-ui font-semibold">Access token</span>
            <Input type="password" autoComplete="off" spellCheck={false} placeholder="Paste its access token" value={token} onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void add()} />
            <span className="text-caption text-dim">{preset.tokenQuery ? `Added to the address as ?${preset.tokenQuery}=…` : 'Sent as a Bearer token.'} Saved encrypted.</span>
          </label>
        ) : (
          <p className="text-ui text-muted">Nothing to fill in. It starts as soon as it’s added.</p>
        )}
        <p className="text-caption text-dim">Set up by Cloth. Its tools ask before they run until you change that.</p>
      </div>
    </>
  )
}

type ImportItem = { key: string; source: ImportSourceId; sourceName: string; name: string; summary: string; imported: boolean }

function importItems(sources: ImportSource[]): ImportItem[] {
  return sources.flatMap((s) => s.mcp.map((m) => ({ key: `${s.id}:${m.name}`, source: s.id, sourceName: s.name, name: m.name, summary: m.summary, imported: m.imported })))
}

function Import({ items, servers, onAdded, compact }: { items: ImportItem[] | null; servers: ExternalServers; onAdded(id: string): void; compact?: boolean }) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const list = useMemo(() => {
    const seen = new Set<string>()
    return (items ?? []).filter((i) => !seen.has(i.name.toLowerCase()) && !!seen.add(i.name.toLowerCase()))
  }, [items])
  useEffect(() => setPicked(new Set(list.filter((i) => !i.imported).map((i) => i.key))), [list])
  if (!items)
    return (
      <div className={clsx('flex items-center justify-center', compact ? 'min-h-[340px]' : 'h-[min(540px,62vh)]')}>
        <Spinner />
      </div>
    )
  const add = async () => {
    const sel = list.filter((i) => picked.has(i.key)).map((i) => ({ source: i.source, name: i.name }))
    setBusy(true)
    const res = await attempt(() => api.onboarding.importItems({ skills: [], agents: [], mcp: sel }))
    setBusy(false)
    if (!res) return
    if (res.errors.length) useApp.getState().toast(res.errors.join('\n'), 'error')
    const fresh = await api.settings.get()
    useApp.setState({ settings: fresh })
    const first = fresh.mcpClients.find((c) => c.name === res.mcp[0])
    if (res.mcp.length) useApp.getState().toast(`Added ${res.mcp.join(', ')}`, 'ok')
    if (first) onAdded(first.id)
  }
  const count = picked.size
  return (
    <div className={clsx('flex flex-col gap-3', compact ? 'min-h-[340px]' : 'h-[min(540px,62vh)]')}>
      <p className="text-ui text-muted">Servers set up in Claude Code, Claude Desktop, Cursor, Codex and GitHub Copilot on this computer.</p>
      {list.length ? (
        <ul className="min-h-0 flex-1 overflow-y-auto rounded-card border border-line p-1">
          {list.map((i) => {
            const on = picked.has(i.key)
            const taken = i.imported || servers.configs.some((c) => c.name.toLowerCase() === i.name.toLowerCase())
            return (
              <li key={i.key}>
                <label className={clsx('flex items-center gap-3 rounded-lg px-3 py-2.5', taken ? 'opacity-70' : 'hover:bg-elev')}>
                  <input type="checkbox" disabled={taken} checked={on && !taken} onChange={() => setPicked((p) => (p.has(i.key) ? new Set([...p].filter((k) => k !== i.key)) : new Set([...p, i.key])))} className="h-4 w-4 shrink-0 accent-[var(--color-crimson)]" />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="text-ui">
                      <span className="font-semibold" translate="no">
                        {i.name}
                      </span>{' '}
                      <span className="text-dim">from {i.sourceName}</span>
                    </span>
                    <code className="truncate font-mono text-caption text-dim" translate="no" title={i.summary}>
                      {i.summary}
                    </code>
                  </span>
                  {taken && <span className="shrink-0 text-caption text-ok">Added</span>}
                </label>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="flex-1">
          <Empty title="Nothing to import">None of those apps has MCP servers set up on this computer. Search the registry, or paste a server under Paste a config.</Empty>
        </div>
      )}
      {list.length > 0 && (
        <div className="flex items-center gap-3">
          <Button variant="primary" disabled={!count} loading={busy} onClick={() => void add()}>
            {count ? `Add ${count} ${count === 1 ? 'server' : 'servers'}` : 'Pick servers to add'}
          </Button>
          <span className="text-caption text-dim">They start right away. Their environment variables and headers come with them, kept encrypted.</span>
        </div>
      )}
    </div>
  )
}

function NewServerTab({ servers, onAdded, compact }: { servers: ExternalServers; onAdded(id: string): void; compact?: boolean }) {
  const [fields, setFields] = useState(false)
  const [text, setText] = useState('')
  const [rename, setRename] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const found = useMemo(() => detectServers(text), [text])
  const taken = servers.configs.map((c) => c.name)
  const list = found && 'servers' in found ? found.servers : []
  const single = list.length === 1
  const named = list.map((s, i) => (single && i === 0 && rename !== null ? { ...s, name: rename } : s))
  const clash = named.find((s) => taken.includes(s.name))
  const bad = named.find((s) => !/^[a-zA-Z0-9_-]{1,32}$/.test(s.name))
  const problem = found && 'error' in found ? found.error : bad ? `“${bad.name}” can’t be a name: use up to 32 letters, digits, - or _.` : clash ? `There’s already a server called “${clash.name}”. ${single ? 'Pick another name.' : 'Remove it from the config or rename it.'}` : null
  const add = async () => {
    setBusy(true)
    let id = ''
    for (const s of named) {
      const got = await attempt(() => servers.add(fresh(s)))
      if (got) id = got
    }
    setBusy(false)
    if (id) onAdded(id)
  }

  if (fields)
    return (
      <div className={clsx('grid content-start gap-3 overflow-y-auto', compact ? 'min-h-[340px]' : 'h-[min(540px,62vh)]')}>
        <button onClick={() => setFields(false)} className="justify-self-start text-caption text-muted underline-offset-2 hover:text-fg hover:underline">
          Paste a command, an address or a config instead
        </button>
        <GuidedServerForm taken={taken} onSave={async (c) => onAdded(await servers.add(fresh(c)))} onCancel={() => setFields(false)} />
      </div>
    )

  return (
    <div className={clsx('flex flex-col gap-2.5', compact ? 'min-h-[340px]' : 'h-[min(540px,62vh)]')}>
      <label htmlFor="mcp-paste" className="text-ui font-semibold">
        Paste a command, an address or a config
      </label>
      <p className="text-ui text-muted">Whatever the server’s README tells you to run or add. Cloth works out what it is.</p>
      <Textarea
        id="mcp-paste"
        autoFocus
        rows={4}
        spellCheck={false}
        autoComplete="off"
        value={text}
        onChange={(e) => (setText(e.target.value), setRename(null))}
        placeholder="npx -y @modelcontextprotocol/server-filesystem ~/Projects"
        className={clsx('min-h-[96px] font-mono text-caption', problem ? '!border-danger-line' : list.length ? '!border-crimson-line' : '')}
      />
      {list.length > 0 && (
        <div className="grid gap-3 rounded-xl border border-line-strong p-4">
          <p className="text-ui text-muted">{found && 'summary' in found ? found.summary : ''}</p>
          {named.map((s, i) => (
            <div key={i} className="grid grid-cols-[80px_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-ui">
              <span className="text-dim">Name</span>
              {single ? (
                <Input value={s.name} onChange={(e) => setRename(e.target.value)} spellCheck={false} autoComplete="off" aria-label="Name in Cloth" className="w-[240px] font-mono" />
              ) : (
                <span className="font-semibold" translate="no">
                  {s.name}
                </span>
              )}
              <span className="text-dim">{s.transport === 'http' ? 'Address' : 'Runs'}</span>
              <code className="break-all font-mono text-caption" translate="no">
                {s.transport === 'http' ? s.url : [s.command, ...s.args].join(' ')}
              </code>
              {Object.keys(s.transport === 'http' ? (s.headers ?? {}) : (s.env ?? {})).length > 0 && (
                <>
                  <span className="text-dim">{s.transport === 'http' ? 'Headers' : 'Variables'}</span>
                  <code className="break-all font-mono text-caption text-muted" translate="no">
                    {Object.keys(s.transport === 'http' ? (s.headers ?? {}) : (s.env ?? {})).join(', ')}
                  </code>
                </>
              )}
            </div>
          ))}
          <div>
            <Button variant="primary" disabled={!!problem} loading={busy} onClick={() => void add()}>
              {single ? `Add ${named[0].name || 'server'}` : `Add ${named.length} servers`}
            </Button>
          </div>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-caption text-danger-hi">
          {problem}
        </p>
      )}
      <p className="mt-auto text-caption text-dim">
        Need headers or environment variables?{' '}
        <button onClick={() => setFields(true)} className="text-muted underline underline-offset-2 hover:text-fg">
          Fill it in field by field
        </button>
        .
      </p>
    </div>
  )
}
