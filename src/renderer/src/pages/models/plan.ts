import { useMemo } from 'react'
import { localPlan, type LocalChoice, type LocalPlan } from '@shared/local-plan'
import { api, useAsync } from '@/lib/api'
import { useLemonade } from './lemonade'
import { useLocal } from './local'

export function useLocalPlan(): LocalPlan | null {
  const hardware = useLocal((s) => s.hardware)
  const runners = useLocal((s) => s.runners)
  const lemonade = useLemonade((s) => s.models)
  const { data: featured } = useAsync(() => api.runs.featured(), [], 'models:featured')
  const { data: files } = useAsync(() => api.runs.localModelFiles(), [runners?.length], 'models:files')
  return useMemo(() => {
    if (!hardware || !runners || !featured) return null
    const sizes = Object.fromEntries(runners.flatMap((r) => { const f = files?.find((x) => x.path === r.modelPath); return f ? [[r.id, f.size]] : [] }))
    return localPlan({ hardware, runners, lemonade, featured, runnerSizes: sizes })
  }, [hardware, runners, lemonade, featured, files])
}

export function runtimeNote(engines: ReturnType<typeof useLocal.getState>['engines'], c: LocalChoice): string | null {
  if (c.source !== 'runner' || !engines || engines.installed.some((e) => e.flavour === 'prism')) return null
  const sizes = Object.values(engines.latest?.prism?.sizes ?? {})
  const size = sizes.length ? Math.max(...sizes) / 1024 ** 2 : null
  return `Also downloads the small program that runs it${size ? ` (up to ${Math.round(size)} MB)` : ''}.`
}
