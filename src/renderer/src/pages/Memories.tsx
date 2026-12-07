import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import { Brain, MagnifyingGlass, Plus, Trash } from '@phosphor-icons/react'
import type { MemoryRecord, MemoryScopeKind } from '../../../main/agent/memory-store'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Textarea } from '@/components/ui'

const SCOPE_STYLES: Record<MemoryScopeKind, string> = {
  global: 'border-info/35 bg-info/10 text-info',
  project: 'border-warn/35 bg-warn/10 text-warn',
  repo: 'border-ospec/35 bg-ospec-soft text-ospec',
  agent: 'border-agent/35 bg-agent-soft text-agent'
}

export function MemoriesPage() {
  const settings = useApp((s) => s.settings)
  const [filter, setFilter] = useState<'all' | MemoryScopeKind>('all')
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<MemoryRecord[]>([])
  const [loading, setLoading] = useState(false)

  const [adding, setAdding] = useState(false)
  const [newScope, setNewScope] = useState<MemoryScopeKind>('global')
  const [newScopeId, setNewScopeId] = useState('')
  const [newContent, setNewContent] = useState('')
  const [newTags, setNewTags] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const scopes: { scope: MemoryScopeKind; scopeId: string }[] = [{ scope: 'global', scopeId: 'global' }]
      if (settings?.defaultWorkspace) scopes.push({ scope: 'repo', scopeId: settings.defaultWorkspace })
      // Also gather repo/project/agent scopes from current chats, projects & agents so every saved memory shows up.
      const [chats, projects, agents] = await Promise.all([
        api.chat.list().catch(() => []),
        api.projects.list().catch(() => []),
        api.agents.list().catch(() => [])
      ])
      const seen = new Set(scopes.map((s) => `${s.scope}:${s.scopeId.toLowerCase()}`))
      const addScope = (scope: MemoryScopeKind, scopeId: string | null | undefined) => {
        const clean = scopeId?.trim()
        if (!clean) return
        const k = `${scope}:${clean.toLowerCase()}`
        if (!seen.has(k)) {
          seen.add(k)
          scopes.push({ scope, scopeId: clean })
        }
      }
      for (const p of projects) {
        addScope('project', p.id)
        addScope('repo', p.folder)
      }
      for (const c of chats.slice(0, 40)) {
        addScope('repo', c.workspace)
        addScope('project', c.projectId)
      }
      for (const a of agents) addScope('agent', a.id)
      addScope('agent', 'cloth')
      addScope('project', 'default')
      addScope('repo', 'default')

      const picked = filter === 'all' ? scopes : scopes.filter((s) => s.scope === filter)
      const hits = await api.memories.search({ query: query.trim() || undefined, scopes: picked, limit: 50 })
      setItems(hits)
    } finally {
      setLoading(false)
    }
  }, [filter, query, settings?.defaultWorkspace])

  useEffect(() => {
    const t = setTimeout(() => void load(), query ? 160 : 0)
    return () => clearTimeout(t)
  }, [load, query])

  const saveMemory = async () => {
    if (!newContent.trim()) return
    const scopeId =
      newScope === 'global'
        ? 'global'
        : newScopeId.trim() || (newScope === 'repo' ? settings?.defaultWorkspace || 'default' : 'default')
    const tags = newTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
    const saved = await attempt(() => api.memories.save({ scope: newScope, scopeId, content: newContent.trim(), tags }), 'Memory saved')
    if (saved) {
      setNewContent('')
      setNewTags('')
      setAdding(false)
      void load()
    }
  }

  const removeMemory = async (id: string) => {
    const ok = await attempt(() => api.memories.delete(id), 'Memory forgotten')
    if (ok) setItems((prev) => prev.filter((m) => m.id !== id))
  }

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="mx-auto max-w-[1040px] space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-title font-semibold tracking-tight text-fg">Memory Inspector</h1>
            <p className="mt-0.5 text-ui text-dim">
              Durable preferences, architectural facts, and auto-distilled directives across <span className="font-mono">global → project → repo → agent</span> scopes.
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setAdding((v) => !v)}>
            <Plus size={14} /> Add memory
          </Button>
        </div>

        {adding && (
          <div className="rounded-[12px] border border-line bg-panel p-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="grid gap-1 text-caption text-muted">
                Scope
                <select
                  value={newScope}
                  onChange={(e) => setNewScope(e.target.value as MemoryScopeKind)}
                  className="rounded-[8px] border border-line bg-card px-2.5 py-1.5 text-ui text-fg outline-none focus:border-crimson-hi"
                >
                  <option value="global">Global (all chats)</option>
                  <option value="project">Project</option>
                  <option value="repo">Repository folder</option>
                  <option value="agent">Agent</option>
                </select>
              </label>
              {newScope !== 'global' && (
                <label className="grid gap-1 text-caption text-muted sm:col-span-2">
                  Scope target ({newScope === 'repo' ? 'folder path' : `${newScope} id`})
                  <Input
                    value={newScopeId}
                    onChange={(e) => setNewScopeId(e.target.value)}
                    placeholder={newScope === 'repo' ? settings?.defaultWorkspace || 'e:/path/to/repo' : 'default'}
                    className="font-mono"
                  />
                </label>
              )}
            </div>
            <Textarea value={newContent} onChange={(e) => setNewContent(e.target.value)} rows={2} placeholder="What should Cloth always remember in this scope?" />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Input value={newTags} onChange={(e) => setNewTags(e.target.value)} placeholder="Tags (comma-separated, e.g. style, testing)" className="max-w-sm" />
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => setAdding(false)}>
                  Cancel
                </Button>
                <Button variant="primary" size="sm" disabled={!newContent.trim()} onClick={saveMemory}>
                  Save memory
                </Button>
              </div>
            </div>
          </div>
        )}

        <div className="rounded-[12px] border border-line bg-panel p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'global', 'project', 'repo', 'agent'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setFilter(s)}
                  className={clsx(
                    'rounded-[7px] border px-2.5 py-1 text-caption font-medium capitalize transition',
                    filter === s ? 'border-crimson-line bg-crimson-soft text-crimson-text' : 'border-line bg-card text-muted hover:text-fg'
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
            <div className="relative w-full max-w-xs">
              <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="FTS5 search memories…" className="pl-8" />
            </div>
          </div>

          {loading && items.length === 0 ? (
            <div className="py-8 text-center text-caption text-dim">Searching memories…</div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <Brain size={24} className="text-dim" />
              <div className="text-ui font-medium text-muted">No memories found</div>
              <p className="max-w-md text-caption text-dim">
                Memories are added when an agent calls <span className="font-mono">memory_save</span>, automatically distilled from durable directives in your chats, or created here.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {items.map((m) => (
                <div key={m.id} className="flex items-start justify-between gap-3 rounded-[10px] border border-line bg-card px-3.5 py-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={clsx('rounded-full border px-2 py-0.5 font-mono text-micro font-medium', SCOPE_STYLES[m.scope])}>{m.scope}</span>
                      {m.scope !== 'global' && <span className="truncate font-mono text-micro text-dim">{m.scopeId}</span>}
                      {m.tags.map((t) => (
                        <span
                          key={t}
                          className={clsx(
                            'rounded-full border px-2 py-0.5 text-micro',
                            t === 'auto-distilled' ? 'border-skill/30 bg-skill-soft text-skill' : 'border-line bg-elev text-muted'
                          )}
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                    <div className="text-ui text-fg">{m.content}</div>
                  </div>
                  <Button size="sm" onClick={() => removeMemory(m.id)} aria-label="Forget memory" className="shrink-0 text-dim hover:text-danger-hi">
                    <Trash size={13} /> Forget
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
