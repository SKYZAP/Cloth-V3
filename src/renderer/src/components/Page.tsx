import { Children, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react'
import clsx from 'clsx'
import { Plus } from '@phosphor-icons/react'
import { PageTitle } from './ui'

/*
 * The card layout of Cloth's top-level pages (Run, Knowledge, Skills, and the pages that follow them): a scrolling
 * page with a title row, sections, and grids of cards. Pages compose these rather than drawing their own frame, so
 * they read as one app.
 */

/** A top-level page: its title and actions on one row, then its content, centred with the app's side margins. */
export function PageShell({ title, actions, children, narrow, className }: { title: ReactNode; actions?: ReactNode; children: ReactNode; narrow?: boolean; className?: string }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className={clsx('mx-auto grid content-start gap-4 py-6 mobile:py-4', narrow ? 'w-[min(1120px,calc(100%-48px))] mobile:w-[calc(100%-24px)]' : 'w-[calc(100%-48px)] max-w-[2200px] mobile:w-[calc(100%-24px)]', className)}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <PageTitle>{title}</PageTitle>
          </div>
          {actions}
        </div>
        {children}
      </div>
    </div>
  )
}

/** A group of cards on the page, under a short heading that says what they are. */
export function PageSection({ title, aside, children, className, ...rest }: { title?: ReactNode; aside?: ReactNode; children: ReactNode } & HTMLAttributes<HTMLElement>) {
  return (
    <section {...rest} className={clsx('grid content-start gap-2.5', className)}>
      {(title || aside) && (
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
          {title && <h2 className="text-section font-semibold tracking-tight">{title}</h2>}
          {aside && <div className="text-caption text-dim">{aside}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

/** Cards in columns that fill the width: at least `min` wide each, at most `max` of them in a row. */
export function CardGrid({ children, min = 280, max = 4, className, label }: { children: ReactNode; min?: number; max?: number; className?: string; label?: string }) {
  return (
    <div
      role={label ? 'list' : undefined}
      aria-label={label}
      className={clsx('grid gap-3', className)}
      style={{ gridTemplateColumns: `repeat(auto-fill, minmax(max(${min}px, calc((100% - ${(max - 1) * 12}px) / ${max})), 1fr))` }}
    >
      {/* A labelled grid is a list: each card sits in a list item (display: contents keeps the grid). */}
      {label
        ? Children.map(children, (child) =>
            child ? (
              <div role="listitem" className="contents">
                {child}
              </div>
            ) : null
          )
        : children}
    </div>
  )
}

const CARD = 'flex min-w-0 flex-col gap-2 rounded-[12px] border bg-panel p-4 text-left'
const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-crimson-line'

/** A card that opens something: the whole card is the button. `selected` marks the one shown beside or below. */
export function CardButton({ children, className, selected, ...rest }: { children: ReactNode; selected?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} aria-pressed={selected} className={clsx(CARD, FOCUS, 'transition-colors', selected ? 'border-crimson-line bg-elev' : 'border-line hover:border-line-strong', className)}>
      {children}
    </button>
  )
}

/** A card that holds its own controls. */
export function PanelCard({ children, className, ...rest }: { children: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={clsx(CARD, 'border-line', className)}>
      {children}
    </div>
  )
}

/** The dashed card at the end of a grid that adds one more. */
export function AddTile({ label, hint, onClick, className }: { label: string; hint?: string; onClick(): void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx('flex min-h-[120px] flex-col items-center justify-center gap-1.5 rounded-[12px] border border-dashed border-line-strong p-4 text-center text-muted transition-colors hover:border-crimson-line hover:text-fg', FOCUS, className)}
    >
      <Plus size={18} aria-hidden="true" />
      <span className="text-ui font-semibold">{label}</span>
      {hint && <span className="text-caption text-dim">{hint}</span>}
    </button>
  )
}

/** A whole page or section with nothing in it yet: what it's for, and the one action that fills it. */
export function EmptyCard({ title, children, action, className }: { title: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={clsx('grid justify-items-center gap-3 rounded-[12px] border border-dashed border-line-strong px-4 py-10 text-center', className)}>
      <div className="text-body font-semibold">{title}</div>
      {children && <div className="max-w-md text-ui text-dim">{children}</div>}
      {action}
    </div>
  )
}

/** A search box and filters above a grid. */
export function FilterBar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx('flex flex-wrap items-center gap-2', className)}>{children}</div>
}
