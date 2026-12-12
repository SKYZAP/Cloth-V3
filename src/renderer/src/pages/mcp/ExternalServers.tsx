import { useEffect, useState } from 'react'
import type { McpClientConfig, McpClientStatus, McpPreset } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { Button, confirmAction } from '@/components/ui'
import { Editor } from '@/components/Editor'
import { mcpServerJson, parseMcpServers, type McpServerEntry } from '@shared/mcp-config'

const newId = () => `mcs_${Math.random().toString(36).slice(2, 10)}`
export const STATE: Record<McpClientStatus['state'], { label: string; dot: string }> = {
  off: { label: 'Stopped', dot: 'bg-line-strong' },
  starting: { label: 'Starting…', dot: 'bg-warn animate-pulse motion-reduce:animate-none' },
  ready: { label: 'Running', dot: 'bg-ok' },
  error: { label: 'Failed', dot: 'bg-danger' },
  auth: { label: 'Needs sign-in', dot: 'bg-warn' }
}

const quote = (w: string) => (/\s/.test(w) ? `"${w}"` : w)
/** What a server is: its command line, or its address for a server reached over HTTP. */
const SECRET = /token|key|secret|password|auth/i
/** An address with token-like query values hidden (Penpot's key travels in the address). */
function maskUrl(url: string): string {
  try {
    const u = new URL(url)
    for (const k of [...u.searchParams.keys()]) if (SECRET.test(k)) u.searchParams.set(k, '•••')
    return u.toString().replace(/%E2%80%A2/g, '•')
  } catch {
    return url
  }
}
/** How a server is started, for display: secrets in addresses and after --token-like flags are hidden. */
export const commandLine = (c: Pick<McpClientConfig, 'command' | 'args' | 'transport' | 'url'>) => {
  if (c.transport === 'http') return maskUrl(c.url ?? '')
  const args = c.args.map((a, i) => {
    const flag = /^(--?[\w-]+)=(.*)$/.exec(a)
    if (flag && SECRET.test(flag[1])) return `${flag[1]}=•••`
    if (i > 0 && /^--?[\w-]+$/.test(c.args[i - 1]) && SECRET.test(c.args[i - 1])) return '•••'
    return /^https?:\/\//.test(a) ? maskUrl(a) : a
  })
  return [c.command, ...args].map(quote).join(' ')
}

/** One line on what a server is: its preset's description, else where it lives or what it runs. */
export function aboutOf(c: Pick<McpClientConfig, 'name' | 'transport' | 'url' | 'command' | 'args'>, presets: McpPreset[]): string {
  const known = presets.find((p) => p.name === c.name)?.about
  if (known) return known
  if (c.transport === 'http') {
    try {
      return `A server at ${new URL(c.url ?? '').host}`
    } catch {
      return 'A server at a web address'
    }
  }
  const pkg = c.args.find((a) => !a.startsWith('-'))
  return pkg ? `Runs ${pkg} on this computer` : `Runs ${c.command} on this computer`
}

/** External MCP servers Cloth connects to (configs live in settings), with their live status. */
export function useExternalServers() {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const [status, setStatus] = useCachedState<McpClientStatus[]>('mcp:clients', [])
  const [presets, setPresets] = useCachedState<McpPreset[]>('mcp:presets', [])
  const load = () => void api.mcp.clients().then(setStatus)
  useEffect(() => {
    load()
    void api.mcp.clientPresets().then(setPresets)
    // Servers may have been added while this page was closed.
    void api.settings.get().then((fresh) => useApp.setState({ settings: fresh }))
  }, [])
  // The list itself comes from the settings (refreshed app-wide on 'mcpClients'); this reloads the live status.
  useEvent('mcpClients', load)
  const configs = settings?.mcpClients ?? []
  /** The server list as it is now: several adds in a row (a pasted config) each build on the last. */
  const current = () => useApp.getState().settings?.mcpClients ?? []

  const save = async (next: McpClientConfig[]) => {
    await updateSettings({ mcpClients: next })
    load()
  }
  const patch = (id: string, p: Partial<McpClientConfig>) => void save(current().map((c) => (c.id === id ? { ...c, ...p } : c)))
  /** Adds a server and starts it right away, so problems show up here rather than in a chat. Returns its id. */
  const add = async (c: Omit<McpClientConfig, 'id'>) => {
    const id = newId()
    await save([...current(), { ...c, id }])
    void attempt(() => api.mcp.startClient(id)).then(load)
    return id
  }
  const remove = async (c: McpClientConfig) => {
    if (!(await confirmAction(`Chats stop getting the “${c.name}” tools.`, { title: `Remove ${c.name}?`, confirmLabel: 'Remove', danger: true }))) return false
    await save(current().filter((x) => x.id !== c.id))
    return true
  }
  const restart = (id: string) => void attempt(() => api.mcp.stopClient(id).then(() => api.mcp.startClient(id))).then(load)
  /** Opens the server's sign-in in the browser; it connects once the user is back. */
  const signIn = (id: string) => void attempt(() => api.mcp.signInClient(id)).then(load)
  const signOut = (id: string) => void attempt(() => api.mcp.signOutClient(id)).then(load)
  const stateOf = (c: McpClientConfig): McpClientStatus['state'] => (c.enabled ? (status.find((s) => s.id === c.id)?.state ?? 'off') : 'off')
  const unused = presets.filter((p) => !configs.some((c) => c.name === p.name))
  return { configs, status, presets, unused, patch, add, remove, restart, signIn, signOut, stateOf }
}

