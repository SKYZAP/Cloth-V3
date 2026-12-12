import { useEffect, type ReactNode } from 'react'
import { api } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { preloadPage } from '@/lib/preload'
import { useApp } from '@/lib/store'
import { SectionHeader, type SectionTab } from '@/components/SectionHeader'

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
  const [memories, setMemories] = useCachedState<number | null>('knowledge:memoriesCount', null)
  useEffect(() => {
    let live = true
    api.memories.search({ limit: 1000 }).then(
      (m) => live && setMemories(m.length),
      () => undefined
    )
    return () => {
      live = false
    }
  }, [refresh, setMemories])
  const counts: Record<View, string | null> = { knowledge: String(collections), memories: memories === null ? null : memories >= 1000 ? '999+' : String(memories) }

  const tabs: SectionTab[] = VIEWS.map((v) => ({ id: v.page, label: v.label, count: counts[v.page], open: () => setPage(v.page), onPrefetch: () => preloadPage(v.page) }))

  return <SectionHeader title="Knowledge" tabs={tabs} current={page} actions={actions} />
}
