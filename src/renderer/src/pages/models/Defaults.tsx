import clsx from 'clsx'
import { useApp } from '@/lib/store'
import { ctxLabel, starKeyOf, type Row } from './rows'
import { JOB_SETTING, providerName, type Job } from './table'
import { Here } from './words'

export function Stitch({ upright = false }: { upright?: boolean }) {
  return upright ? (
    <svg width="4" aria-hidden="true" className="absolute -left-0.5 top-3 h-[calc(100%-24px)] text-crimson-hi mobile:hidden">
      <line x1="2" y1="1" x2="2" y2="100%" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="5 6" />
    </svg>
  ) : (
    <svg width="21" height="4" aria-hidden="true" className="shrink-0 text-crimson-hi">
      <line x1="1.5" y1="2" x2="20" y2="2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="3 5" />
    </svg>
  )
}

const JOBS: { job: Job; label: string; none: string }[] = [
  { job: 'chats', label: 'Chats', none: 'Not set' },
  { job: 'images', label: 'Images', none: 'Picked for you' },
  { job: 'document search', label: 'Document search', none: 'Keywords only' }
]

export function Defaults({ rows }: { rows: Row[] }) {
  const settings = useApp((s) => s.settings)
  const say = (job: Job): { name: string | null; detail: string } => {
    const ref = settings?.[JOB_SETTING[job]]
    if (!ref) return { name: null, detail: 'No model set' }
    const row = rows.find((r) => r.starKey === starKeyOf(ref))
    if (!row) return { name: ref.modelId, detail: 'Not available now' }
    return { name: row.name, detail: [row.kind === 'runner' || row.provider?.runnerId ? Here : providerName(row), row.ctx && `${ctxLabel(row.ctx)} context`].filter(Boolean).join(', ') }
  }
  return (
    <section aria-label="Default models" aria-live="polite" className="shrink-0 border-b border-line px-5 py-4 mobile:px-3">
      <div className="grid grid-cols-[3fr_2fr_2fr] rounded-xl border border-line bg-elev mobile:grid-cols-1">
        {JOBS.map(({ job, label, none }, i) => {
          const { name, detail } = say(job)
          return (
            <div key={job} className={clsx('relative min-w-0 px-5 py-3.5 mobile:grid mobile:grid-cols-[112px_minmax(0,1fr)] mobile:items-baseline mobile:px-4 mobile:py-2.5', i > 0 && 'mobile:border-t mobile:border-line')}>
              {i > 0 && <Stitch upright />}
              <span className="block text-ui text-muted">{label}</span>
              <span className="block truncate text-[20px] font-medium leading-8 text-fg mobile:text-ui" translate={name ? 'no' : undefined} title={name ?? undefined}>
                {name ?? none}
              </span>
              <span className="block truncate text-caption text-muted mobile:col-start-2">{detail}</span>
            </div>
          )
        })}
      </div>
    </section>
  )
}
