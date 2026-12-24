import { useState } from 'react'
import clsx from 'clsx'
import { ArrowClockwise, CaretRight, LockSimple, Plug, Plus, Warning } from '@phosphor-icons/react'
import type { AppAccess, McpApp, McpStatus } from '@shared/types'
import { appName } from '@shared/mcp-setup'
import { api } from '@/lib/api'
import { isMobile } from '@/lib/platform'
import { attempt, useApp } from '@/lib/store'
import { timeAgo } from '@/lib/format'
import { Badge, Button, Switch, confirmAction } from '@/components/ui'
import { AccessSwitches, ConnectApp, type ConnectWhat } from './ConnectApp'
import { CopyIcon } from './CopyIcon'

export function ShareCard({ status, setStatus }: { status: McpStatus; setStatus(s: McpStatus): void }) {
  const on = useApp((s) => s.settings?.mcpEnabled ?? false)
  const updateSettings = useApp((s) => s.updateSettings)
  const [connecting, setConnecting] = useState<ConnectWhat | null>(null)
  const refused = status.refused
  return (
    <section aria-labelledby="mcp-share" className="grid content-start gap-4 rounded-xl border border-line bg-elev p-4">
      <div className="grid gap-1.5">
        <div className="flex items-center justify-between gap-3">
          <h2 id="mcp-share" className="text-section font-semibold">
            Let other apps use Cloth
          </h2>
          <Switch checked={on} onChange={(v) => void updateSettings({ mcpEnabled: v })} ariaLabel="Let other apps use Cloth" />
        </div>
        <p className="text-ui text-muted">Your editor can search your knowledge and start automations.</p>
      </div>

      {on && !status.running && (
        <p role="status" className="text-ui text-warn">
          {status.error ?? 'Starting…'}
        </p>
      )}

      <div className="grid gap-0.5 rounded-card border border-line bg-panel px-3 py-2.5">
        <div className="flex items-center gap-2 text-ui font-semibold">
          <LockSimple size={14} className="shrink-0 text-ok" aria-hidden="true" />
          Each app needs its own key
        </div>
        <p className="text-caption text-muted">Only apps you connect here can get in, and only from this computer.</p>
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

      <div className="grid gap-2">
        <h3 className="text-ui font-semibold">Connected apps</h3>
        {status.apps.length > 0 ? (
          <ul className="divide-y divide-line border-y border-line">
            {status.apps.map((a, i) => (
              <AppRow key={a.id} app={a} first={i === 0} setStatus={setStatus} onKey={() => setConnecting({ id: a.id, name: appName(a.name) })} />
            ))}
          </ul>
        ) : (
          <p className="text-ui text-dim">None yet.</p>
        )}
        {isMobile ? (
          <p className="text-caption text-dim">Connect apps and change what they can do in Cloth on your computer.</p>
        ) : (
          <div>
            <Button icon={<Plus size={13} />} onClick={() => setConnecting({})}>
              Connect an app
            </Button>
          </div>
        )}
      </div>

      <details className="group border-t border-line pt-3">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded text-ui text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
          <CaretRight size={12} className="transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
          Advanced
        </summary>
        <div className="grid gap-3 pt-3">
          <div className="flex items-center gap-2">
            <code className="selectable min-w-0 flex-1 truncate font-mono text-caption text-muted" translate="no">
              {status.url}
            </code>
            <CopyIcon text={status.url} label="Copy address" />
            {on && (
              <Button size="sm" icon={<ArrowClockwise size={12} />} onClick={() => void attempt(() => api.mcp.restart()).then((s) => s && setStatus(s))}>
                Restart
              </Button>
            )}
          </div>
          <p className="text-caption text-dim">Change the port in Settings.</p>
          <div className="grid gap-1.5">
            <h4 className="text-caption font-semibold">Cloth’s tools for other apps ({status.tools.length})</h4>
            <ul className="flex flex-wrap gap-1.5" aria-label="Cloth’s tools for other apps">
              {status.tools.map((t) => (
                <li key={t.name} translate="no">
                  <Badge title={t.description} className="font-mono">
                    {t.name}
                  </Badge>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </details>

      {connecting && <ConnectApp what={connecting} url={status.url} onClose={() => setConnecting(null)} onStatus={setStatus} />}
    </section>
  )
}

function AppRow({ app, first, setStatus, onKey }: { app: McpApp; first: boolean; setStatus(s: McpStatus): void; onKey(): void }) {
  const [open, setOpen] = useState(first)
  const name = appName(app.name)
  const setAccess = (can: AppAccess) => void attempt(() => api.mcp.setAppAccess(app.id, can)).then((s) => s && setStatus(s))
  const disconnect = async () => {
    if (!(await confirmAction(`${name} can’t use Cloth until you connect it again with a new key.`, { title: `Disconnect ${name}?`, confirmLabel: 'Disconnect', danger: true }))) return
    const next = await attempt(() => api.mcp.disconnectApp(app.id))
    if (next) setStatus(next)
  }
  return (
    <li className="grid gap-2.5 py-3">
      <div className="flex items-center gap-3">
        <Plug size={16} className="shrink-0 text-muted" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-ui font-semibold" title={app.name}>
            {name}
          </div>
          <div className="text-caption text-muted">{app.lastUsedAt ? `Used ${timeAgo(app.lastUsedAt)}` : 'Not used yet'}</div>
        </div>
        {!isMobile && (
          <Button size="sm" variant="ghost" aria-label={`Disconnect ${name}`} onClick={() => void disconnect()}>
            Disconnect
          </Button>
        )}
      </div>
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
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 justify-self-start rounded text-caption text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
      >
        <CaretRight size={11} className={clsx('transition-transform motion-reduce:transition-none', open && 'rotate-90')} aria-hidden="true" />
        What {name} can do
      </button>
      {open && <AccessSwitches can={app.can} onChange={setAccess} disabled={isMobile} />}
    </li>
  )
}
