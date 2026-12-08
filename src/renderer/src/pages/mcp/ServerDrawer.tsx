import { useState } from 'react'
import clsx from 'clsx'
import { ArrowClockwise, ArrowLeft, PencilSimple, Trash } from '@phosphor-icons/react'
import type { McpClientConfig } from '@shared/types'
import { Button, Segmented, Switch } from '@/components/ui'
import { ServerForm, aboutOf, commandLine, type ExternalServers } from './ExternalServers'
import { GuidedServerForm } from './GuidedServerForm'
import { TONE, stateOf, toolsOf } from './ServerBoard'

/** One server in the sidebar beside the list: what it's doing, its switches, its tools, and its connection. */
export function ServerDrawer({ config: c, servers }: { config: McpClientConfig; servers: ExternalServers }) {
  const [editing, setEditing] = useState(false)
  const st = servers.status.find((s) => s.id === c.id)
  const state = servers.stateOf(c)
  const look = stateOf(c, servers)
  const tools = toolsOf(c, servers)
  const live = st?.state === 'ready'
  const [filter, setFilter] = useState('')
  const q = filter.trim().toLowerCase()
  const shown = q ? tools.filter((t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)) : tools
  const long = !c.enabled
    ? 'Off. No chat gets its tools, and it isn’t started.'
    : state === 'ready'
      ? 'Running. Every chat can use its tools.'
      : state === 'starting'
        ? 'Starting…'
        : state === 'auth'
          ? `Sign in to ${c.name} to use its tools.`
          : state === 'error'
            ? `${look.short}.`
            : 'Not running. It starts when a chat uses one of its tools.'

  return (
    <>
      <div className="flex items-start gap-2 border-b border-line px-4 pb-3 pt-4">
        {editing && (
          <button onClick={() => setEditing(false)} aria-label="Back to the server" className="-ml-1 mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim hover:bg-elev-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
            <ArrowLeft size={15} />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-section font-semibold" translate="no">
              {editing ? `Edit ${c.name}` : c.name}
            </h2>
            {!editing && <span className="shrink-0 rounded-md border border-line px-1.5 py-px text-micro text-dim">{c.transport === 'http' ? 'Web' : 'Local'}</span>}
          </div>
          {!editing && (
            <>
              <p className="mt-0.5 text-caption text-muted">{aboutOf(c, servers.presets)}</p>
              <p role="status" className={clsx('mt-1.5 text-caption', TONE[look.tone])}>
                {long}
              </p>
            </>
          )}
        </div>
      </div>

      {editing ? (
        <EditConnection config={c} servers={servers} onDone={() => setEditing(false)} />
      ) : (
        <>
          <div className="grid gap-3 border-b border-line px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {state === 'auth' && c.enabled && (
                <Button size="sm" variant="primary" onClick={() => servers.signIn(c.id)}>
                  Sign in
                </Button>
              )}
              {c.enabled ? (
                state !== 'auth' && (
                  <Button size="sm" icon={state === 'ready' || state === 'error' ? <ArrowClockwise size={12} /> : undefined} disabled={state === 'starting'} onClick={() => servers.restart(c.id)}>
                    {state === 'ready' ? 'Restart' : state === 'error' ? 'Try again' : 'Start now'}
                  </Button>
                )
              ) : (
                <Button size="sm" onClick={() => servers.patch(c.id, { enabled: true })}>
                  Turn on
                </Button>
              )}
              <Switch checked={c.enabled} onChange={(enabled) => servers.patch(c.id, { enabled })} label="Use in chats" ariaLabel={`Use ${c.name} in chats`} />
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-caption text-muted">
              <span>Before a tool runs</span>
              <Segmented
                value={c.approval}
                onChange={(approval) => servers.patch(c.id, { approval })}
                items={[
                  { value: 'ask', label: 'Ask first' },
                  { value: 'auto', label: 'Just run' }
                ]}
              />
            </div>
            {state === 'auth' && c.enabled && <p className="text-caption text-dim">Sign in opens {c.name}’s sign-in page in your browser. Cloth keeps the sign-in, so you only do this once.</p>}
            {state === 'starting' && c.transport === 'http' && !st?.signedIn && <p className="text-caption text-dim">If your browser opened a sign-in page, finish signing in there.</p>}
            {st?.state === 'error' && st.error && (
              <div role="alert" className="rounded-[10px] border border-danger-line bg-danger-soft px-3 py-2 text-caption">
                <div className="selectable whitespace-pre-wrap break-words font-mono text-caption text-danger-hi">{st.error}</div>
                <div className="mt-1.5 text-muted">{c.transport === 'http' ? 'Check the address and token under Edit, then try again.' : 'Check the program and its arguments under Edit, then try again.'}</div>
              </div>
            )}
            {c.transport === 'http' && st?.signedIn && (
              <div className="flex flex-wrap items-center gap-3 text-caption text-muted">
                <span className="flex-1">Signed in through {c.name}’s own sign-in page.</span>
                <Button size="sm" variant="ghost" onClick={() => servers.signOut(c.id)}>
                  Sign out
                </Button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 px-4 pb-1 pt-3">
            <h3 className="text-ui font-semibold">Tools available</h3>
            <span className="text-caption tabular-nums text-dim">{tools.length || ''}</span>
            <span className="flex-1" />
            {tools.length > 8 && (
              <input
                type="search"
                aria-label={`Filter ${c.name}’s tools`}
                placeholder="Filter tools…"
                spellCheck={false}
                autoComplete="off"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                className="h-7 w-[160px] rounded-md border border-line bg-panel px-2 text-caption text-fg placeholder:text-dim focus:border-crimson-line focus:outline-none"
              />
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
            {tools.length > 0 && !live && <p className="px-1.5 pb-1 text-caption text-dim">From its last run.</p>}
            <ul className="grid">
              {shown.map((t) => (
                <li key={t.name} className="grid gap-0.5 rounded-md px-1.5 py-2 text-caption">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-mono text-fg/90" translate="no" title={t.name}>
                      {t.name}
                    </span>
                    {'readOnly' in t && t.readOnly && <span className="shrink-0 rounded-[5px] bg-ok/10 px-1.5 py-px text-micro text-ok">Reads only</span>}
                  </span>
                  {t.description && <span className="line-clamp-2 leading-snug text-dim">{t.description.split('\n')[0]}</span>}
                </li>
              ))}
            </ul>
            {!tools.length && <p className="px-1.5 py-2 text-caption text-dim">{state === 'auth' ? 'Sign in to see its tools.' : 'Start it to see its tools.'}</p>}
            {tools.length > 0 && !shown.length && <p className="px-1.5 py-2 text-caption text-dim">No tool matches “{filter.trim()}”.</p>}
          </div>

          <div className="flex items-center gap-2 border-t border-line px-4 py-2.5">
            <code className="min-w-0 flex-1 truncate font-mono text-caption text-dim" translate="no" title={commandLine(c)}>
              {commandLine(c)}
            </code>
            <Button size="sm" variant="outline" icon={<PencilSimple size={12} />} onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button size="sm" variant="ghost" className="!text-danger-hi hover:!bg-danger-soft" icon={<Trash size={12} />} onClick={() => void servers.remove(c)}>
              Remove…
            </Button>
          </div>
        </>
      )}
    </>
  )
}

function EditConnection({ config: c, servers, onDone }: { config: McpClientConfig; servers: ExternalServers; onDone(): void }) {
  const [asJson, setAsJson] = useState(false)
  const taken = servers.configs.filter((x) => x.id !== c.id).map((x) => x.name)
  return (
    <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-4 py-4">
      <Segmented
        value={asJson ? 'json' : 'fields'}
        onChange={(v) => setAsJson(v === 'json')}
        items={[
          { value: 'fields', label: 'Fields' },
          { value: 'json', label: 'JSON' }
        ]}
      />
      {asJson ? (
        <ServerForm
          initial={c}
          taken={taken}
          onSave={([next]) => {
            servers.patch(c.id, { oauth: undefined, ...next })
            onDone()
          }}
          onCancel={onDone}
        />
      ) : (
        <GuidedServerForm
          initial={c}
          taken={taken}
          onSave={(next) => {
            servers.patch(c.id, next)
            onDone()
          }}
          onCancel={onDone}
        />
      )}
    </div>
  )
}
