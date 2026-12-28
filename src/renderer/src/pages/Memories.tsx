import { useCallback, useEffect, useRef, useState } from 'react'
import { Brain, MagnifyingGlass, Plus, X } from '@phosphor-icons/react'
import type { MemoryRecord, MemoryScopeKind } from '@shared/memory'
import { api, useAsync } from '@/lib/api'
import { getCache, setCache } from '@/lib/cache'
import { useWindowKey } from '@/lib/hooks'
import { attempt } from '@/lib/store'
import { Button, IconButton, Input, Segmented, confirmAction } from '@/components/ui'
import { KnowledgeHeader } from '@/components/KnowledgeHeader'
import { PageBody } from '@/components/Page'
import { MemoryForm, type MemoryDraft } from './memories/MemoryForm'
import { MemoryRow } from './memories/MemoryRow'

const WEEK = 7 * 86_400_000
const RECENT_SHOWN = 5

export function MemoriesPage() {
  const [filter, setFilter] = useState<'all' | MemoryScopeKind>('all')
  const [query, setQuery] = useState('')
  const cacheKey = `memories:${filter}:${query.trim()}`
  const [items, setItems] = useState<MemoryRecord[]>(() => getCache<MemoryRecord[]>('memories:all:') ?? [])
  const [loading, setLoading] = useState(false)
  const [changes, setChanges] = useState(0)
  const [adding, setAdding] = useState(false)
  const [allRecent, setAllRecent] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  useWindowKey((e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return
    if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return
    e.preventDefault()
    searchRef.current?.focus()
    searchRef.current?.select()
  })
  const recent = useAsync(() => api.memories.recent(Date.now() - WEEK), [changes], 'memories:recent')
  const names = useAsync(
    async () => {
      const [projects, agents] = await Promise.all([api.projects.list(), api.agents.list()])
      return Object.fromEntries([...projects, ...agents].map((x) => [x.id, x.name]))
    },
    [],
    'memories:names'
  )

  const load = useCallback(async () => {
    const cached = getCache<MemoryRecord[]>(cacheKey)
    if (cached) setItems(cached)
    else setLoading(true)
    try {
      const next = await api.memories.search({ query: query.trim() || undefined, scope: filter === 'all' ? undefined : filter, limit: 100 })
      setCache(cacheKey, next)
      setItems(next)
    } finally {
      setLoading(false)
    }
  }, [cacheKey, filter, query])

  useEffect(() => {
    const t = setTimeout(() => void load(), query ? 160 : 0)
    return () => clearTimeout(t)
  }, [load, query])

  const changed = () => {
    setChanges((n) => n + 1)
    void load()
  }
  const add = async (d: MemoryDraft) => {
    if (!(await attempt(() => api.memories.save(d), 'Memory saved'))) return
    setAdding(false)
    changed()
  }
  const edit = async (m: MemoryRecord, d: MemoryDraft) => {
    if (!(await attempt(() => api.memories.update(m.id, d), 'Memory updated'))) return false
    changed()
    return true
  }
  const forget = async (m: MemoryRecord) => {
    const ok = await confirmAction(`“${m.content.length > 140 ? `${m.content.slice(0, 140)}…` : m.content}”`, { title: 'Forget this memory?', confirmLabel: 'Forget', danger: true })
    if (ok && (await attempt(() => api.memories.delete(m.id), 'Memory forgotten'))) changed()
  }

  const week = recent.data ?? []
  const searching = !!query.trim() || filter !== 'all'
  const weekIds = new Set(!searching ? week.map((m) => m.id) : [])
  const mainItems = !searching ? items.filter((m) => !weekIds.has(m.id)) : items
  const row = (m: MemoryRecord, quiet = false) => <MemoryRow key={m.id} memory={m} names={names.data ?? {}} hideScope={quiet} onSave={(d) => edit(m, d)} onForget={() => void forget(m)} />

  return (
    <div className="flex h-full flex-col bg-bg">
      <KnowledgeHeader
        page="memories"
        refresh={changes}
        actions={
          <Button size="sm" variant="primary" icon={<Plus size={13} />} aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
            Add memory
          </Button>
        }
      />
      <PageBody className="grid content-start gap-4">
        <p className="text-ui text-muted">Cloth saves what’s worth remembering as you work. Kept on this computer.</p>

        {adding && (
          <div className="rounded-[12px] border border-line bg-panel p-4">
            <MemoryForm submit="Save memory" onSubmit={add} onCancel={() => setAdding(false)} />
          </div>
        )}

        {week.length > 0 && !searching && (
          <section aria-label="Saved this week" className="space-y-2">
            <div className="flex items-center justify-between gap-3 px-1">
              <h2 className="text-micro font-semibold uppercase tracking-wider text-muted">Saved this week</h2>
              <span className="text-caption tabular-nums text-dim">Cloth added {week.length}</span>
            </div>
            <div className="overflow-hidden rounded-xl border border-info/40 bg-card">
              <ul>{(allRecent ? week : week.slice(0, RECENT_SHOWN)).map((m) => row(m, true))}</ul>
              {week.length > RECENT_SHOWN && (
                <div className="border-t border-line px-3 py-1.5">
                  <Button size="sm" variant="ghost" aria-expanded={allRecent} onClick={() => setAllRecent(!allRecent)}>
                    {allRecent ? 'Show fewer' : `Show all ${week.length}`}
                  </Button>
                </div>
              )}
            </div>
          </section>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <div className="max-w-full overflow-x-auto">
            <Segmented
              label="Filter memories"
              value={filter}
              onChange={setFilter}
              items={[
                { value: 'all', label: 'All' },
                { value: 'global', label: 'Every chat' },
                { value: 'project', label: 'Projects' },
                { value: 'repo', label: 'Folders' },
                { value: 'agent', label: 'Agents' }
              ]}
            />
          </div>
          <div className="relative ml-auto w-full max-w-xs mobile:max-w-none">
            <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
            <Input
              ref={searchRef}
              type="text"
              role="searchbox"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.preventDefault()
                  e.stopPropagation()
                  setQuery('')
                }
              }}
              placeholder="Search memories"
              aria-label="Search memories"
              className={query ? 'pl-8 pr-8' : 'pl-8'}
            />
            {query && (
              <IconButton aria-label="Clear search" title="Clear search" className="absolute right-0.5 top-1/2 -translate-y-1/2" onClick={() => setQuery('')}>
                <X size={13} aria-hidden="true" />
              </IconButton>
            )}
          </div>
        </div>

        <section aria-label="Memories" aria-busy={loading} className="space-y-2">
          <h2 className="px-1 text-micro font-semibold uppercase tracking-wider text-muted">{searching ? 'Matches' : 'All memories'}</h2>
          <div className="overflow-hidden rounded-xl border border-line bg-card">
            {loading && !items.length ? (
              <p className="py-8 text-center text-caption text-dim">Searching memories…</p>
            ) : !items.length ? (
              <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                <Brain size={24} className="text-dim" aria-hidden="true" />
                <h3 className="text-ui font-medium text-muted">{searching ? 'No memory matches' : 'Nothing remembered yet'}</h3>
                <p className="max-w-md text-caption text-dim">{searching ? 'Try other words, or show all memories.' : 'Say “remember this” in a chat, or use Add memory.'}</p>
                {searching && (
                  <Button size="sm" onClick={() => { setQuery(''); setFilter('all') }}>
                    Clear filters
                  </Button>
                )}
              </div>
            ) : !mainItems.length ? (
              <p className="px-4 py-6 text-center text-caption text-dim">All saved memories are listed above in Saved this week.</p>
            ) : (
              <>
                <ul>{mainItems.map((m) => row(m))}</ul>
                {items.length >= 100 && <p className="border-t border-line px-4 py-2 text-caption text-dim">Showing the first 100 matches. Narrow your search to see more.</p>}
              </>
            )}
          </div>
        </section>
      </PageBody>
    </div>
  )
}
