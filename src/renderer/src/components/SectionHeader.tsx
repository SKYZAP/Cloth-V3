import type { ReactNode } from 'react'
import clsx from 'clsx'
import { motion } from 'motion/react'
import { PageTitle } from '@/components/ui'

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
 * The header of a section with several pages (Knowledge, Extensions, Models): its title, a switch between its pages,
 * and the open page's own buttons on the right. One look for every section's tabs.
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
    <div className={clsx('flex min-h-9 flex-wrap items-center gap-x-4 gap-y-3', className)}>
      <PageTitle>{title}</PageTitle>
      <nav aria-label={title} className="flex gap-0.5 rounded-card border border-line bg-panel p-[3px]">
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
                'relative flex h-8 items-center gap-2 rounded-lg px-3.5 text-ui outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line',
                on ? 'font-medium text-fg' : 'text-muted hover:text-fg'
              )}
            >
              {on && (
                <motion.span
                  layoutId={`section-tab-${title}`}
                  transition={TAB_SPRING}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-lg bg-elev-2"
                />
              )}
              <span className="relative z-[1] flex items-center gap-2">
                {t.label}
                {t.count !== null && t.count !== undefined && <span className="text-caption tabular-nums text-dim">{t.count}</span>}
              </span>
            </button>
          )
        })}
      </nav>
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
