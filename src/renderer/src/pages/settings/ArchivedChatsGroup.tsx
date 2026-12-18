import { useMemo, useState } from 'react'
import { ArrowCounterClockwise, Archive, Trash } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { timeAgo } from '@/lib/format'
import { useSyncEffect } from '@/lib/hooks'
import { useThreads } from '@/lib/threads'
import { Button, Input, confirmAction } from '@/components/ui'
import { Group } from '../Settings'

export function ArchivedChatsGroup() {
  const sessions = useThreads((s) => s.sessions)
  const projects = useThreads((s) => s.projects)
  const loaded = useThreads((s) => s.loaded)
  const load = useThreads((s) => s.load)
  const loadProjects = useThreads((s) => s.loadProjects)
  const setActiveId = useThreads((s) => s.setActiveId)
  const archive = useThreads((s) => s.archive)
  const destroy = useThreads((s) => s.destroy)
  const [query, setQuery] = useState('')

  useSyncEffect(() => {
    if (!loaded) {
      void load().catch(warned('loading archived chats'))
      void loadProjects().catch(warned('loading projects'))
    }
  }, [loaded, load, loadProjects])

  const projectNames = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects])
  const archived = useMemo(
    () => sessions.filter((s) => !!s.archivedAt).sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0)),
    [sessions]
  )
  const q = query.trim().toLowerCase()
  const shown = useMemo(
    () => archived.filter((s) => !q || s.title.toLowerCase().includes(q) || !!s.preview?.toLowerCase().includes(q)),
    [archived, q]
  )

  return (
    <Group title={archived.length ? `Archived chats (${archived.length})` : 'Archived chats'}>
      {archived.length > 5 && (
        <div className="px-3 py-2.5">
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter archived chats"
            aria-label="Filter archived chats"
          />
        </div>
      )}
      {!archived.length ? (
        <div className="flex items-center gap-2.5 px-3 py-3.5 text-caption text-dim">
          <Archive size={15} className="shrink-0" aria-hidden="true" />
          <span>No archived chats. Archive a chat from its menu or press ⌘E / Ctrl+E to hide it from the sidebar.</span>
        </div>
      ) : !shown.length ? (
        <div className="px-3 py-3.5 text-caption text-dim">No archived chats match “{query.trim()}”.</div>
      ) : (
        shown.map((s) => {
          const project = s.projectId ? projectNames.get(s.projectId) : undefined
          return (
            <div key={s.id} className="flex items-center justify-between gap-3 rounded-[7px] px-3 py-3 mobile:flex-col mobile:items-stretch">
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => setActiveId(s.id, { openPage: true, mobileOpen: true })}
                  className="max-w-full truncate rounded text-left text-ui font-medium text-fg hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
                >
                  {s.title}
                </button>
                <div className="mt-0.5 truncate text-caption text-dim">
                  {[project, s.archivedAt ? `Archived ${timeAgo(s.archivedAt)}` : null, s.preview].filter(Boolean).join(' · ')}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button size="sm" variant="outline" icon={<ArrowCounterClockwise size={13} />} onClick={() => void archive(s.id, false)}>
                  Unarchive
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Trash size={13} />}
                  aria-label={`Delete ${s.title}`}
                  onClick={async () => {
                    if (!(await confirmAction(`“${s.title}” and its messages are deleted. This can’t be undone.`, { title: 'Delete archived chat?', confirmLabel: 'Delete chat', danger: true }))) return
                    await destroy(s.id)
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
          )
        })
      )}
    </Group>
  )
}
