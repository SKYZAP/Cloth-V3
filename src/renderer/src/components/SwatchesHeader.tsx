import { useEffect, type ReactNode } from 'react'
import { api } from '@/lib/api'
import { setCache, useCachedState } from '@/lib/cache'
import { preloadPage } from '@/lib/preload'
import { useApp } from '@/lib/store'
import { SectionHeader, type SectionTab } from '@/components/SectionHeader'

type View = 'swatches' | 'design'

/**
 * The Swatches section's header: its title, a switch between swatches and design systems with how many of each,
 * and the open view's own buttons. The open view passes its own count, so it follows changes at once;
 * the other one is read when the header mounts.
 */
export function SwatchesHeader({ page, count, actions }: { page: View; count?: number | null; actions?: ReactNode }) {
  const setPage = useApp((s) => s.setPage)
  const [swatchesCount, setSwatchesCount] = useCachedState<number | null>('swatches:count', null)
  const [designCount, setDesignCount] = useCachedState<number | null>('design:count', null)
  useEffect(() => {
    if (count !== null && count !== undefined) {
      if (page === 'swatches') setSwatchesCount(count)
      else setDesignCount(count)
    }
  }, [page, count, setSwatchesCount, setDesignCount])
  useEffect(() => {
    let live = true
    const read = page === 'swatches' ? api.design.list() : api.swatches.list()
    read.then(
      (list) => {
        if (!live) return
        if (page === 'swatches') {
          setCache('design:count', list.length)
          setDesignCount(list.length)
        } else {
          setCache('swatches:count', list.length)
          setSwatchesCount(list.length)
        }
      },
      () => undefined
    )
    return () => {
      live = false
    }
  }, [page, setDesignCount, setSwatchesCount])

  const counts: Record<View, number | null> = {
    swatches: page === 'swatches' ? (count ?? swatchesCount) : swatchesCount,
    design: page === 'design' ? (count ?? designCount) : designCount
  }
  const tabs: SectionTab[] = [
    { id: 'swatches', label: 'Swatches', count: counts.swatches, open: () => setPage('swatches'), onPrefetch: () => preloadPage('swatches') },
    { id: 'design', label: 'Design systems', count: counts.design, open: () => setPage('design'), onPrefetch: () => preloadPage('design') }
  ]
  return <SectionHeader title="Swatches" tabs={tabs} current={page} actions={actions} />
}
