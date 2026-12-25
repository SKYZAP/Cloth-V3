import { useRef, useState } from 'react'
import type { HubModel } from '@shared/types'
import { api } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { message } from '../run/shared'

const PAUSE_MS = 350
const NONE: HubModel[] = []

export function useHubSearch(query: string): { hub: HubModel[]; busy: boolean; error: string | null; retry(): void } {
  const [found, setFound] = useState<{ query: string; hub: HubModel[]; error: string | null }>({ query: '', hub: NONE, error: null })
  const [tries, setTries] = useState(0)
  const seq = useRef(0)
  const words = query.trim()
  useSyncEffect(() => {
    const n = ++seq.current
    if (!words) return
    const t = setTimeout(() => {
      const done = (hub: HubModel[], error: string | null) => n === seq.current && setFound({ query: words, hub, error })
      void api.runs.searchModels(words).then(
        (hub) => done(hub, null),
        (err: unknown) => done(NONE, message(err))
      )
    }, PAUSE_MS)
    return () => clearTimeout(t)
  }, [words, tries])
  return {
    hub: words ? found.hub : NONE,
    busy: !!words && found.query !== words,
    error: words && found.query === words ? found.error : null,
    retry: () => {
      setFound({ query: '', hub: NONE, error: null })
      setTries(tries + 1)
    }
  }
}
