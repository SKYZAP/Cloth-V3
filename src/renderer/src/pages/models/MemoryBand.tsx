import { useState } from 'react'
import clsx from 'clsx'
import { SlidersHorizontal } from '@phosphor-icons/react'
import { api } from '@/lib/api'
import { Button } from '@/components/ui'
import { ProgressBar } from '../run/shared'
import { isUp, useLemonade } from './lemonade'
import { installLemonade, switchLemonade } from './localActions'
import type { MemoryNow } from './room'
import { useModelsUi } from './ui'
import { gb } from './words'

const COLORS = ['bg-ok', 'bg-series-7', 'bg-series-4', 'bg-series-3', 'bg-series-5']

export function MemoryBand({ now, preview }: { now: MemoryNow; preview: { name: string; gb: number } | null }) {
  const openDialog = useModelsUi((s) => s.open)
  const { totalGB, freeGB, otherGB, loaded } = now
  const parts = [
    ...(otherGB > 0.05 ? [{ key: 'other', name: 'Other apps', gb: otherGB, color: 'bg-dim' }] : []),
    ...loaded.map((l, i) => ({ ...l, color: COLORS[i % COLORS.length] })),
    ...(preview && preview.gb <= freeGB ? [{ key: 'preview', name: preview.name, gb: preview.gb, color: 'model-preview' }] : [])
  ]
  const label = now.gpu ? 'GPU memory' : 'Memory'
  const says = `${gb(freeGB)} free of ${gb(totalGB)}${parts.length ? `. ${parts.map((p) => `${p.name} ${gb(p.gb)}`).join(', ')}` : ''}`
  return (
    <section aria-label={label} className="flex shrink-0 items-center gap-6 border-b border-line bg-panel px-5 py-4 mobile:flex-wrap mobile:gap-3 mobile:px-3">
      <div className="min-w-0 flex-1 mobile:basis-full">
        <div className="mb-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <p className="flex-1 whitespace-nowrap text-ui text-muted">
            {totalGB > 0 ? (
              <>
                <strong className="mr-2.5 text-section font-semibold text-fg">{label}</strong>
                <span className="tabular-nums">
                  {gb(freeGB)} free of {gb(totalGB)}
                </span>
              </>
            ) : (
              'Reading the memory…'
            )}
          </p>
          {parts.map((p) => (
            <span key={p.key} className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-caption tabular-nums text-muted">
              <span aria-hidden="true" className={clsx('h-[9px] w-[9px] shrink-0 rounded-[3px]', p.color)} />
              <span className="max-w-[200px] truncate" title={p.name}>
                {p.name}
              </span>
              {gb(p.gb)}
            </span>
          ))}
        </div>
        <div role="img" aria-label={totalGB > 0 ? says : 'Reading the memory'} className="flex h-3.5 gap-0.5 overflow-hidden rounded-full bg-elev-2">
          {parts.map((p) => (
            <span key={p.key} className={clsx('transition-[width] duration-200 motion-reduce:transition-none', p.color)} style={{ width: `${totalGB ? (p.gb / totalGB) * 100 : 0}%` }} />
          ))}
        </div>
      </div>
      <Button icon={<SlidersHorizontal size={14} />} onClick={() => openDialog('configure')}>
        Configure
      </Button>
    </section>
  )
}

export function ServerNote() {
  const status = useLemonade((s) => s.status)
  const installing = useLemonade((s) => s.installProgress)
  const [busy, setBusy] = useState(false)
  if (installing) return <ProgressBar p={installing} label="Installing Lemonade" onCancel={() => void api.lemonade.cancelInstall()} />
  if (!status || isUp(status)) return null
  const run = async () => {
    setBusy(true)
    await (status.installed ? switchLemonade(true) : installLemonade())
    setBusy(false)
  }
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line bg-panel px-4 py-2.5 text-ui">
      <span className="min-w-0 flex-1">
        {status.state === 'starting' ? 'The model server is starting…' : status.installed ? 'The model server is off.' : 'The model server is not installed.'}
        {status.error && (
          <span role="alert" className="mt-0.5 block break-words text-caption text-danger-hi">
            {status.error}
          </span>
        )}
      </span>
      {status.state !== 'starting' && (
        <Button size="sm" loading={busy} onClick={() => void run()}>
          {status.installed ? 'Turn on' : 'Install'}
        </Button>
      )}
    </div>
  )
}
