import { useState } from 'react'
import clsx from 'clsx'
import { motion } from 'motion/react'
import { ArrowClockwise, Desktop, Plus, QrCode, SignOut, Trash } from '@phosphor-icons/react'
import { PAGE_NAV } from '@/lib/nav'
import { useApp, type Page } from '@/lib/store'
import { confirmAction } from '@/components/ui'
import { forgetPairing, pairWith, reconnectNow, switchPairing, useConnection } from './bridge'
import { desktopWord } from './compat'
import { canScan, scanQr } from './native'
import { PhoneButton, PhoneIconButton } from './parts'

const ON_TAB_BAR: Page[] = ['chat', 'boards']
export const MORE_PAGES = PAGE_NAV.filter((n) => !ON_TAB_BAR.includes(n.page))

export function MoreSheet({ page, onGo, pages }: { page: Page; onGo(p: Page): void; pages: boolean }) {
  const info = useConnection((s) => s.info)
  const state = useConnection((s) => s.state)
  const pairing = useConnection((s) => s.pairing)
  const pairings = useConnection((s) => s.pairings)
  const [adding, setAdding] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const word = desktopWord(info?.platform)
  const name = info?.desktop ?? pairing?.n

  const forget = async (id?: string, label?: string) => {
    const sure = await confirmAction(`This phone will stop connecting to ${label ?? 'this computer'}. To use it again, pair it from Settings › Phone there.`, {
      title: `Forget ${label ?? 'this computer'}?`,
      confirmLabel: 'Forget',
      danger: true
    })
    if (sure) await forgetPairing(id)
  }

  const pairNew = async (raw: string) => {
    setBusy(true)
    setErr(null)
    try {
      await pairWith(raw)
      setAdding(false)
      setCode('')
      useApp.getState().toast('Paired and connected', 'ok')
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const scan = async () => {
    try {
      const text = await scanQr()
      if (text) await pairNew(text)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="space-y-5 pb-4">
      {pages && (
        <div className="grid grid-cols-2 gap-2.5">
          {MORE_PAGES.map(({ page: p, label, icon: I, matches }) => {
            const on = matches.includes(page)
            return (
              <motion.button
                key={p}
                type="button"
                whileTap={{ scale: 0.95 }}
                onClick={() => onGo(p)}
                aria-current={on ? 'page' : undefined}
                className={clsx('flex min-w-0 flex-col items-center gap-2 rounded-xl border px-1 py-4 text-ui font-medium', on ? 'border-crimson-line bg-crimson-soft text-fg' : 'border-line bg-elev text-muted')}
              >
                <I size={24} weight={on ? 'fill' : 'regular'} className={on ? 'text-crimson-hi' : ''} />
                <span className="max-w-full truncate">{label}</span>
              </motion.button>
            )
          })}
        </div>
      )}

      <section aria-label={`Your ${word}`} className="rounded-xl border border-line bg-elev p-4">
        <div className="flex items-center gap-3">
          <Desktop size={22} className="shrink-0 text-muted" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-body font-semibold">{name ?? `Your ${word}`}</div>
            <div className="flex items-center gap-1.5 text-caption text-dim">
              <span className={clsx('h-1.5 w-1.5 shrink-0 rounded-full', state === 'online' ? 'bg-ok' : state === 'connecting' ? 'bg-warn' : 'bg-danger')} />
              <span className="min-w-0 truncate">{state === 'online' ? `Connected, ${info?.host}${info?.version ? `, Cloth ${info.version}` : ''}` : state === 'connecting' ? 'Connecting…' : 'Offline'}</span>
            </div>
          </div>
          <PhoneButton className="shrink-0 px-3 text-ui" aria-expanded={adding} onClick={() => setAdding((a) => !a)}>
            <Plus size={14} /> Add
          </PhoneButton>
        </div>

        {pairings.length > 1 && (
          <div className="mt-3 border-t border-line pt-3">
            <div className="text-ui font-semibold text-muted">Saved computers</div>
            {pairings.map((p) => {
              const active = p.id === pairing?.id
              return (
                <div key={p.id} className="flex items-center gap-2">
                  <button type="button" aria-pressed={active} onClick={() => void switchPairing(p.id)} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left text-body">
                    <span className={clsx('h-1.5 w-1.5 shrink-0 rounded-full', active ? 'bg-crimson-hi' : 'bg-dim/40')} />
                    <span className={clsx('truncate', active ? 'font-medium text-fg' : 'text-muted')}>{p.n}</span>
                    {active && <span className="shrink-0 text-micro font-medium text-crimson-text">Active</span>}
                  </button>
                  {!active && (
                    <PhoneIconButton aria-label={`Remove ${p.n}`} className="text-danger-hi hover:bg-danger-soft active:bg-danger-soft" onClick={() => void forget(p.id, p.n)}>
                      <Trash size={16} />
                    </PhoneIconButton>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {adding && (
          <div className="mt-3 space-y-2 border-t border-line pt-3">
            <label className="block space-y-1.5 text-ui text-muted">
              <span>Pairing code</span>
              <textarea
                value={code}
                onChange={(e) => setCode(e.target.value)}
                rows={2}
                placeholder="cloth://pair?d=…"
                className="block w-full resize-none rounded-lg border border-line-strong bg-bg px-3 py-2 font-mono text-caption text-fg outline-none placeholder:text-dim focus:border-crimson-line"
              />
            </label>
            {err && (
              <div role="alert" className="text-ui text-danger-hi">
                {err}
              </div>
            )}
            <div className="flex gap-2">
              {canScan && (
                <PhoneButton className="flex-1" disabled={busy} onClick={() => void scan()}>
                  <QrCode size={16} /> Scan QR
                </PhoneButton>
              )}
              <PhoneButton tone="primary" className="flex-1" busy={busy} disabled={!code.trim()} onClick={() => void pairNew(code)}>
                {busy ? 'Pairing…' : 'Pair and switch'}
              </PhoneButton>
            </div>
          </div>
        )}

        <div className="mt-3 flex flex-col gap-2">
          <PhoneButton onClick={reconnectNow} disabled={state === 'online'} className="w-full px-2">
            <ArrowClockwise size={16} /> Reconnect
          </PhoneButton>
          <PhoneButton tone="danger" onClick={() => void forget(pairing?.id, name)} className="w-full px-2">
            <SignOut size={16} /> Forget {word}
          </PhoneButton>
        </div>
      </section>
    </div>
  )
}
