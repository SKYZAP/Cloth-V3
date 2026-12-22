import clsx from 'clsx'
import type { SourceFilter } from './ui'

export interface Source {
  filter: SourceFilter
  name: string
  count: number
  group: 'Show' | 'Cloud' | 'On this PC'
  off?: boolean
}

export const sameSource = (a: SourceFilter, b: SourceFilter) => a.kind === b.kind && ('id' in a ? a.id : '') === ('id' in b ? b.id : '')

export function SourceRail({ sources, source, onPick, onManage }: { sources: Source[]; source: SourceFilter; onPick(s: SourceFilter): void; onManage(): void }) {
  return (
    <nav aria-label="Providers" className="hidden w-[216px] shrink-0 overflow-y-auto border-r border-line px-2.5 py-3 @min-[1280px]:block">
      {(['Show', 'Cloud', 'On this PC'] as const).map((group) => {
        const items = sources.filter((s) => s.group === group)
        if (!items.length) return null
        return (
          <section key={group} aria-label={group} className="mb-4">
            <h2 className="mb-1 px-2.5 text-caption font-medium text-dim">{group}</h2>
            {items.map((s) => {
              const on = sameSource(source, s.filter)
              return (
                <button
                  key={s.name}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onPick(s.filter)}
                  className={clsx(
                    'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-ui transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                    on ? 'bg-elev-2 text-fg' : 'text-muted hover:bg-elev hover:text-fg'
                  )}
                >
                  <span className="min-w-0 flex-1 truncate" title={s.name}>
                    {s.name}
                    {s.off && <span className="text-dim">, off</span>}
                  </span>
                  <span className="text-caption tabular-nums text-dim">{s.count}</span>
                </button>
              )
            })}
            {group === 'On this PC' && (
              <button type="button" onClick={onManage} className="mt-1 rounded px-2.5 py-1 text-caption text-crimson-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
                Manage in Local
              </button>
            )}
          </section>
        )
      })}
    </nav>
  )
}
