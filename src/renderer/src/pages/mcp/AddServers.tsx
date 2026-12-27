import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { ArrowLeft, ArrowSquareOut, Check, Eye, EyeSlash, MagnifyingGlass, Star, X } from '@phosphor-icons/react'
import type { McpClientConfig, McpPreset } from '@shared/types'
import type { ImportSource, ImportSourceId } from '@shared/onboarding'
import { fillWay, type McpRegistryServer } from '@shared/mcp-registry'
import { detectServers } from '@shared/mcp-config'
import { api } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { Badge, Button, Chip, Empty, IconButton, Input, Segmented, Spinner, Tabs, Textarea } from '@/components/ui'
import type { ExternalServers } from './ExternalServers'
import { GuidedServerForm } from './GuidedServerForm'

export type AddTab = 'registry' | 'import' | 'new'

type NewServer = Omit<McpClientConfig, 'id'>
const fresh = (c: Pick<McpClientConfig, 'name' | 'transport' | 'command' | 'args' | 'env' | 'url' | 'headers' | 'oauth'>): NewServer => ({ ...c, enabled: true, defaultOn: false, approval: 'ask' })

function freeName(want: string, taken: string[]): string {
  const base = want.slice(0, 29) || 'server'
  if (!taken.includes(base)) return base
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`
}

function formatStars(n?: number): string | null {
  if (n === undefined || n < 0) return null
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '')}k`
  return String(n)
}

function transportLabel(r: McpRegistryServer): string {
  const web = r.ways.some((w) => w.config.transport === 'http')
  const local = r.ways.some((w) => w.config.transport !== 'http')
  return web && local ? 'Web · Local' : web ? 'Web' : 'Local'
}

export function AddServersBody({ active, tab, onTab, servers, onAdded, compact }: { active: boolean; tab: AddTab; onTab(t: AddTab): void; servers: ExternalServers; onAdded(id: string): void; compact?: boolean }) {
  const [importable, setImportable] = useState<ImportItem[] | null>(null)
  useEffect(() => {
    if (active) void api.onboarding.importSources().then((s) => setImportable(importItems(s)), () => setImportable([]))
  }, [active])
  const waiting = importable?.filter((i) => !i.imported).length ?? 0
  const items: { value: AddTab; label: React.ReactNode }[] = [
    { value: 'registry', label: 'Browse' },
    { value: 'import', label: <span className="flex items-center gap-1.5">Import{waiting > 0 && <span className="font-normal tabular-nums text-dim">{waiting}</span>}</span> },
    { value: 'new', label: 'Paste a config' }
  ]
  return (
    <div className="grid min-w-0 gap-4">
      <div className={clsx('flex flex-wrap items-center justify-between gap-2 border-b border-line', !compact && '-mx-4 -mt-4 px-3')}>
        <Tabs className="border-b-0" value={tab} onChange={onTab} items={items} />
        {tab === 'registry' && (
          <button
            type="button"
            onClick={() => void api.app.openExternal('https://github.com/mcp')}
            className="mb-1 inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-caption text-dim outline-none hover:bg-elev-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line"
          >
            github.com/mcp
            <ArrowSquareOut size={12} aria-hidden="true" />
          </button>
        )}
      </div>
      {tab === 'registry' && <Registry servers={servers} onAdded={onAdded} compact={compact} />}
      {tab === 'import' && <Import items={importable} servers={servers} onAdded={onAdded} compact={compact} />}
      {tab === 'new' && <NewServerTab servers={servers} onAdded={onAdded} compact={compact} />}
    </div>
  )
}

const TOPICS = ['github', 'figma', 'supabase', 'stripe', 'notion', 'playwright', 'sentry', 'postgres']

type Chosen = { kind: 'preset'; name: string } | { kind: 'registry'; id: string }

