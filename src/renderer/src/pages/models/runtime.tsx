import type { ReactNode } from 'react'
import clsx from 'clsx'
import type { Icon } from '@phosphor-icons/react'

export function RuntimeCard({ icon: CardIcon, name, state, tone, action, children }: { icon: Icon; name: string; state: string; tone: 'ok' | 'off'; action?: ReactNode; children?: ReactNode }) {
  return (
    <section aria-label={name} className="rounded-xl border border-line bg-card px-4 pb-1">
      <div className="flex min-h-[60px] items-center gap-3 py-2">
        <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-elev text-muted">
          <CardIcon size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-ui font-semibold text-fg">{name}</h3>
          <p className={clsx('flex items-center gap-1.5 text-caption', tone === 'ok' ? 'text-ok' : 'text-muted')} aria-live="polite">
            <span aria-hidden="true" className={clsx('h-1.5 w-1.5 shrink-0 rounded-full', tone === 'ok' ? 'bg-ok' : 'bg-line-strong')} />
            {state}
          </p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

export function RuntimeRow({ label, value, note, htmlFor, stack = false, children }: { label: string; value?: ReactNode; note?: ReactNode; htmlFor?: string; stack?: boolean; children?: ReactNode }) {
  const Label = htmlFor ? 'label' : 'span'
  return (
    <div className={clsx('border-t border-line py-1.5', stack ? 'grid gap-2 pb-3 pt-2.5' : 'flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1.5')}>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        <Label {...(htmlFor ? { htmlFor } : {})} className="text-ui text-muted">
          {label}
        </Label>
        {value && (
          <span className="min-w-0 truncate font-mono text-caption font-medium text-fg" translate="no">
            {value}
          </span>
        )}
        {note && <span className="text-caption text-dim">{note}</span>}
      </span>
      {children}
    </div>
  )
}
