import { useEffect, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { api } from '@/lib/api'
import { useApp } from '@/lib/store'
import { PageTitle } from '@/components/ui'

type View = 'knowledge' | 'memories'

const VIEWS: { page: View; label: string }[] = [
  { page: 'knowledge', label: 'Collections' },
  { page: 'memories', label: 'Memories' }
]

/**
 * The Knowledge section's header: its title, a switch between collections and memories with how many of each,
 * and the open view's own buttons. `refresh` changes when the memories change, so the count follows.
 */
export function KnowledgeHeader({ page, actions, refresh = 0 }: { page: View; actions?: ReactNode; refresh?: number }) {
  const setPage = useApp((s) => s.setPage)
  const collections = useApp((s) => s.collections.length)
  const [memories, setMemories] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    api.memories.search({ limit: 1000 }).then(
      (m) => live && setMemories(m.length),
      () => undefined
    )
    return () => {
      live = false
    }
  }, [refresh])
  const counts: Record<View, string | null> = { knowledge: String(collections), memories: memories === null ? null : memories >= 1000 ? '999+' : String(memories) }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <PageTitle>Knowledge</PageTitle>
      <nav aria-label="Knowledge" className="flex gap-0.5 rounded-[9px] border border-line bg-panel p-[3px]">
        {VIEWS.map((v) => {
          const on = v.page === page
          return (
            <button
              key={v.page}
              type="button"
              aria-current={on ? 'page' : undefined}
              onClick={() => !on && setPage(v.page)}
              className={clsx(
                'flex h-8 items-center gap-2 rounded-[7px] px-3.5 text-ui outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line',
                on ? 'bg-elev-2 font-medium text-fg' : 'text-muted hover:text-fg'
              )}
            >
              {v.label}
              {counts[v.page] !== null && <span className="text-caption tabular-nums text-dim">{counts[v.page]}</span>}
            </button>
          )
        })}
      </nav>
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
