import { useState } from 'react'
import clsx from 'clsx'
import { ArrowClockwise, CaretRight, Check, Copy, Key, Warning } from '@phosphor-icons/react'
import type { McpStatus } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { timeAgo } from '@/lib/format'
import { Button, Segmented, Switch } from '@/components/ui'

type Client = 'claude-code' | 'cursor' | 'copilot' | 'claude-desktop' | 'curl'

const APP_NAMES: [RegExp, string][] = [
  [/^claude-code/i, 'Claude Code'],
  [/^cursor/i, 'Cursor'],
  [/^claude-ai|^claude desktop/i, 'Claude Desktop'],
  [/^mcp-remote/i, 'Claude Desktop (mcp-remote)'],
  [/^vscode|visual studio code/i, 'VS Code'],
  [/^curl/i, 'curl']
]
/** A readable name for what an app calls itself in the MCP handshake. */
export const appName = (raw: string) => APP_NAMES.find(([re]) => re.test(raw))?.[1] ?? raw

const RECENT = 60 * 60_000
const OPEN_KEY = 'cloth.mcp.shareOpen'

function readOpen(fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(OPEN_KEY)
    return v === null ? fallback : v === '1'
  } catch {
    return fallback
  }
}

/**
 * Cloth's own server, at the top of the MCP page: one line saying whether other apps can use Cloth, which opens
 * to how to connect an app, which apps have, access, and the tools they get. Folded by default once Cloth has
 * servers of its own, so they get the room; the choice is remembered.
 */
export function ShareCard({ status, setStatus, foldByDefault }: { status: McpStatus; setStatus(s: McpStatus): void; foldByDefault: boolean }) {
  const settings = useApp((s) => s.settings)!
  const updateSettings = useApp((s) => s.updateSettings)
  const [open, setOpenState] = useState(() => readOpen(!foldByDefault))
  const setOpen = (v: boolean) => {
    setOpenState(v)
    try {
      localStorage.setItem(OPEN_KEY, v ? '1' : '0')
    } catch {
      /* not kept */
    }
  }
  const on = settings.mcpEnabled
  const headline = !on ? 'Other apps can’t use Cloth' : status.running ? 'Other apps can use Cloth' : status.error ? 'Cloth’s server isn’t running' : 'Starting Cloth’s server…'
  return (
    <section aria-labelledby="mcp-share" className="@container rounded-[12px] border border-line bg-elev">
      <div className="flex items-center gap-3 px-3 py-2">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls="mcp-share-body"
          className="flex shrink-0 items-center gap-2 rounded-md py-1 pr-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
        >
          <CaretRight size={14} className={clsx('shrink-0 text-dim transition-transform motion-reduce:transition-none', open && 'rotate-90')} aria-hidden="true" />
          <h2 id="mcp-share" className="text-ui font-semibold">
            Use Cloth from other apps
          </h2>
        </button>
        <span className="flex min-w-0 items-center gap-2 text-caption text-muted @max-[520px]:hidden">
          <span className={clsx('h-2 w-2 shrink-0 rounded-full', on && status.running ? 'bg-ok' : on && status.error ? 'bg-warn' : 'bg-line-strong')} aria-hidden="true" />
          <span role="status" className="truncate">
            {headline}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 font-mono text-caption text-muted @max-[760px]:hidden" translate="no">
          <span className="truncate">{status.url}</span>
          <CopyIcon text={status.url} label="Copy address" />
        </span>
        <span className="flex-1" />
        {on && (
          <button onClick={() => void attempt(() => api.mcp.restart()).then((s) => s && setStatus(s))} aria-label="Restart Cloth’s server" title="Restart Cloth’s server" className="flex h-7 w-7 items-center justify-center rounded-md text-dim hover:bg-elev-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
            <ArrowClockwise size={13} />
          </button>
        )}
        <Switch checked={on} onChange={(v) => void updateSettings({ mcpEnabled: v })} ariaLabel="Let other apps use Cloth" />
      </div>
      {open && (
        <div id="mcp-share-body" className="grid gap-6 border-t border-line p-4 @min-[860px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <ConnectApp status={status} />
          <div className="grid content-start gap-5">
            <ConnectedApps status={status} />
            <Access status={status} setStatus={setStatus} />
            <OtherAppsGet status={status} />
          </div>
        </div>
      )}
    </section>
  )
}

