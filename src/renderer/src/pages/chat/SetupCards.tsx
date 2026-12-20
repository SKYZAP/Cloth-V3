import { type ReactNode } from 'react'
import clsx from 'clsx'

export const agentInitials = (name: string) =>
  name
    .split(/[\s_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()

export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange(): void; label: string; disabled?: boolean }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation()
        onChange()
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className={clsx('relative h-[18px] w-8 shrink-0 rounded-full transition-colors disabled:opacity-40', on ? 'bg-crimson' : 'bg-line-strong')}
    >
      <span className={clsx('absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white transition-all', on ? 'left-[16px]' : 'left-[2px]')} />
    </button>
  )
}

export function BentoTile({
  dot,
  label,
  count,
  meta,
  on,
  toggle,
  onOpen
}: {
  dot: string
  label: string
  count: string
  meta?: string
  on: boolean
  toggle?: { on: boolean; onChange(): void; label: string }
  onOpen(): void
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
      className={clsx(
        'flex cursor-pointer flex-col justify-between gap-2 rounded-xl border border-line p-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
        on ? 'bg-elev hover:border-line-strong hover:bg-hover/60' : 'bg-panel/80 opacity-65 hover:border-line-strong'
      )}
    >
      <div className="flex items-center justify-between gap-1.5">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: dot }} />
          <span className="truncate text-[12px] font-semibold text-fg">{label}</span>
        </span>
        {toggle && <Toggle on={toggle.on} onChange={toggle.onChange} label={toggle.label} />}
      </div>
      <div className="flex items-baseline justify-between gap-1">
        <span className="truncate text-[11px] text-muted">{count}</span>
        <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-fg">{meta ?? '+0'}</span>
      </div>
    </div>
  )
}

export function Group({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-xl border border-line [&>*+*]:border-t [&>*+*]:border-line">{children}</div>
}

export function Caption({ children, aside }: { children: ReactNode; aside?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 px-0.5 text-micro font-semibold uppercase tracking-[0.07em] text-dim">
      <span>{children}</span>
      {aside && <b className="font-mono text-caption font-medium normal-case tracking-normal tabular-nums text-muted">{aside}</b>}
    </div>
  )
}

export function Legend({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <>
      <span className="flex min-w-0 items-center gap-1.5 truncate">
        <i className="h-[7px] w-[7px] shrink-0 rounded-[2px]" style={{ background: color }} />
        {label}
      </span>
      <b className="text-right font-mono text-micro font-normal tabular-nums text-dim">{value}</b>
    </>
  )
}
