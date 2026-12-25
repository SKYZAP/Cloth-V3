import { useMemo } from 'react'
import { api, useAsync } from '@/lib/api'
import { useLemonade } from './lemonade'
import { useLocal } from './local'
import { localRows, type LocalRow } from './localRows'
import { useUsage } from './ModelsHeader'
import { memoryNow, type MemoryNow } from './room'

export function useLocalRows(): { rows: LocalRow[]; now: MemoryNow } {
  const usage = useUsage(5000)
  const runners = useLocal((s) => s.runners)
  const statuses = useLocal((s) => s.statuses)
  const progress = useLocal((s) => s.progress)
  const hardware = useLocal((s) => s.hardware)
  const status = useLemonade((s) => s.status)
  const models = useLemonade((s) => s.models)
  const config = useLemonade((s) => s.config)
  const pulls = useLemonade((s) => s.pulls)
  const { data: featured } = useAsync(() => api.runs.featured(), [], 'models:featured')
  const rows = useMemo(() => localRows({ runners: runners ?? [], statuses, progress, models, pulls, usage, featured: featured ?? [] }), [runners, statuses, progress, models, pulls, usage, featured])
  const now = useMemo(() => memoryNow({ hardware, usage, status, models, config }), [hardware, usage, status, models, config])
  return { rows, now }
}
