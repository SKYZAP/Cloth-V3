import { useEffect, useState, type ReactNode } from 'react'
import { api } from '@/lib/api'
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
  const [other, setOther] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    const read = page === 'swatches' ? api.design.list() : api.swatches.list()
    read.then(
      (list) => live && setOther(list.length),
      () => undefined
    )
    return () => {
      live = false
    }
  }, [page])

  const counts: Record<View, number | null> = page === 'swatches' ? { swatches: count ?? null, design: other } : { swatches: other, design: count ?? null }
  const tabs: SectionTab[] = [
    { id: 'swatches', label: 'Swatches', count: counts.swatches, open: () => setPage('swatches') },
    { id: 'design', label: 'Design systems', count: counts.design, open: () => setPage('design') }
  ]
  return <SectionHeader title="Swatches" tabs={tabs} current={page} actions={actions} />
}
