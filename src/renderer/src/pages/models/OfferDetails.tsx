import { DownloadSimple } from '@phosphor-icons/react'
import { Button } from '@/components/ui'
import { useLocal } from './local'
import { runtimeNote } from './plan'
import { ctxLabel } from './rows'
import type { Row, RowStatus } from './table'
import { HERE, gb } from './words'

export function OfferDetails({ row, status, busy, onDownload }: { row: Row; status: RowStatus; busy: boolean; onDownload(): void }) {
  const engines = useLocal((s) => s.engines)
  const c = row.choice
  if (!c) return null
  const big = status.kind === 'big'
  const facts = [
    ['Memory it needs', `About ${gb(c.needGB)}`],
    ['Download', c.downloadGB ? gb(c.downloadGB) : 'Not reported'],
    ...(row.ctx ? [['Remembers', ctxLabel(row.ctx)]] : []),
    ['Reads images', c.vision ? 'Yes' : 'No'],
    ['Cost', 'Free']
  ]
  return (
    <div className="grid content-start gap-5 p-5">
      <p className={big ? 'text-ui text-warn' : 'text-ui text-muted'}>
        {big ? `This model needs more memory than ${HERE} can give it.` : c.place === 'ram' ? `It fits in the memory of ${HERE}, but not on the graphics card, so it will be slow.` : `It fits ${HERE}. It is not downloaded yet.`}
      </p>
      <dl className="divide-y divide-line rounded-[10px] border border-line">
        {facts.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 px-4 py-2.5 text-ui">
            <dt className="text-muted">{k}</dt>
            <dd className="tabular-nums text-fg">{v}</dd>
          </div>
        ))}
      </dl>
      {status.kind === 'download' && (
        <div className="grid gap-2">
          <Button variant="primary" icon={<DownloadSimple size={14} />} loading={busy} onClick={onDownload}>
            Download {c.downloadGB ? gb(c.downloadGB) : ''}
          </Button>
          {runtimeNote(engines, c) && <p className="text-caption text-dim">{runtimeNote(engines, c)}</p>}
        </div>
      )}
      {status.kind === 'busy' && <p className="text-ui text-info">{status.label}</p>}
    </div>
  )
}
