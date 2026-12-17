import type { ReactNode } from 'react'
import { LibraryHeader } from './LibraryHeader'

type View = 'swatches' | 'design'

/** Swatches & Design Systems sub-views inside the unified Library hub. */
export function SwatchesHeader({ page, count, actions }: { page: View; count?: number | null; actions?: ReactNode }) {
  return <LibraryHeader page={page} count={count} actions={actions} />
}
