import type { ReactNode } from 'react'
import { LibraryHeader } from './LibraryHeader'

type View = 'knowledge' | 'memories'

/** Knowledge sub-views (Collections & Memories) inside the unified Library hub. */
export function KnowledgeHeader({ page, actions, refresh = 0 }: { page: View; actions?: ReactNode; refresh?: number }) {
  return <LibraryHeader page={page} actions={actions} refresh={refresh} />
}
