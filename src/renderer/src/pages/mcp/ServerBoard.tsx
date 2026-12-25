import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { BookOpen, Browser, Bug, ChatCircleText, Code, CreditCard, Database, EnvelopeSimple, FigmaLogo, FolderSimple, GithubLogo, GitlabLogo, Globe, GoogleLogo, Kanban, MagnifyingGlass, NotionLogo, Plug, ShareNetwork, SlackLogo, TerminalWindow, type Icon } from '@phosphor-icons/react'
import type { CustomTool, CustomToolKind, McpClientConfig } from '@shared/types'
import { STATE, aboutOf, type ExternalServers } from './ExternalServers'
import { Button } from '@/components/ui'

type Group = 'needs' | 'ready' | 'off'

export function stateOf(c: McpClientConfig, servers: ExternalServers): { short: string; tone: 'ok' | 'warn' | 'bad' | 'dim'; group: Group; dot: string } {
  if (!c.enabled) return { short: 'Off', tone: 'dim', group: 'off', dot: 'bg-line-strong' }
  const state = servers.stateOf(c)
  switch (state) {
    case 'ready':
      return { short: 'Connected', tone: 'ok', group: 'ready', dot: STATE.ready.dot }
    case 'starting':
      return { short: 'Starting…', tone: 'warn', group: 'ready', dot: STATE.starting.dot }
    case 'auth':
      return { short: 'Sign in', tone: 'warn', group: 'needs', dot: STATE.auth.dot }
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

const ICONS: [RegExp, Icon][] = [
  [/github/, GithubLogo],
  [/gitlab/, GitlabLogo],
  [/slack/, SlackLogo],
  [/notion/, NotionLogo],
  [/figma/, FigmaLogo],
  [/google|gmail|gdrive/, GoogleLogo],
  [/mail|outlook/, EnvelopeSimple],
  [/linear|jira|plane|trello|asana|atlassian/, Kanban],
  [/sentry|bug/, Bug],
  [/postgres|sql|mongo|redis|supabase|database/, Database],
  [/playwright|puppeteer|browser|chrome/, Browser],
  [/context7|docs|wiki/, BookOpen],
  [/filesystem|file/, FolderSimple],
  [/stripe|paypal/, CreditCard],
  [/discord|teams|chat/, ChatCircleText],
  [/search|web|fetch/, Globe],
  [/memory|graph/, ShareNetwork]
]

const KIND_ICON: Record<CustomToolKind, Icon> = { http: Globe, javascript: Code, command: TerminalWindow, prompt: ChatCircleText }
const KIND_NAME: Record<CustomToolKind, string> = { http: 'Calls a web address', javascript: 'Runs a script', command: 'Runs a program', prompt: 'Asks a model' }

export function AppTile({ name, icon, size = 42 }: { name: string; icon?: Icon; size?: number }) {
  const Glyph = icon ?? ICONS.find(([re]) => re.test(name.toLowerCase()))?.[1] ?? Plug
  return (
    <span aria-hidden="true" style={{ width: size, height: size }} className="grid shrink-0 place-items-center rounded-[10px] bg-elev-2 text-fg">
      <Glyph size={size * 0.55} />
    </span>
  )
}

export function ServerBoard({ servers, tools, onManage, onTool, onAdd }: { servers: ExternalServers; tools: CustomTool[]; onManage(id: string): void; onTool(id: string): void; onAdd(): void }) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const order = { needs: 0, ready: 1, off: 2 } as const
  const has = (...words: string[]) => !q || words.join(' ').toLowerCase().includes(q)
  const connected = servers.configs
    .map((c) => ({ c, about: aboutOf(c, servers.presets), look: stateOf(c, servers) }))
    .filter((m) => has(m.c.name, m.about, ...toolsOf(m.c, servers).map((t) => t.name)))
    .sort((a, b) => order[a.look.group] - order[b.look.group])
  const mine = tools.filter((t) => !t.waitingFrom && has(t.name, t.description))

  if (!servers.configs.length && !tools.some((t) => !t.waitingFrom))
    return (
      <div className="grid justify-items-center gap-3 rounded-xl border border-dashed border-line-strong px-4 py-14 text-center">
        <Plug size={28} className="text-dim" aria-hidden="true" />
        <p className="text-body font-semibold">Nothing connected yet</p>
        <Button variant="primary" onClick={onAdd}>
          Find an app to connect
        </Button>
      </div>
    )

  return (
    <div className="grid gap-6">
      {servers.configs.length + tools.length > 6 && (
        <label className="flex h-9 w-full max-w-[360px] items-center gap-2 rounded-md border border-line-strong bg-panel px-2.5 focus-within:border-crimson-line">
          <MagnifyingGlass size={14} className="shrink-0 text-dim" aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search connections" aria-label="Search connections" autoComplete="off" spellCheck={false} className="min-w-0 flex-1 bg-transparent text-ui text-fg placeholder:text-dim focus:outline-none" />
        </label>
      )}
      {connected.length > 0 && (
        <Cards title="Connected to Cloth">
          {connected.map(({ c, about, look }) => (
            <AppCard key={c.id} id={c.id} name={c.name} about={about} status={look.short} tone={TONE[look.tone]} dot={look.dot} off={!c.enabled} onOpen={() => onManage(c.id)} />
          ))}
        </Cards>
      )}
      {mine.length > 0 && (
        <Cards title="Tools you made">
          {mine.map((t) => (
            <AppCard key={t.id} id={t.id} name={t.name} about={t.description || KIND_NAME[t.kind]} icon={KIND_ICON[t.kind]} status={t.enabled ? 'On' : 'Off'} tone={t.enabled ? TONE.ok : TONE.dim} dot={t.enabled ? STATE.ready.dot : STATE.off.dot} off={!t.enabled} onOpen={() => onTool(t.id)} />
          ))}
        </Cards>
      )}
      {!connected.length && !mine.length && <p className="text-ui text-muted">Nothing here matches “{query.trim()}”.</p>}
    </div>
  )
}

function Cards({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="mb-2.5 text-body font-semibold">{title}</h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-3">{children}</div>
    </section>
  )
}

function AppCard({ id, name, about, icon, status, tone, dot, off, onOpen }: { id: string; name: string; about: string; icon?: Icon; status: string; tone: string; dot: string; off: boolean; onOpen(): void }) {
  return (
    <button
      type="button"
      data-focus-key={id}
      aria-label={`${name}, ${status}`}
      onClick={onOpen}
      className="flex flex-col gap-3 rounded-[14px] border border-line bg-panel p-4 text-left outline-none transition-colors hover:border-line-strong hover:bg-elev focus-visible:ring-2 focus-visible:ring-crimson-line"
    >
      <span className="flex w-full items-start justify-between gap-2">
        <span className={clsx(off && 'opacity-50')}>
          <AppTile name={name} icon={icon} />
        </span>
        <span className={clsx('flex items-center gap-1.5 text-caption', tone)}>
          <span className={clsx('h-2 w-2 rounded-full', dot)} aria-hidden="true" />
          {status}
        </span>
      </span>
      <span className="grid w-full gap-1">
        <span className="truncate text-section font-semibold" translate="no">
          {name}
        </span>
        <span className="line-clamp-2 text-caption text-muted">{about}</span>
      </span>
    </button>
  )
}
