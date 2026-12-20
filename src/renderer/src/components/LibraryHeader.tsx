import { type ReactNode } from 'react'
import { warned } from '@shared/failures'
import { api } from '@/lib/api'
import { setCache, useCachedState } from '@/lib/cache'
import { useSyncEffect } from '@/lib/hooks'
import { preloadPage, preloadPages } from '@/lib/preload'
import { useApp } from '@/lib/store'
import { SectionHeader, type SectionTab } from '@/components/SectionHeader'
import type { LibrarySubPage } from '@/lib/harness'

export function LibraryHeader({
  page,
  actions,
  count,
  refresh = 0
}: {
  page: LibrarySubPage
  actions?: ReactNode
  count?: number | null
  refresh?: number
}) {
  const setPage = useApp((s) => s.setPage)
  const collectionsCount = useApp((s) => s.collections.length)
  const [agentsCount, setAgentsCount] = useCachedState<number | null>('library:agentsCount', null)
  const [memoriesCount, setMemoriesCount] = useCachedState<number | null>('knowledge:memoriesCount', null)
  const [swatchesCount, setSwatchesCount] = useCachedState<number | null>('swatches:count', null)
  const [designCount, setDesignCount] = useCachedState<number | null>('design:count', null)

  useSyncEffect(() => {
    if (count === null || count === undefined) return
    if (page === 'agents') {
      setCache('library:agentsCount', count)
      setAgentsCount(count)
    } else if (page === 'swatches') {
      setCache('swatches:count', count)
      setSwatchesCount(count)
    } else if (page === 'design') {
      setCache('design:count', count)
      setDesignCount(count)
    }
  }, [page, count, setAgentsCount, setSwatchesCount, setDesignCount])

  useSyncEffect(() => {
    preloadPages(['agents', 'knowledge', 'memories', 'swatches', 'design'])
    let live = true
    if (page !== 'agents') {
      void api.agents.list().then(
        (list) => {
          if (!live) return
          setCache('agents:list', list)
          setCache('library:agentsCount', list.length)
          setAgentsCount(list.length)
        },
        warned('counting agents')
      )
    }
    void api.memories.search({ limit: 1000 }).then(
      (m) => {
        if (!live) return
        setCache('memories:all:', m.slice(0, 100))
        setCache('knowledge:memoriesCount', m.length)
        setMemoriesCount(m.length)
      },
      warned('counting memories')
    )
    if (page !== 'swatches') {
      void api.swatches.list().then(
        (list) => {
          if (!live) return
          setCache('swatches:items', list)
          setCache('swatches:count', list.length)
          setSwatchesCount(list.length)
        },
        warned('counting swatches')
      )
    }
    if (page !== 'design') {
      void api.design.list().then(
        (list) => {
          if (!live) return
          setCache('design:list', list)
          setCache('design:count', list.length)
          setDesignCount(list.length)
        },
        warned('counting design systems')
      )
    }
    return () => {
      live = false
    }
  }, [page, refresh, setAgentsCount, setMemoriesCount, setSwatchesCount, setDesignCount])

  const memBadge = memoriesCount === null ? null : memoriesCount >= 1000 ? '999+' : String(memoriesCount)
  const tabs: SectionTab[] = [
    { id: 'agents', label: 'Agents', count: page === 'agents' ? (count ?? agentsCount) : agentsCount, open: () => setPage('agents'), onPrefetch: () => preloadPage('agents') },
    { id: 'knowledge', label: 'Collections', count: String(collectionsCount), open: () => setPage('knowledge'), onPrefetch: () => preloadPage('knowledge') },
    { id: 'memories', label: 'Memories', count: memBadge, open: () => setPage('memories'), onPrefetch: () => preloadPage('memories') },
    { id: 'swatches', label: 'Swatches', count: page === 'swatches' ? (count ?? swatchesCount) : swatchesCount, open: () => setPage('swatches'), onPrefetch: () => preloadPage('swatches') },
    { id: 'design', label: 'Design systems', count: page === 'design' ? (count ?? designCount) : designCount, open: () => setPage('design'), onPrefetch: () => preloadPage('design') }
  ]

  return (
    <header className="shrink-0 border-b border-line bg-bg px-5 py-2 mobile:px-3">
      <SectionHeader title="Library" tabs={tabs} current={page} actions={actions} />
    </header>
  )
}