function ConnectApp({ status }: { status: McpStatus }) {
  const [client, setClient] = useState<Client>('claude-code')
  const auth = status.requireToken ? { Authorization: `Bearer ${status.token}` } : undefined
  const snippets: Record<Client, string> = {
    'claude-code': `claude mcp add --transport http cloth ${status.url}${status.requireToken ? ` --header "Authorization: Bearer ${status.token}"` : ''}`,
    cursor: JSON.stringify({ mcpServers: { cloth: { url: status.url, ...(auth ? { headers: auth } : {}) } } }, null, 2),
    copilot: JSON.stringify({ mcpServers: { cloth: { type: 'http', url: status.url, ...(auth ? { headers: auth } : {}), tools: ['*'] } } }, null, 2),
    'claude-desktop': JSON.stringify({ mcpServers: { cloth: { command: 'npx', args: ['-y', 'mcp-remote', status.url, ...(auth ? ['--header', `Authorization:Bearer ${status.token}`] : [])] } } }, null, 2),
    curl: `curl -s ${status.url} \\\n  -H "content-type: application/json" -H "accept: application/json, text/event-stream" \\\n${status.requireToken ? `  -H "Authorization: Bearer ${status.token}" \\\n` : ''}  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"rag_search","arguments":{"query":"getting started"}}}'`
  }
  const where: Record<Client, string> = {
    'claude-code': 'Run once in a terminal. Add --scope user to make it available in every project.',
    cursor: 'Add to ~/.cursor/mcp.json, or .cursor/mcp.json in a project.',
    copilot: 'Add to ~/.copilot/mcp-config.json, which the Copilot CLI and VS Code both read, or .mcp.json in a project.',
    'claude-desktop': 'Add to claude_desktop_config.json. Claude Desktop reaches Cloth through mcp-remote.',
    curl: 'Raw JSON-RPC, for scripts and debugging.'
  }
  return (
    <div className="grid content-start gap-2">
      <h3 className="text-ui font-semibold">Connect an app</h3>
      <div className="overflow-x-auto whitespace-nowrap">
        <Segmented
          value={client}
          onChange={setClient}
          items={[
            { value: 'claude-code', label: 'Claude Code' },
            { value: 'cursor', label: 'Cursor' },
            { value: 'copilot', label: 'GitHub Copilot' },
            { value: 'claude-desktop', label: 'Claude Desktop' },
            { value: 'curl', label: 'curl' }
          ]}
        />
      </div>
      <div className="relative">
        <pre className="selectable max-h-[220px] overflow-auto whitespace-pre-wrap break-all rounded-[10px] border border-line bg-panel p-3 pr-10 font-mono text-caption leading-relaxed text-muted" translate="no">
          {snippets[client]}
        </pre>
        <div className="absolute right-2 top-2">
          <CopyIcon text={snippets[client]} label="Copy setup" />
        </div>
      </div>
      <p className="text-caption text-dim">{where[client]}</p>
    </div>
  )
}

function ConnectedApps({ status }: { status: McpStatus }) {
  return (
    <div className="grid gap-2">
      <h3 className="text-ui font-semibold">Connected apps</h3>
      {status.apps.length ? (
        <ul className="grid gap-1">
          {status.apps.map((a) => (
            <li key={a.name} className="flex items-center gap-2 text-ui">
              <span className={clsx('h-2 w-2 shrink-0 rounded-full', Date.now() - a.lastSeen < RECENT ? 'bg-ok' : 'bg-line-strong')} aria-hidden="true" />
              <span className="min-w-0 truncate font-medium" title={a.name}>
                {appName(a.name)}
              </span>
              <span className="flex-1" />
              <span className="shrink-0 tabular-nums text-caption text-dim">{a.lastSeen ? `last call ${timeAgo(a.lastSeen)}` : 'connected'}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-caption text-dim">None yet.</p>
      )}
    </div>
  )
}

function Access({ status, setStatus }: { status: McpStatus; setStatus(s: McpStatus): void }) {
  const settings = useApp((s) => s.settings)!
  const updateSettings = useApp((s) => s.updateSettings)
  return (
    <div className="grid gap-2">
      <h3 className="text-ui font-semibold">Access</h3>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Switch checked={settings.mcpRequireToken} onChange={(v) => void updateSettings({ mcpRequireToken: v })} label="Require a token" />
        {status.requireToken && (
          <Button size="sm" variant="ghost" icon={<Key size={12} />} onClick={() => void api.mcp.rotateToken().then(setStatus)}>
            New token
          </Button>
        )}
      </div>
      {status.requireToken && (
        <div className="flex items-center gap-2 rounded-md border border-line bg-panel px-2.5 py-1.5">
          <span className="selectable min-w-0 flex-1 truncate font-mono text-caption text-muted" translate="no">
            {status.token}
          </span>
          <CopyIcon text={status.token} label="Copy token" />
        </div>
      )}
      {!settings.mcpRequireToken && (
        <p role="note" className="flex items-start gap-2 rounded-md border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-caption text-warn">
          <Warning size={14} className="mt-px shrink-0" aria-hidden="true" />
          <span>Without a token, any program running on this computer can use Cloth’s tools.</span>
        </p>
      )}
      <p className="text-caption text-dim">Only this computer can connect. Port {status.port} (Settings → MCP).</p>
    </div>
  )
}

function OtherAppsGet({ status }: { status: McpStatus }) {
  return (
    <div className="grid gap-2">
      <h3 className="text-ui font-semibold">
        What other apps get <span className="font-normal text-dim">{status.tools.length} tools</span>
      </h3>
      <ul className="flex flex-wrap gap-1.5" aria-label="Cloth’s tools for other apps">
        {status.tools.map((t) => (
          <li key={t.name} title={t.description} className="rounded-md border border-line bg-panel px-2 py-0.5 font-mono text-caption text-muted" translate="no">
            {t.name}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function CopyIcon({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-line bg-elev text-dim hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
      title={label}
      aria-label={done ? 'Copied' : label}
      onClick={() => {
        void navigator.clipboard.writeText(text)
        setDone(true)
        setTimeout(() => setDone(false), 1200)
      }}
    >
      {done ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
    </button>
  )
}
