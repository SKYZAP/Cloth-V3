import { useState } from 'react'
import { ArrowClockwise, Play, Warning } from '@phosphor-icons/react'
import type { ModelRef } from '@shared/types'
import { modelFailure, type FailureFix } from '@shared/model-failure'
import { wait } from '@shared/time'
import { api, useAsync } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button } from '@/components/ui'

const START_WAIT_MS = 90_000
const LOCAL_URL = /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[^/:]+\.(local|lan)\b)/i

async function startLemonade(): Promise<void> {
  let s = await api.lemonade.start()
  for (const end = Date.now() + START_WAIT_MS; s.state === 'starting' && Date.now() < end; s = await api.lemonade.status()) await wait(500)
  if (s.state !== 'running' && s.state !== 'external') throw new Error(s.error || 'Lemonade did not start. Open Models to see why.')
}

export function FailureCard({ error, failedModel, model, onRetry }: { error: string; failedModel?: string; model?: ModelRef | null; onRetry?(): void }) {
  const [details, setDetails] = useState(false)
  const [starting, setStarting] = useState(false)
  const changed = !!model && !!failedModel && model.modelId !== failedModel
  const { data: local } = useAsync(async () => {
    if (!model || changed) return false
    if (model.providerId.startsWith('run-')) return true
    const url = (await api.providers.list()).find((p) => p.id === model.providerId)?.baseUrl
    return !!url && LOCAL_URL.test(url)
  }, [model?.providerId, changed])
  const f = modelFailure(error, changed || !model ? {} : { providerId: model.providerId, local })
  const fix: FailureFix = changed ? 'retry' : f.fix
  const openModels = () => useApp.getState().setPage('providers')
  const pickModel = () => useApp.getState().setPaletteOpen(true, 'Switch model: ')
  const start = async () => {
    setStarting(true)
    const ok = await attempt(() => startLemonade().then(() => true))
    setStarting(false)
    if (ok) onRetry?.()
  }
  return (
    <section role="alert" aria-label={f.title} className="mt-2 rounded-xl border border-line-strong bg-card px-4 py-3.5">
      <h4 className="flex items-center gap-2.5 text-body font-semibold text-fg">
        <Warning size={17} className="shrink-0 text-warn" aria-hidden="true" />
        {f.title}
      </h4>
      {onRetry && <p className="mt-1.5 text-ui text-muted">{changed ? 'You picked another model. Try again to carry on with it.' : f.detail}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {onRetry && (
          <>
            {fix === 'start-lemonade' && (
              <Button variant="primary" loading={starting} icon={<Play size={14} />} onClick={() => void start()}>
                {starting ? 'Starting Lemonade' : 'Start Lemonade'}
              </Button>
            )}
            {fix === 'check-provider' && (
              <Button variant="primary" onClick={openModels}>
                Open Models
              </Button>
            )}
            {fix === 'retry' && (
              <Button variant="primary" icon={<ArrowClockwise size={14} />} onClick={onRetry}>
                Try again
              </Button>
            )}
            <Button variant={fix === 'other-model' ? 'primary' : 'outline'} onClick={pickModel}>
              Use another model
            </Button>
            {fix !== 'retry' && fix !== 'start-lemonade' && (
              <Button variant="outline" onClick={onRetry}>
                Try again
              </Button>
            )}
          </>
        )}
        <Button variant="ghost" className="ml-auto mobile:ml-0" aria-expanded={details} onClick={() => setDetails(!details)}>
          Technical details
        </Button>
      </div>
      {details && <pre className="selectable mt-3 max-h-[220px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-bg p-2.5 font-mono text-caption text-muted">{error}</pre>}
    </section>
  )
}
