import { useState } from 'react'
import clsx from 'clsx'
import { ArrowClockwise, CaretDown, Plus, ShareNetwork, Warning } from '@phosphor-icons/react'
import type { AppAccess, McpApp, McpStatus } from '@shared/types'
import { appName } from '@shared/mcp-setup'
import { api } from '@/lib/api'
import { isMobile } from '@/lib/platform'
import { attempt, useApp } from '@/lib/store'
import { timeAgo } from '@/lib/format'
import { plural } from '@shared/text'
import { Button, Modal, Switch, confirmAction } from '@/components/ui'
import { ABILITIES, AccessSwitches, ConnectApp, type ConnectWhat } from './ConnectApp'
import { CopyIcon } from './CopyIcon'

export function ShareBar({ status, setStatus }: { status: McpStatus; setStatus(s: McpStatus): void }) {
  const on = useApp((s) => s.settings?.mcpEnabled ?? false)
  const updateSettings = useApp((s) => s.updateSettings)
  const [connecting, setConnecting] = useState<ConnectWhat | null>(null)
  const [openApp, setOpenApp] = useState<string | null>(null)
  const [showTools, setShowTools] = useState(!isMobile)
  const refused = status.refused
  const app = status.apps.find((a) => a.id === openApp)
  const state = !on ? { label: 'Off', tone: 'text-dim', dot: 'bg-line-strong' } : status.running ? { label: 'On', tone: 'text-ok', dot: 'bg-ok' } : status.error ? { label: 'Not running', tone: 'text-danger-hi', dot: 'bg-danger' } : { label: 'Starting…', tone: 'text-warn', dot: 'bg-warn' }

  const disconnect = async (a: McpApp) => {
    const name = appName(a.name)
    setOpenApp(null)
    if (!(await confirmAction(`${name} can’t use Cloth until you connect it again with a new key.`, { title: `Disconnect ${name}?`, confirmLabel: 'Disconnect', danger: true }))) return setOpenApp(a.id)
    const next = await attempt(() => api.mcp.disconnectApp(a.id))
    if (next) setStatus(next)
  }

  return (
    <section aria-labelledby="mcp-share" className="grid gap-4 rounded-[14px] border border-line bg-elev p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <span aria-hidden="true" className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-[10px] bg-elev-2 text-fg">
          <ShareNetwork size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="mcp-share" className="text-section font-semibold">
            Use Cloth inside other apps
          </h2>
          <p role="status" className={clsx('flex items-center gap-1.5 text-caption', state.tone)}>
            <span className={clsx('h-2 w-2 rounded-full', state.dot)} aria-hidden="true" />
            {state.label}
          </p>
        </div>
        {!isMobile && (
          <Button icon={<Plus size={13} />} onClick={() => setConnecting({})}>
            Connect an app
          </Button>
        )}
        <Switch checked={on} onChange={(v) => void updateSettings({ mcpEnabled: v })} ariaLabel="Use Cloth inside other apps" />
      </div>

      {refused && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-card border border-warn/35 bg-warn/5 px-3 py-2.5 text-ui">
          <Warning size={15} className="shrink-0 text-warn" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            {appName(refused.name)} tried to connect {refused.withKey ? 'with a key Cloth doesn’t know' : 'without a key'}, {timeAgo(refused.at)}.
          </span>
          {!isMobile && (
            <Button size="sm" onClick={() => setConnecting({ name: refused.name })}>
              Connect it
            </Button>
          )}
        </div>
      )}

      {status.apps.length > 0 && (
        <ul aria-label="Apps using Cloth" className="flex flex-wrap gap-2">
          {status.apps.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                aria-label={`Manage ${appName(a.name)}`}
                onClick={() => setOpenApp(a.id)}
                className="flex h-9 items-center gap-2 rounded-md border border-line-strong bg-panel px-3 text-ui font-medium outline-none hover:bg-card focus-visible:ring-2 focus-visible:ring-crimson-line"
              >
                {a.withoutKey && <Warning size={14} className="text-warn" aria-hidden="true" />}
                {appName(a.name)}
                <span className="font-normal text-dim">{a.lastUsedAt ? timeAgo(a.lastUsedAt) : 'Not used yet'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="grid gap-3 border-t border-line pt-3">
        <button type="button" aria-expanded={showTools} onClick={() => setShowTools(!showTools)} className="flex items-center gap-1.5 justify-self-start rounded text-ui font-medium text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
          {plural(status.tools.length, 'tool')} other apps get
          <CaretDown size={12} className={clsx('text-muted transition-transform motion-reduce:transition-none', !showTools && '-rotate-90')} aria-hidden="true" />
        </button>
        {showTools && (
          <div className={clsx('grid gap-x-6 gap-y-3', !on && 'opacity-60')}>
            {ABILITIES.map((ability) => (
              <div key={ability.id} className="grid grid-cols-[210px_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1.5 max-[760px]:grid-cols-1">
                <h3 className="text-caption text-muted">{ability.label}</h3>
                <ul aria-label={ability.label} className="flex flex-wrap gap-1.5">
                  {status.tools
                    .filter((t) => t.needs === ability.id)
                    .map((t) => (
                      <li key={t.name} title={t.description} translate="no" className="rounded-md bg-elev-2 px-2 py-0.5 font-mono text-caption text-fg/90">
                        {t.name}
                      </li>
                    ))}
                </ul>
              </div>
            ))}
            {on && (
              <div className="flex items-center gap-2">
                <code className="selectable min-w-0 truncate font-mono text-caption text-muted" translate="no">
                  {status.url}
                </code>
                <CopyIcon text={status.url} label="Copy address" />
                <Button size="sm" variant="ghost" icon={<ArrowClockwise size={12} />} onClick={() => void attempt(() => api.mcp.restart()).then((s) => s && setStatus(s))}>
                  Restart
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {app && (
        <AppDialog
          app={app}
          onClose={() => setOpenApp(null)}
          setStatus={setStatus}
          onDisconnect={() => void disconnect(app)}
          onKey={() => {
            setOpenApp(null)
            setConnecting({ id: app.id, name: appName(app.name) })
          }}
        />
      )}
      {connecting && <ConnectApp what={connecting} url={status.url} onClose={() => setConnecting(null)} onStatus={setStatus} />}
    </section>
  )
}

function AppDialog({ app, onClose, setStatus, onDisconnect, onKey }: { app: McpApp; onClose(): void; setStatus(s: McpStatus): void; onDisconnect(): void; onKey(): void }) {
  const name = appName(app.name)
  const setAccess = (can: AppAccess) => void attempt(() => api.mcp.setAppAccess(app.id, can)).then((s) => s && setStatus(s))
  return (
    <Modal
      open
      onClose={onClose}
      width={480}
      title={name}
      footer={
        !isMobile && (
          <Button variant="ghost" className="!text-danger-hi hover:!bg-danger-soft" onClick={onDisconnect}>
            Disconnect {name}
          </Button>
        )
      }
    >
      <div className="grid gap-4">
        {app.withoutKey && (
          <div className="flex flex-wrap items-center gap-2 rounded-card border border-warn/35 bg-warn/5 px-3 py-2 text-caption">
            <span className="min-w-[180px] flex-1">{app.hasKey ? 'Key made, but it hasn’t used it yet. It still gets in without one.' : 'It connected before keys existed, so it still gets in without one.'}</span>
            {!isMobile && (
              <Button size="sm" onClick={onKey}>
                {app.hasKey ? 'Make a new key' : 'Give it a key'}
              </Button>
            )}
          </div>
        )}
        <h3 className="text-ui font-semibold">What {name} may do</h3>
        <AccessSwitches can={app.can} onChange={setAccess} disabled={isMobile} />
        {isMobile && <p className="text-caption text-dim">Change this in Cloth on your computer.</p>}
      </div>
    </Modal>
  )
}
