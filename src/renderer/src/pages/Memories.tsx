import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import { Brain, MagnifyingGlass, Plus } from '@phosphor-icons/react'
import type { MemoryRecord, MemoryScopeKind } from '../../../main/agent/memory-store'
import { api } from '@/lib/api'
import { getCache, setCache } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { timeAgo } from '@/lib/format'
import { Button, Input, Segmented, Textarea, confirmAction } from '@/components/ui'
import { KnowledgeHeader } from '@/components/KnowledgeHeader'

/** Where a memory applies, in words, and the colour that marks it. */
const SCOPES: Record<MemoryScopeKind, { label: string; plural: string; tone: string }> = {
  global: { label: 'Every chat', plural: 'Every chat', tone: 'text-info' },
  project: { label: 'Project', plural: 'Projects', tone: 'text-warn' },
  repo: { label: 'Repository', plural: 'Repositories', tone: 'text-ospec' },
  agent: { label: 'Agent', plural: 'Agents', tone: 'text-agent' }
}

const DISTILLED = 'auto-distilled'

/** Where a memory came from, in words. */
const origin = (m: MemoryRecord) => (m.tags.includes(DISTILLED) ? 'Learned from a chat' : m.sourceSession ? 'Saved in a chat' : 'Added by you')

/** The last part of a folder path, or the id as it is. */
const shortTarget = (id: string) => id.split(/[\\/]/).filter(Boolean).pop() ?? id

const COLS = 'grid grid-cols-[180px_minmax(0,1fr)_170px_90px] items-center gap-3.5 px-4 mobile:grid-cols-[minmax(0,1fr)_auto]'

