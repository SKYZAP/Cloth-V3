import type { ReactNode } from 'react'
import clsx from 'clsx'

export interface SectionTab {
  id: string
  label: ReactNode
  count?: string | number | null
  open(): void
  onPrefetch?(): void
}

export function SectionHeader({
  title,
  tabs,
  current,
  actions,
  className
}: {
  title: string
  tabs: SectionTab[]
  current: string
  actions?: ReactNode
  className?: string
}) {
  return (
    <div className={clsx('flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2', className)}>
      <h1 className="truncate text-[15px] font-semibold tracking-tight text-fg">{title}</h1>
      <nav aria-label={title} className="settings-nav-fade flex max-w-full items-center gap-1 overflow-x-auto pr-4 min-[700px]:flex-wrap min-[700px]:overflow-visible min-[700px]:pr-0">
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
                'relative flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 @max-[900px]:px-2 @max-[680px]:px-1.5 text-caption whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-9',
                on ? 'bg-tint/[0.1] font-medium text-fg' : 'text-dim hover:bg-tint/[0.04] hover:text-fg'
              )}
            >
              <span className="flex items-center gap-1.5">
                {t.label}
                {t.count !== null && t.count !== undefined && <span className="tabular-nums text-dim @max-[900px]:hidden">{t.count}</span>}
              </span>
            </button>
          )
        })}
      </nav>
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
