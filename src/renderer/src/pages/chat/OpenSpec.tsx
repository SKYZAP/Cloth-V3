import clsx from 'clsx'
import { motion } from 'motion/react'
import { ArrowSquareOut, CheckCircle, FileText, GitPullRequest, Pause } from '@phosphor-icons/react'
import { OPENSPEC_STEP_LABEL, OPENSPEC_STEPS, type OpenSpecRun, type OpenSpecStepReport, type ToolTrace } from '@shared/types'
import { Switch } from '@/components/ui'

const ENTER = { type: 'spring', stiffness: 260, damping: 28 } as const

export function OpenSpecDetails({ run, running, onWait }: { run: OpenSpecRun; running: boolean; onWait(on: boolean): void }) {
  const at = run.step === 'done' ? OPENSPEC_STEPS.length : OPENSPEC_STEPS.indexOf(run.step)
  return (
    <div className="px-3.5 pb-3 pt-2.5" role="group" aria-label="OpenSpec progress">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-2 text-caption">
        <span className="flex items-center gap-1.5 font-semibold text-ospec">
          <FileText size={13} weight="bold" /> OpenSpec
        </span>
        {run.change && <span className="font-mono text-muted">{run.change}</span>}
        {run.tasks && run.tasks.total > 0 && (
          <span className="tabular-nums text-dim">
            {run.tasks.done} of {run.tasks.total} tasks
          </span>
        )}
        <span className="ml-auto flex items-center gap-1.5 text-dim" title="Stop after the proposal, so you can read it before anything is built">
          <Pause size={12} /> Wait for me after Propose
          <Switch checked={run.waitAfterPropose} onChange={onWait} ariaLabel="Wait for me after Propose" />
        </span>
      </div>
      <div className="flex gap-1" role="img" aria-label={`Step ${Math.min(at + 1, OPENSPEC_STEPS.length)} of ${OPENSPEC_STEPS.length}: ${OPENSPEC_STEP_LABEL[run.step]}`}>
        {OPENSPEC_STEPS.map((s, i) => (
          <div key={s} className={clsx('flex min-w-0 flex-1 flex-col gap-1 text-micro', i < at ? 'text-muted' : i === at ? 'font-semibold text-ospec' : 'text-dim')}>
            <span className={clsx('h-1 rounded-full', i <= at ? 'bg-ospec' : 'bg-line-strong', i === at && running && 'animate-pulse')} />
            <span className="truncate">{OPENSPEC_STEP_LABEL[s]}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function OpenSpecStepCard({ trace, fresh }: { trace: ToolTrace; fresh: boolean }) {
  const r = trace.openspecStep as OpenSpecStepReport
  const done = r.step === 'done'
  return (
    <motion.div initial={fresh ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0 }} transition={ENTER} className="my-4">
      <div className="mb-2 flex items-center gap-2.5 text-micro font-semibold uppercase tracking-[0.07em] text-ospec">
        <span className="h-px flex-1 bg-ospec-line" />
        {done ? 'OpenSpec done' : OPENSPEC_STEP_LABEL[r.step]}
        <span className="h-px flex-1 bg-ospec-line" />
      </div>
      <div className="rounded-xl border border-line bg-card px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-ui">
          {done ? <CheckCircle size={15} weight="fill" className="text-ok" /> : <FileText size={15} className="text-ospec" />}
          {r.change && <span className="font-mono text-caption text-muted">{r.change}</span>}
          {r.tasks && r.tasks.total > 0 && (
            <span className="ml-auto text-caption tabular-nums text-dim">
              tasks {r.tasks.done} of {r.tasks.total}
            </span>
          )}
        </div>
        <p className="selectable mt-1 text-body leading-relaxed text-fg">{r.summary}</p>
        {r.tasks && r.tasks.total > 0 && (
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-elev-2" aria-hidden="true">
            <div className="h-full rounded-full bg-ospec transition-[width] duration-500" style={{ width: `${Math.round((r.tasks.done / r.tasks.total) * 100)}%` }} />
          </div>
        )}
        {r.pr && (
          <a href={r.pr} target="_blank" rel="noreferrer" className="mt-2 inline-flex h-7 items-center gap-1.5 rounded-lg border border-ospec-line bg-ospec-soft px-2.5 text-caption font-semibold text-ospec hover:bg-ospec/15">
            <GitPullRequest size={13} /> Open the pull request <ArrowSquareOut size={11} />
          </a>
        )}
      </div>
    </motion.div>
  )
}
