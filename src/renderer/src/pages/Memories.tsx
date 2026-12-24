import { useCallback, useEffect, useState } from 'react'
import { Brain, MagnifyingGlass, Plus } from '@phosphor-icons/react'
import type { MemoryRecord, MemoryScopeKind } from '@shared/memory'
import { api, useAsync } from '@/lib/api'
import { getCache, setCache } from '@/lib/cache'
import { attempt } from '@/lib/store'
import { Button, Input, Segmented, confirmAction } from '@/components/ui'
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
          <section aria-label="Saved this week" className="overflow-hidden rounded-[12px] border border-info/40 bg-panel">
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <h2 className="text-ui font-semibold">Saved this week</h2>
              <span className="text-caption tabular-nums text-dim">Cloth added {week.length}</span>
            </div>
            <ul>{(allRecent ? week : week.slice(0, RECENT_SHOWN)).map((m) => row(m, true))}</ul>
            {week.length > RECENT_SHOWN && (
              <div className="border-t border-line px-3 py-1.5">
                <Button size="sm" variant="ghost" aria-expanded={allRecent} onClick={() => setAllRecent(!allRecent)}>
                  {allRecent ? 'Show fewer' : `Show all ${week.length}`}
                </Button>
              </div>
            )}
          </section>
        )}

        <div className="flex flex-wrap items-center gap-3">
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
          <div className="relative ml-auto w-full max-w-xs mobile:max-w-none">
            <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
            <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search memories" aria-label="Search memories" className="pl-8" />
          </div>
        </div>

        <section aria-label="Memories" aria-busy={loading} className="overflow-hidden rounded-[12px] border border-line bg-panel">
          {loading && !items.length ? (
            <p className="py-8 text-center text-caption text-dim">Searching memories…</p>
          ) : !items.length ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <Brain size={24} className="text-dim" aria-hidden="true" />
              <h2 className="text-ui font-medium text-muted">{searching ? 'No memory matches' : 'Nothing remembered yet'}</h2>
              <p className="max-w-md text-caption text-dim">{searching ? 'Try other words, or show all memories.' : 'Say “remember this” in a chat, or use Add memory.'}</p>
            </div>
          ) : (
            <ul>{items.map((m) => row(m))}</ul>
          )}
        </section>
      </PageBody>
    </div>
  )
}
