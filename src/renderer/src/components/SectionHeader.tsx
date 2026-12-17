import type { ReactNode } from 'react'
import clsx from 'clsx'
import { motion } from 'motion/react'

export interface SectionTab {
  id: string
  label: ReactNode
  /** Shown after the label; null or undefined hides it. */
  count?: string | number | null
  open(): void
  onPrefetch?(): void
}

const TAB_SPRING = { type: 'spring' as const, stiffness: 540, damping: 38, mass: 0.7 }

/**
 * Shared hub top bar (Models, Library, Extensions): title on left, flat mockup-style pill tabs, and right actions.
 */
export function SectionHeader({
  title,
  tabs,
  current,
  actions,
  className
}: {
  title: string
  tabs: SectionTab[]
  /** The open tab's id. */
  current: string
  actions?: ReactNode
  className?: string
}) {
  return (
    <div className={clsx('flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2', className)}>
      <h1 className="truncate text-[15px] font-semibold tracking-tight text-fg">{title}</h1>
      <nav aria-label={title} className="flex flex-wrap items-center gap-1">
        {tabs.map((t) => {
          const on = t.id === current
          return (
            <button
              key={t.id}
              type="button"
              aria-current={on ? 'page' : undefined}
              onClick={() => !on && t.open()}
              onPointerEnter={t.onPrefetch}
              onFocus={t.onPrefetch}
              className={clsx(
                'relative flex h-7 items-center gap-1.5 rounded-md px-2.5 text-caption whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line',
                on ? 'font-medium text-fg' : 'text-dim hover:bg-white/[0.04] hover:text-fg'
              )}
            >
              {on && (
                <motion.span
                  layoutId={`section-tab-${title}`}
                  transition={TAB_SPRING}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-md bg-white/[0.1]"
                />
              )}
              <span className="relative z-[1] flex items-center gap-1.5">
                {t.label}
                {t.count !== null && t.count !== undefined && <span className="tabular-nums text-dim">{t.count}</span>}
              </span>
            </button>
          )
        })}
      </nav>
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
