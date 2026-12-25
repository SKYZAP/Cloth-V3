import { useState } from 'react'
import clsx from 'clsx'
import { ArrowClockwise, ArrowLeft, PencilSimple, Trash } from '@phosphor-icons/react'
import type { McpClientConfig, McpRules } from '@shared/types'
import { rulesOf, withRule } from '@shared/mcp-rules'
import { Button, IconButton, Modal, Segmented, Switch } from '@/components/ui'
import { ServerForm, aboutOf, commandLine, type ExternalServers } from './ExternalServers'
import { GuidedServerForm } from './GuidedServerForm'
import { AppTile, TONE, stateOf, toolsOf } from './ServerBoard'

const GROUPS: { id: keyof McpRules; label: string }[] = [
  { id: 'read', label: 'Look things up' },
  { id: 'change', label: 'Make changes' }
]
const FIRST = 10

export function ConnectionDialog({ config: c, servers, onClose, onReopen }: { config: McpClientConfig; servers: ExternalServers; onClose(): void; onReopen(): void }) {
  const [editing, setEditing] = useState(false)
  const st = servers.status.find((s) => s.id === c.id)
  const state = servers.stateOf(c)
  const look = stateOf(c, servers)
  const tools = toolsOf(c, servers)
  const known = tools.length > 0

  const remove = async () => {
    onClose()
    if (!(await servers.remove(c))) onReopen()
  }

  if (editing)
    return (
      <Modal
        open
        onClose={onClose}
        width={580}
        title={
          <span className="flex items-center gap-2">
            <IconButton aria-label={`Back to ${c.name}`} onClick={() => setEditing(false)}>
              <ArrowLeft size={15} />
            </IconButton>
            Edit {c.name}
          </span>
        }
      >
        <EditConnection config={c} servers={servers} onDone={() => setEditing(false)} />
      </Modal>
    )

  return (
    <Modal
      open
      onClose={onClose}
      width={580}
      title={c.name}
      footer={
        <>
          <Button variant="ghost" className="mr-auto !text-danger-hi hover:!bg-danger-soft" icon={<Trash size={13} />} onClick={() => void remove()}>
            Remove
          </Button>
          {c.enabled && state !== 'auth' && (
            <Button icon={<ArrowClockwise size={13} />} disabled={state === 'starting'} onClick={() => servers.restart(c.id)}>
              Restart
            </Button>
          )}
          <Button icon={<PencilSimple size={13} />} onClick={() => setEditing(true)}>
            Edit
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
        <div className="flex items-center gap-4">
          <AppTile name={c.name} size={56} />
          <div className="min-w-0 flex-1">
            <p className="break-words text-ui">{aboutOf(c, servers.presets)}</p>
            <p role="status" className={clsx('mt-1 flex items-center gap-1.5 text-caption', TONE[look.tone])}>
              <span className={clsx('h-2 w-2 rounded-full', look.dot)} aria-hidden="true" />
              {state === 'auth' && c.enabled ? 'Needs you to sign in' : look.short}
            </p>
          </div>
          <Switch checked={c.enabled} onChange={(enabled) => servers.patch(c.id, { enabled })} ariaLabel={`Use ${c.name} in chats`} />
        </div>

        {state === 'auth' && c.enabled && (
          <div className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-elev px-3 py-2.5 text-caption text-muted">
            <span className="min-w-0 flex-1">{c.name}’s sign-in page opens in your browser.</span>
            <Button variant="primary" onClick={() => servers.signIn(c.id)}>
              Sign in
            </Button>
          </div>
        )}
        {st?.state === 'error' && st.error && (
          <div role="alert" className="grid gap-1.5 rounded-card border border-danger-line bg-danger-soft px-3 py-2 text-caption">
            <div className="selectable max-h-[140px] overflow-y-auto whitespace-pre-wrap break-words font-mono text-danger-hi">{st.error}</div>
            <div className="text-muted">{c.transport === 'http' ? 'Check the address and token under Edit, then restart it.' : 'Check the program and its arguments under Edit, then restart it.'}</div>
          </div>
        )}

        <section aria-labelledby="may-do" className="grid gap-2.5">
          <h3 id="may-do" className="text-ui font-semibold">
            What Cloth may do
          </h3>
          <div className="divide-y divide-line rounded-[12px] border border-line">
            {GROUPS.map((g) => ({ ...g, tools: tools.filter((t) => !!t.readOnly === (g.id === 'read')) }))
              .filter((g) => !known || g.tools.length)
              .map((g) => (
                <div key={g.id} role="group" aria-label={g.label} className="grid gap-2.5 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-ui font-medium">{g.label}</span>
                    <Segmented
                      value={rulesOf(c)[g.id]}
                      onChange={(rule) => servers.patch(c.id, withRule(c, g.id, rule))}
                      items={[
                        { value: 'allow', label: 'Allow' },
                        { value: 'ask', label: 'Ask first' },
                        { value: 'off', label: 'Off' }
                      ]}
                    />
                  </div>
                  {g.tools.length > 0 && <ToolNames tools={g.tools} off={rulesOf(c)[g.id] === 'off'} />}
                </div>
              ))}
          </div>
        </section>

        <div className="flex items-center gap-3 text-caption text-dim">
          <code className="min-w-0 flex-1 truncate font-mono" translate="no" title={commandLine(c)}>
            {commandLine(c)}
          </code>
          {c.transport === 'http' && st?.signedIn && (
            <Button size="sm" variant="ghost" onClick={() => servers.signOut(c.id)}>
              Sign out
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}

function ToolNames({ tools, off }: { tools: { name: string; description: string }[]; off: boolean }) {
  const [all, setAll] = useState(false)
  const shown = all ? tools : tools.slice(0, FIRST)
  return (
    <ul className={clsx('flex flex-wrap gap-1.5', off && 'opacity-50')}>
      {shown.map((t) => (
        <li key={t.name} title={t.description.split('\n')[0]} translate="no" className="max-w-full truncate rounded-md bg-elev-2 px-2 py-0.5 font-mono text-caption text-muted">
          {t.name}
        </li>
      ))}
      {tools.length > shown.length && (
        <li>
          <button type="button" onClick={() => setAll(true)} className="rounded-md border border-line-strong px-2 py-0.5 text-caption text-fg hover:bg-elev-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
            {tools.length - shown.length} more
          </button>
        </li>
      )}
    </ul>
  )
}

function EditConnection({ config: c, servers, onDone }: { config: McpClientConfig; servers: ExternalServers; onDone(): void }) {
  const [asJson, setAsJson] = useState(false)
  const taken = servers.configs.filter((x) => x.id !== c.id).map((x) => x.name)
  return (
    <div className="grid content-start gap-3">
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
