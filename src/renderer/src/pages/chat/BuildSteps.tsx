import clsx from 'clsx'
import { FileText } from '@phosphor-icons/react'
import type { SpecWorkflow } from '@shared/types'
import { flowIndex } from '@shared/types'
import { Button } from '@/components/ui'
import { buildSteps } from '@/lib/buildSteps'
import { openSpecDocs } from './setupNav'

export function BuildSteps({ flow, running, specReady }: { flow: SpecWorkflow; running: boolean; specReady: boolean }) {
  const steps = buildSteps(flow, running, specReady)
  const done = flow.stage === 'done'
  return (
    <section aria-label="Build" className="mb-6 rounded-xl border border-line bg-card px-3.5 py-3">
      <div className="flex items-center gap-2.5">
        <h3 className="text-body font-semibold text-fg">Build</h3>
        <span className="flex-1 text-ui text-muted">{done ? 'Finished' : `Step ${flowIndex(flow.stage) + 1} of ${steps.length}`}</span>
        <Button variant="ghost" icon={<FileText size={14} />} onClick={openSpecDocs}>
          Documents
        </Button>
      </div>
      <ol className="mt-2.5 grid grid-cols-3 gap-1 mobile:grid-cols-1">
        {steps.map((s) => (
          <li key={s.id} aria-current={s.state === 'now' ? 'step' : undefined} className={clsx('min-w-0 rounded-lg px-3 py-2.5', s.state === 'now' && 'bg-elev-2')}>
            <div className="flex items-center gap-2 text-ui font-medium text-fg">
              <span aria-hidden="true" className={clsx('h-2 w-2 shrink-0 rounded-full', s.state === 'done' ? 'bg-ok' : s.state === 'now' ? 'bg-crimson' : 'bg-line-strong')} />
              {s.label}
            </div>
            <div className="mt-1 text-caption text-muted">{s.note}</div>
          </li>
        ))}
      </ol>
    </section>
  )
}
