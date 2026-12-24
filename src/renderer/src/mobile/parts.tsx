import type { ButtonHTMLAttributes, ReactNode } from 'react'
import clsx from 'clsx'
import { Spinner } from '@/components/ui'

const TONE = {
  primary: 'bg-crimson text-white active:bg-crimson-hi',
  plain: 'border border-line-strong bg-elev text-fg active:bg-elev-2',
  danger: 'border border-danger-line text-danger-hi active:bg-danger-soft',
  quiet: 'text-muted active:bg-elev-2'
} as const

export function PhoneButton({ tone = 'plain', busy, className, children, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof TONE; busy?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      className={clsx(
        'inline-flex min-h-11 items-center justify-center gap-2 rounded-card px-4 py-2 text-body font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line disabled:opacity-45',
        TONE[tone],
        className
      )}
    >
      {busy && <Spinner size={14} />}
      {children}
    </button>
  )
}

export function PhoneIconButton({ className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { 'aria-label': string }) {
  return (
    <button
      type="button"
      {...rest}
      className={clsx('flex h-11 w-11 shrink-0 items-center justify-center rounded-card text-muted outline-none active:bg-elev-2 focus-visible:ring-2 focus-visible:ring-crimson-line disabled:opacity-45', className)}
    />
  )
}

export function PhoneHeading({ children }: { children: ReactNode }) {
  return <h2 className="px-1 text-ui font-semibold text-muted">{children}</h2>
}

export function PhoneRow({ icon, title, sub, onClick }: { icon: ReactNode; title: ReactNode; sub: ReactNode; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-14 w-full items-center gap-3 rounded-card px-1 py-2 text-left outline-none active:bg-elev focus-visible:ring-2 focus-visible:ring-crimson-line"
    >
      <span className="flex w-6 shrink-0 justify-center">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body text-fg">{title}</span>
        <span className="line-clamp-2 break-words text-ui text-dim">{sub}</span>
      </span>
    </button>
  )
}