/** What Cloth remembers between chats, for every chat or for one project, repository or agent. */
export function MemoriesPage() {
  const settings = useApp((s) => s.settings)
  const [filter, setFilter] = useState<'all' | MemoryScopeKind>('all')
  const [query, setQuery] = useState('')
  const cacheKey = `memories:${filter}:${query.trim()}`
  const [items, setItems] = useState<MemoryRecord[]>(() => getCache<MemoryRecord[]>('memories:all:') ?? [])
  const [loading, setLoading] = useState(false)
  const [changes, setChanges] = useState(0)

  const [adding, setAdding] = useState(false)
  const [newScope, setNewScope] = useState<MemoryScopeKind>('global')
  const [newScopeId, setNewScopeId] = useState('')
  const [newContent, setNewContent] = useState('')
  const [newTags, setNewTags] = useState('')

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

  const saveMemory = async () => {
    if (!newContent.trim()) return
    const scopeId = newScope === 'global' ? 'global' : newScopeId.trim() || (newScope === 'repo' ? settings?.defaultWorkspace || 'default' : 'default')
    const tags = newTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
    const saved = await attempt(() => api.memories.save({ scope: newScope, scopeId, content: newContent.trim(), tags }), 'Memory saved')
    if (saved) {
      setNewContent('')
      setNewTags('')
      setAdding(false)
      setChanges((n) => n + 1)
      void load()
    }
  }

  const forget = async (m: MemoryRecord) => {
    const ok = await confirmAction(`“${m.content.length > 140 ? `${m.content.slice(0, 140)}…` : m.content}”`, { title: 'Forget this memory?', confirmLabel: 'Forget', danger: true })
    if (!ok) return
    if (await attempt(() => api.memories.delete(m.id), 'Memory forgotten')) {
      setItems((prev) => prev.filter((x) => x.id !== m.id))
      setChanges((n) => n + 1)
    }
  }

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
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 mobile:px-3 mobile:py-4">
        <div className="mx-auto grid max-w-5xl gap-4">

        {adding && (
          <form
            className="grid gap-3 rounded-[12px] border border-line bg-panel p-4"
            onSubmit={(e) => {
              e.preventDefault()
              void saveMemory()
            }}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="grid gap-1 text-caption text-muted">
                Applies to
                <select
                  value={newScope}
                  onChange={(e) => setNewScope(e.target.value as MemoryScopeKind)}
                  className="rounded-[8px] border border-line bg-card px-2.5 py-1.5 text-ui text-fg outline-none focus:border-crimson-hi"
                >
                  <option value="global">Every chat</option>
                  <option value="project">One project</option>
                  <option value="repo">One repository folder</option>
                  <option value="agent">One agent</option>
                </select>
              </label>
              {newScope !== 'global' && (
                <label className="grid gap-1 text-caption text-muted sm:col-span-2">
                  {newScope === 'repo' ? 'Folder' : newScope === 'project' ? 'Project id' : 'Agent id'}
                  <Input value={newScopeId} onChange={(e) => setNewScopeId(e.target.value)} placeholder={newScope === 'repo' ? settings?.defaultWorkspace || 'E:/path/to/repo' : 'default'} className="font-mono" spellCheck={false} />
                </label>
              )}
            </div>
            <label className="grid gap-1 text-caption text-muted">
              Memory
              <Textarea value={newContent} onChange={(e) => setNewContent(e.target.value)} rows={2} placeholder="For example: run the tests before every commit…" />
            </label>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <label className="grid max-w-sm flex-1 gap-1 text-caption text-muted">
                Tags, separated by commas
                <Input value={newTags} onChange={(e) => setNewTags(e.target.value)} placeholder="style, testing…" />
              </label>
              <div className="flex items-center gap-2">
                <Button type="button" onClick={() => setAdding(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={!newContent.trim()}>
                  Save memory
                </Button>
              </div>
            </div>
          </form>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            value={filter}
            onChange={setFilter}
            items={[{ value: 'all' as const, label: 'All' }, ...(Object.keys(SCOPES) as MemoryScopeKind[]).map((s) => ({ value: s, label: SCOPES[s].plural }))]}
          />
          <div className="relative ml-auto w-full max-w-xs mobile:max-w-none">
            <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search memories…" aria-label="Search memories" className="pl-8" />
          </div>
        </div>

        <section aria-label="Memories" aria-busy={loading} className="overflow-hidden rounded-[12px] border border-line bg-panel">
          {loading && items.length === 0 ? (
            <p className="py-8 text-center text-caption text-dim">Searching memories…</p>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <Brain size={24} className="text-dim" aria-hidden="true" />
              <h2 className="text-ui font-medium text-muted">{query.trim() || filter !== 'all' ? 'No memory matches' : 'Nothing remembered yet'}</h2>
              <p className="max-w-md text-caption text-dim">
                {query.trim() || filter !== 'all'
                  ? 'Try other words, or show all memories.'
                  : 'Cloth remembers what you ask it to keep in a chat, and the lasting rules it notices there. Add one yourself with Add memory.'}
              </p>
            </div>
          ) : (
            <>
              <div className={clsx(COLS, 'border-b border-line py-2 text-caption text-dim')}>
                <span className="mobile:hidden">Applies to</span>
                <span>Memory</span>
                <span className="mobile:hidden">Added</span>
                <span />
              </div>
              {items.map((m) => {
                const scope = SCOPES[m.scope]
                const extra = m.tags.filter((t) => t !== DISTILLED)
                return (
                  <div key={m.id} className={clsx(COLS, 'border-t border-line py-3 text-ui first-of-type:border-t-0')}>
                    <span className="grid min-w-0 gap-0.5 mobile:hidden">
                      <span className={scope.tone}>{scope.label}</span>
                      {m.scope !== 'global' && (
                        <span className="truncate text-caption text-dim" title={m.scopeId} translate="no">
                          {shortTarget(m.scopeId)}
                        </span>
                      )}
                    </span>
                    <span className="grid min-w-0 gap-1">
                      <span className="selectable break-words text-fg">{m.content}</span>
                      {extra.length > 0 && (
                        <span className="flex flex-wrap gap-1">
                          {extra.map((t) => (
                            <span key={t} className="rounded-full border border-line bg-elev px-2 py-0.5 text-micro text-muted">
                              {t}
                            </span>
                          ))}
                        </span>
                      )}
                      <span className="hidden text-caption text-dim mobile:block">
                        <span className={scope.tone}>{scope.label}</span>, {origin(m).toLowerCase()} {timeAgo(m.updatedAt)}
                      </span>
                    </span>
                    <span className="grid gap-0.5 text-caption mobile:hidden">
                      <span className={m.tags.includes(DISTILLED) ? 'text-skill' : 'text-muted'}>{origin(m)}</span>
                      <span className="text-dim">{timeAgo(m.updatedAt)}</span>
                    </span>
                    <Button size="sm" onClick={() => void forget(m)} className="justify-self-end">
                      Forget…
                    </Button>
                  </div>
                )
              })}
            </>
          )}
        </section>
        </div>
      </div>
    </div>
  )
}