function Registry({ servers, onAdded, compact }: { servers: ExternalServers; onAdded(id: string): void; compact?: boolean }) {
  const [query, setQuery] = useState('')
  const [officialOnly, setOfficialOnly] = useState(false)
  const [featured, setFeatured] = useCachedState<McpRegistryServer[] | null>('mcp:registry:featured', null)
  const [results, setResults] = useState<McpRegistryServer[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retryTick, setRetryTick] = useState(0)
  const [mobileDetail, setMobileDetail] = useState(false)
  const [pick, setPick] = useState<Chosen | null>(servers.unused[0] ? { kind: 'preset', name: servers.unused[0].name } : null)

  useEffect(() => {
    const q = query.trim()
    let live = true
    if (q.length === 0) {
      setResults(null)
      if (featured && retryTick === 0) {
        setError(null)
        setSearching(false)
        setPick((p) => p ?? (featured[0] ? { kind: 'registry', id: featured[0].id } : servers.unused[0] ? { kind: 'preset', name: servers.unused[0].name } : null))
        return
      }
      setSearching(true)
      setError(null)
      api.mcp
        .registrySearch('')
        .then((r) => {
          if (!live) return
          setFeatured(r)
          setError(null)
          setPick((p) => p ?? (r[0] ? { kind: 'registry', id: r[0].id } : servers.unused[0] ? { kind: 'preset', name: servers.unused[0].name } : null))
        })
        .catch((err) => live && setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)))
        .finally(() => live && setSearching(false))
      return () => {
        live = false
      }
    }
    if (q.length === 1) {
      setResults(null)
      setError(null)
      setSearching(false)
      return
    }
    setSearching(true)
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
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [query, retryTick])

  const q = query.trim().toLowerCase()
  const baseList = q.length >= 2 ? (results ?? []) : q.length === 1 ? (featured ?? []).filter((r) => `${r.title} ${r.id} ${r.publisher ?? ''}`.toLowerCase().includes(q)) : (featured ?? [])
  const shownList = officialOnly ? baseList.filter((r) => r.official) : baseList
  const seenNames = new Set(shownList.map((r) => r.suggestedName.toLowerCase()))
  const dedupedPresets = q.length >= 2 ? [] : servers.unused.filter((p) => !seenNames.has(p.name.toLowerCase()) && (!q || `${p.name} ${p.about ?? ''}`.toLowerCase().includes(q)))
  const preset = pick?.kind === 'preset' ? servers.unused.find((p) => p.name === pick.name) : undefined
  const entry = pick?.kind === 'registry' ? [...shownList, ...baseList].find((r) => r.id === pick.id) : undefined
  const added = (r: McpRegistryServer) =>
    servers.configs.some((c) => r.ways.some((w) => (w.config.url && c.url === w.config.url) || (w.config.transport === 'stdio' && c.command === w.config.command && c.args.join(' ') === (w.config.args ?? []).filter((a) => !a.includes('{')).join(' '))))

  const select = (next: Chosen) => {
    setPick(next)
    setMobileDetail(true)
  }

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
          <Input
            autoFocus
            aria-label="Search GitHub MCP Registry"
            className={clsx('pl-8', query ? 'pr-8' : searching ? 'pr-8' : '')}
            placeholder="Search GitHub MCP servers, e.g. github, figma, supabase…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
          {searching ? (
            <Spinner size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2" />
          ) : query ? (
            <IconButton aria-label="Clear search" title="Clear" className="absolute right-0.5 top-1/2 -translate-y-1/2" onClick={() => setQuery('')}>
              <X size={13} />
            </IconButton>
          ) : null}
        </div>
        <Chip on={officialOnly} onClick={() => setOfficialOnly((v) => !v)}>
          Official only
        </Chip>
      </div>

      {!q && (
        <div className="flex flex-wrap items-center gap-1.5">
          {TOPICS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setQuery(t)}
              className="rounded-full border border-line bg-card px-2.5 py-1 text-caption text-muted transition-colors hover:border-crimson-line hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              {t}
            </button>
          ))}
        </div>
      )}

      <div className={clsx('grid min-w-0 grid-cols-1 gap-4 @min-[580px]:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]', compact ? 'min-h-[340px]' : 'h-[min(500px,58vh)]')}>
        <div className={clsx('flex max-h-[420px] min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-card', mobileDetail && 'hidden @min-[580px]:flex')}>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {error && (
              <div role="alert" className="m-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
                <span className="min-w-0 flex-1">{error}</span>
                <Button size="sm" onClick={() => setRetryTick((n) => n + 1)}>
                  Retry
                </Button>
              </div>
            )}

            {dedupedPresets.length > 0 && (
              <div>
                <div className="border-b border-line bg-panel px-3 py-1.5 text-micro font-semibold uppercase tracking-wider text-muted">Ready to add</div>
                {dedupedPresets.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    aria-current={preset?.name === p.name ? 'true' : undefined}
                    onClick={() => select({ kind: 'preset', name: p.name })}
                    className={clsx('block w-full border-t border-line px-3 py-2.5 text-left outline-none transition-colors first:border-t-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line', preset?.name === p.name ? 'bg-elev-2' : 'hover:bg-tint/[0.04]')}
                  >
                    <div className="flex items-center gap-2">
                      <span className="truncate text-ui font-medium text-fg" translate="no">
                        {p.name}
                      </span>
                      <Badge pill>Preset</Badge>
                    </div>
                    <div className="mt-0.5 truncate text-caption text-dim">{[p.about, p.transport === 'http' ? 'Web' : 'Local'].filter(Boolean).join(' · ')}</div>
                  </button>
                ))}
              </div>
            )}

            {shownList.length > 0 && (
              <div>
                <div className="border-y border-line bg-panel px-3 py-1.5 text-micro font-semibold uppercase tracking-wider text-muted first:border-t-0">
                  {q.length >= 2 ? `Matches (${shownList.length})` : 'GitHub MCP Registry'}
                </div>
                {shownList.map((r, i) => {
                  const stars = formatStars(r.stars)
                  const isAdded = added(r)
                  const active = entry?.id === r.id
                  return (
                    <button
                      key={r.id}
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      onClick={() => select({ kind: 'registry', id: r.id })}
                      className={clsx('block w-full border-t border-line px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line', i === 0 && 'border-t-0', active ? 'bg-elev-2' : 'hover:bg-tint/[0.04]')}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="min-w-0 flex-1 truncate text-ui font-medium text-fg">{r.title}</span>
                        {r.official && (
                          <Badge tone="info" pill>
                            Official
                          </Badge>
                        )}
                        {isAdded && (
                          <Badge tone="ok" pill>
                            Added
                          </Badge>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 truncate text-caption text-dim">
                        {r.publisher && <span className="truncate">{r.publisher}</span>}
                        {stars && (
                          <>
                            {r.publisher && <span aria-hidden="true">·</span>}
                            <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums">
                              <Star size={11} weight="fill" aria-hidden="true" />
                              {stars}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0">{transportLabel(r)}</span>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}

            {!searching && !error && !shownList.length && !dedupedPresets.length && (
              <p className="p-4 text-caption text-dim">
                {officialOnly ? 'No official servers match this search. Try turning off Official only.' : q ? `Nothing in the GitHub MCP Registry matches “${query.trim()}”. You can paste its command or URL under Paste a config.` : 'No servers found.'}
              </p>
            )}
          </div>
        </div>

        <div className={clsx('flex max-h-[420px] min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-card', mobileDetail ? 'flex' : 'hidden @min-[580px]:flex')}>
          {mobileDetail && (
            <button type="button" onClick={() => setMobileDetail(false)} className="flex items-center gap-1.5 border-b border-line bg-panel px-3 py-2 text-caption font-medium text-muted hover:text-fg @min-[580px]:hidden">
              <ArrowLeft size={13} aria-hidden="true" />
              Back to servers
            </button>
          )}
          {preset ? (
            <PresetPreview key={preset.name} preset={preset} servers={servers} onAdded={onAdded} />
          ) : entry ? (
            <RegistryPreview key={entry.id} entry={entry} added={added(entry)} servers={servers} onAdded={onAdded} />
          ) : (
            <Empty title="GitHub MCP Registry">Browse official and community servers from github.com/mcp, pick one to review how it runs, then add it.</Empty>
          )}
        </div>
      </div>
    </div>
  )
}

function SecretInput({ value, placeholder, onChange }: { value: string; placeholder?: string; onChange(v: string): void }) {
  const [shown, setShown] = useState(false)
  return (
    <div className="relative">
      <Input type={shown ? 'text' : 'password'} autoComplete="off" spellCheck={false} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} className="pr-9" />
      <button
        type="button"
        onClick={() => setShown((s) => !s)}
        aria-label={shown ? 'Hide value' : 'Show value'}
        className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-dim hover:bg-elev-2 hover:text-fg"
      >
        {shown ? <EyeSlash size={14} /> : <Eye size={14} />}
      </button>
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
  const stars = formatStars(entry.stars)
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
      <div className="flex flex-wrap items-start gap-3 border-b border-line p-4">
        <div className="min-w-[160px] flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-body font-semibold text-fg">{entry.title}</span>
            {entry.official && (
              <Badge tone="info" pill>
                Official
              </Badge>
            )}
          </div>
          {entry.description && <p className="mt-1 text-caption leading-relaxed text-muted">{entry.description}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-caption text-dim">
            {entry.publisher && <span>{entry.publisher}</span>}
            {stars && (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Star size={12} weight="fill" aria-hidden="true" />
                {stars}
              </span>
            )}
            {(entry.repo || entry.website) && (
              <button type="button" onClick={() => void api.app.openExternal((entry.repo || entry.website)!)} className="inline-flex max-w-full items-center gap-1 font-mono hover:text-fg" title={entry.repo || entry.website}>
                <ArrowSquareOut size={12} className="shrink-0" aria-hidden="true" />
                <span className="truncate">{(entry.repo || entry.website)!.replace(/^https?:\/\//, '')}</span>
              </button>
            )}
          </div>
        </div>
        {added ? (
          <span className="flex h-8 shrink-0 items-center gap-1 text-ui font-medium text-ok">
            <Check size={14} aria-hidden="true" /> Added
          </span>
        ) : (
          <Button variant="primary" loading={busy} onClick={() => void add()}>
            Add {entry.title.length > 18 ? 'server' : entry.title}
          </Button>
        )}
      </div>
      {problem && (
        <div role="alert" className="mx-4 mt-3 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
          {problem}
        </div>
      )}
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-4">
        {entry.ways.length > 1 ? (
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-caption font-semibold uppercase tracking-wider text-muted">How it runs</legend>
            {entry.ways.map((w, i) => (
              <label key={i} className={clsx('flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5', w === way ? 'border-line-strong bg-elev-2' : 'border-line bg-panel hover:bg-tint/[0.04]')}>
                <input type="radio" name="way" checked={w === way} onChange={() => setWayIndex(i)} className="mt-0.5 accent-[var(--color-crimson)]" />
                <span className="grid min-w-0 gap-0.5">
                  <span className="text-ui font-medium text-fg">{w.label}</span>
                  <code className="break-all font-mono text-caption text-dim" translate="no">
                    {w.where}
                  </code>
                </span>
              </label>
            ))}
          </fieldset>
        ) : (
          <div className="grid gap-1">
            <div className="text-caption font-semibold uppercase tracking-wider text-muted">{way.label}</div>
            <code className="selectable break-all rounded-lg border border-line bg-panel px-2.5 py-2 font-mono text-caption text-muted" translate="no">
              {way.where}
            </code>
          </div>
        )}
        {way.inputs.length > 0 && (
          <div className="grid gap-3">
            <div className="text-caption font-semibold uppercase tracking-wider text-muted">It needs</div>
            {way.inputs.map((i) => (
              <label key={i.key} className="grid gap-1.5">
                <span className="text-caption">
                  <span className="font-mono font-medium text-fg" translate="no">
                    {i.label}
                  </span>{' '}
                  <span className="text-dim">
                    {i.kind === 'env' ? 'environment variable' : i.kind === 'header' ? 'header' : i.kind === 'address' ? 'part of the address' : 'argument'}
                    {i.required ? '' : ', optional'}
                  </span>
                </span>
                {i.secret ? (
                  <SecretInput placeholder={i.default ?? ''} value={values[i.key] ?? ''} onChange={(v) => (setValues({ ...values, [i.key]: v }), setProblem(null))} />
                ) : (
                  <Input type="text" autoComplete="off" spellCheck={false} placeholder={i.default ?? ''} value={values[i.key] ?? ''} onChange={(e) => (setValues({ ...values, [i.key]: e.target.value }), setProblem(null))} />
                )}
                {(i.description || i.secret) && <span className="text-caption text-dim">{[i.description.trim().replace(/([^.!?])$/, '$1.'), i.secret ? 'Saved encrypted.' : ''].filter(Boolean).join(' ')}</span>}
              </label>
            ))}
          </div>
        )}
        {signIn && way.inputs.length === 0 && <p className="text-caption text-muted">Nothing to fill in. If it needs a sign-in, Cloth opens its sign-in page when it connects.</p>}
        <label className="grid gap-1.5">
          <span className="text-caption text-muted">Name in Cloth (its tools are labelled with it)</span>
          <Input value={name} onChange={(e) => (setName(e.target.value), setProblem(null))} spellCheck={false} autoComplete="off" className="w-full max-w-[260px] font-mono" />
        </label>
        <p className="text-caption text-dim">
          From GitHub MCP Registry (github.com/mcp){entry.version ? `, v${entry.version}` : ''}. Its tools ask before they run until you change that.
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
      <div className="flex flex-wrap items-start gap-3 border-b border-line p-4">
        <div className="min-w-[160px] flex-1">
          <div className="flex items-center gap-2">
            <span className="text-body font-semibold text-fg" translate="no">
              {preset.name}
            </span>
            <Badge pill>Preset</Badge>
          </div>
          {preset.about && <p className="mt-1 text-caption leading-relaxed text-muted">{preset.about}.</p>}
        </div>
        <Button variant="primary" loading={busy} disabled={preset.needsToken && !token.trim()} onClick={() => void add()}>
          Add {preset.name}
        </Button>
      </div>
      <div className="grid content-start gap-4 overflow-y-auto p-4">
        <div className="grid gap-1">
          <div className="text-caption font-semibold uppercase tracking-wider text-muted">{preset.transport === 'http' ? 'On the web' : 'On this computer'}</div>
          <code className="selectable break-all rounded-lg border border-line bg-panel px-2.5 py-2 font-mono text-caption text-muted" translate="no">
            {preset.transport === 'http' ? preset.url : [preset.command, ...preset.args].join(' ')}
          </code>
        </div>
        {preset.needsToken ? (
          <label className="grid gap-1.5">
            <span className="text-caption font-semibold uppercase tracking-wider text-muted">Access token</span>
            <SecretInput placeholder="Paste its access token" value={token} onChange={setToken} />
            <span className="text-caption text-dim">{preset.tokenQuery ? `Added to the address as ?${preset.tokenQuery}=…` : 'Sent as a Bearer token.'} Saved encrypted.</span>
          </label>
        ) : (
          <p className="text-caption text-muted">Nothing to fill in. It starts as soon as it’s added.</p>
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
      <div className={clsx('flex items-center justify-center', compact ? 'min-h-[300px]' : 'h-[min(480px,58vh)]')}>
        <Spinner />
      </div>
    )
  const available = list.filter((i) => !(i.imported || servers.configs.some((c) => c.name.toLowerCase() === i.name.toLowerCase())))
  const allSelected = available.length > 0 && available.every((i) => picked.has(i.key))
  const toggleAll = () => setPicked(allSelected ? new Set() : new Set(available.map((i) => i.key)))
  const add = async () => {
    const sel = list.filter((i) => picked.has(i.key)).map((i) => ({ source: i.source, name: i.name }))
    setBusy(true)
    const res = await attempt(() => api.onboarding.importItems({ skills: [], agents: [], mcp: sel }))
    setBusy(false)
    if (!res) return
    if (res.errors.length) useApp.getState().toast(res.errors.join('\n'), 'error')
    const freshSettings = await api.settings.get()
    useApp.setState({ settings: freshSettings })
    const first = freshSettings.mcpClients.find((c) => c.name === res.mcp[0])
    if (res.mcp.length) useApp.getState().toast(`Added ${res.mcp.join(', ')}`, 'ok')
    if (first) onAdded(first.id)
  }
  const count = picked.size
  return (
    <div className={clsx('flex flex-col gap-3', compact ? 'min-h-[300px]' : 'h-[min(480px,58vh)]')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-caption text-muted">Servers set up in Claude Code, Claude Desktop, Cursor, Codex and GitHub Copilot on this computer.</p>
        {available.length > 1 && (
          <Button size="sm" variant="ghost" onClick={toggleAll}>
            {allSelected ? 'Select none' : 'Select all'}
          </Button>
        )}
      </div>
      {list.length ? (
        <ul className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-line bg-card px-2 py-1">
          {list.map((i) => {
            const on = picked.has(i.key)
            const taken = i.imported || servers.configs.some((c) => c.name.toLowerCase() === i.name.toLowerCase())
            return (
              <li key={i.key} className="border-t border-line first:border-t-0">
                <label className={clsx('flex items-center gap-3 rounded-lg px-2 py-2.5', taken ? 'opacity-70' : 'hover:bg-tint/[0.04]')}>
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
                  {taken && (
                    <Badge tone="ok" pill>
                      Added
                    </Badge>
                  )}
                </label>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="rounded-xl border border-line bg-card py-6">
          <Empty title="Nothing to import">None of those apps has MCP servers set up on this computer. Browse the GitHub MCP Registry, or paste a server under Paste a config.</Empty>
        </div>
      )}
      {list.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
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

  return (
    <div className={clsx('grid content-start gap-4', compact ? 'min-h-[300px]' : 'h-[min(480px,58vh)] overflow-y-auto')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          value={fields ? 'fields' : 'paste'}
          onChange={(v) => setFields(v === 'fields')}
          items={[
            { value: 'paste', label: 'Smart paste' },
            { value: 'fields', label: 'Fill in fields' }
          ]}
        />
      </div>

      {fields ? (
        <div className="rounded-xl border border-line bg-card p-4">
          <GuidedServerForm taken={taken} onSave={async (c) => onAdded(await servers.add(fresh(c)))} onCancel={() => setFields(false)} />
        </div>
      ) : (
        <div className="grid gap-3 rounded-xl border border-line bg-card p-4">
          <div className="grid gap-1">
            <label htmlFor="mcp-paste" className="text-ui font-semibold text-fg">
              Paste a command, an address or a config
            </label>
            <p className="text-caption text-muted">Whatever the server’s README tells you to run or add. Cloth works out what it is.</p>
          </div>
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
          {problem && (
            <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
              {problem}
            </p>
          )}
          {list.length > 0 && (
            <div className="grid gap-3 rounded-lg border border-line bg-panel p-3.5">
              <p className="text-caption text-muted">{found && 'summary' in found ? found.summary : ''}</p>
              {named.map((s, i) => (
                <div key={i} className="grid grid-cols-[80px_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-ui">
                  <span className="text-caption text-dim">Name</span>
                  {single ? (
                    <Input value={s.name} onChange={(e) => setRename(e.target.value)} spellCheck={false} autoComplete="off" aria-label="Name in Cloth" className="w-full max-w-[240px] font-mono" />
                  ) : (
                    <span className="font-semibold" translate="no">
                      {s.name}
                    </span>
                  )}
                  <span className="text-caption text-dim">{s.transport === 'http' ? 'Address' : 'Runs'}</span>
                  <code className="break-all font-mono text-caption" translate="no">
                    {s.transport === 'http' ? s.url : [s.command, ...s.args].join(' ')}
                  </code>
                  {Object.keys(s.transport === 'http' ? (s.headers ?? {}) : (s.env ?? {})).length > 0 && (
                    <>
                      <span className="text-caption text-dim">{s.transport === 'http' ? 'Headers' : 'Variables'}</span>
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
        </div>
      )}
    </div>
  )
}