export type ExternalServers = ReturnType<typeof useExternalServers>

const EXAMPLE = `{
  "playwright": {
    "type": "stdio",
    "command": "npx",
    "args": ["@playwright/mcp@latest"]
  }
}`

/**
 * A server as standard JSON, the way Claude Desktop, Cursor and VS Code write it: a program
 * (`"type": "stdio"`, command, args, env) or a web address (`"type": "http"`, url, headers).
 * Adding takes one server or several pasted at once, including a whole "mcpServers" block.
 */
export function ServerForm({ initial, taken, onSave, onCancel }: { initial?: McpClientConfig; taken: string[]; onSave(servers: McpServerEntry[]): void; onCancel?(): void }) {
  const saved = initial ? mcpServerJson(initial) : ''
  const [text, setText] = useState(saved)
  // Follow changes made elsewhere (another window, the phone, an import).
  useEffect(() => setText(saved), [saved])
  const parsed = parseMcpServers(text)
  const clash = parsed.servers.find((x) => taken.includes(x.name))
  const error = !text.trim() ? null : (parsed.error ?? (clash ? `There’s already a server called “${clash.name}”. Pick another name.` : initial && parsed.servers.length > 1 ? 'Edit one server here. Add the others with Add server.' : null))
  const valid = !!text.trim() && !error
  const dirty = text !== saved
  const tidy = () => {
    try {
      const src = text.trim().startsWith('"') ? `{${text.trim().replace(/,\s*$/, '')}}` : text
      setText(JSON.stringify(JSON.parse(src), null, 2))
    } catch {
      /* not JSON yet: leave it as written */
    }
  }
  const kinds = parsed.servers.map((x) => `${x.name} (${x.transport === 'http' ? 'web address' : 'program'})`)
  return (
    <div className="grid gap-2">
      <div className="h-[220px] overflow-hidden rounded-card border border-line bg-bg focus-within:border-crimson-line" onBlur={tidy}>
        <Editor value={text} onChange={setText} lang="json" placeholder={EXAMPLE} />
      </div>
      <div aria-live="polite" className="min-h-4 text-caption">
        {error ? (
          <span className="text-danger-hi">{error}</span>
        ) : valid && !initial ? (
          <span className="text-dim">Adds {kinds.join(', ')}.</span>
        ) : (
          <span className="text-dim">
            A program: <code className="font-mono">{'"type": "stdio"'}</code> with <code className="font-mono">command</code>, <code className="font-mono">args</code> and <code className="font-mono">env</code>. A web address: <code className="font-mono">{'"type": "http"'}</code> (or <code className="font-mono">"sse"</code>) with <code className="font-mono">url</code> and <code className="font-mono">headers</code>; servers that sign in through the browser need nothing else, and <code className="font-mono">oauth</code> takes a <code className="font-mono">clientId</code> and <code className="font-mono">callbackPort</code> when one needs them. <code className="font-mono">{'${VAR}'}</code> reads an environment variable. Paste a whole <code className="font-mono">mcpServers</code> block to add several.
          </span>
        )}
      </div>
      {dirty && (
        <div className="flex justify-end gap-2">
          {onCancel && (
            <Button size="sm" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          )}
          {initial && (
            <Button size="sm" variant="ghost" onClick={() => setText(saved)}>
              Undo changes
            </Button>
          )}
          <Button size="sm" variant="primary" disabled={!valid} onClick={() => onSave(parsed.servers)}>
            {initial ? 'Save' : parsed.servers.length > 1 ? `Add ${parsed.servers.length} servers` : 'Add server'}
          </Button>
        </div>
      )}
    </div>
  )
}
