import { useState } from 'react'
import clsx from 'clsx'
import { motion } from 'motion/react'
import { CaretDown, FileText } from '@phosphor-icons/react'
import type { PlanFileChange, PlanProposal } from '@shared/types'
import { splitStep, type OpenPlan } from '@/lib/plan'
import { Diagram } from '@/components/Diagram'
import { Markdown } from '@/components/Markdown'
import { Button, Modal } from '@/components/ui'
import { StripGlow } from './StripGlow'

const MARK: Record<PlanFileChange['change'], { sign: string; cls: string; word: string }> = {
  add: { sign: '+', cls: 'text-ok', word: 'New' },
  change: { sign: '~', cls: 'text-warn', word: 'Changes' },
  remove: { sign: '−', cls: 'text-danger-hi', word: 'Deletes' }
}

const Changed = () => <span className="shrink-0 rounded border border-warn/40 bg-warn/10 px-1.5 text-micro font-medium leading-4 text-warn">Changed</span>

function StepNumber({ n }: { n: number }) {
  return (
    <span aria-hidden="true" className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-line-strong text-micro font-semibold tabular-nums text-muted">
      {n}
    </span>
  )
}

export function PlanPopup({
  open,
  asking,
  access,
  busy,
  onAsk,
  onCancelAsk,
  onApprove,
  onFold
}: {
  open: OpenPlan
  asking: boolean
  access: string
  busy: boolean
  onAsk(): void
  onCancelAsk(): void
  onApprove(): void
  onFold(): void
}) {
  const [reading, setReading] = useState(false)
  const { plan, changed, updated } = open
  const files = plan.files ?? []
  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, ease: 'easeOut' }}
      aria-label="Plan ready"
      className="@container relative mx-3.5 rounded-t-xl border border-b-0 border-warn/55 bg-panel mobile:mx-1.5"
    >
      <header className="relative isolate flex items-start gap-3 px-3.5 pt-3">
        <StripGlow tone="ask" run={plan.title} />
        <div className="min-w-0 flex-1">
          <p className="text-caption font-medium text-warn">{asking ? 'What should change?' : updated ? 'Plan updated' : 'Plan ready for you'}</p>
          <h2 className="truncate text-body font-semibold text-fg" title={plan.title}>
            {plan.title}
          </h2>
        </div>
        <Button size="sm" icon={<FileText size={13} />} onClick={() => setReading(true)}>
          View Plan
        </Button>
        <button type="button" onClick={onFold} aria-label="Fold the plan" title="Fold the plan" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim hover:bg-tint/[0.06] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
          <CaretDown size={13} />
        </button>
      </header>
      <div className={clsx('grid max-h-[min(260px,32vh)] gap-x-6 gap-y-3 overflow-y-auto px-3.5 py-3', files.length > 0 && '@[520px]:grid-cols-[minmax(0,1fr)_200px]')}>
        <ol className="grid content-start gap-2">
          {plan.steps.map((s, i) => (
            <li key={i} className="flex items-start gap-2 text-ui text-fg">
              <StepNumber n={i + 1} />
              <span className="min-w-0 flex-1">{splitStep(s).title}</span>
              {changed.includes(i) && <Changed />}
            </li>
          ))}
        </ol>
        {files.length > 0 && (
          <div className="min-w-0">
            <p className="mb-1.5 text-caption text-dim">Will change</p>
            <ul className="grid gap-1">
              {files.map((f) => (
                <li key={f.path} title={f.path} className="flex min-w-0 items-center gap-1.5 font-mono text-caption text-muted">
                  <span aria-hidden="true" className={clsx('w-3 shrink-0 text-center font-semibold', MARK[f.change].cls)}>
                    {MARK[f.change].sign}
                  </span>
                  <span className="sr-only">{MARK[f.change].word}</span>
                  <span className="truncate [direction:rtl] [text-align:left]">
                    <bdi>{f.path}</bdi>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-line px-3.5 py-2.5">
        {asking ? (
          <>
            <span className="min-w-0 flex-1 text-caption text-muted">Type your change below and send it.</span>
            <Button size="sm" variant="ghost" onClick={onCancelAsk}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <Button variant="primary" loading={busy} onClick={onApprove}>
              Approve and start
            </Button>
            <Button disabled={busy} onClick={onAsk}>
              Ask for changes
            </Button>
            <span className="text-caption text-dim">Then works in {access}. Change it below.</span>
          </>
        )}
      </footer>
      <PlanModal
        plan={plan}
        changed={changed}
        open={reading}
        onClose={() => setReading(false)}
        footer={
          <>
            <span className="mr-auto self-center text-caption text-dim mobile:hidden">Nothing changes until you approve. Then works in {access}.</span>
            <Button
              disabled={busy}
              onClick={() => {
                setReading(false)
                onAsk()
              }}
            >
              Ask for changes
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={() => {
                setReading(false)
                onApprove()
              }}
            >
              Approve and start
            </Button>
          </>
        }
      />
    </motion.section>
  )
}

export function PlanModal({ plan, changed = [], open, onClose, footer }: { plan: PlanProposal; changed?: number[]; open: boolean; onClose(): void; footer?: React.ReactNode }) {
  const files = plan.files ?? []
  return (
    <Modal open={open} onClose={onClose} width={820} title={plan.title} footer={footer}>
      <div className="selectable grid gap-5 px-1 text-ui text-muted">
        {plan.goal && <p className="max-w-[70ch] text-body text-fg">{plan.goal}</p>}
        <section aria-label="Steps">
          <h3 className="mb-2.5 text-caption font-semibold text-fg">Steps</h3>
          <ol className="grid gap-3">
            {plan.steps.map((s, i) => {
              const { title, detail } = splitStep(s)
              return (
                <li key={i} className="flex items-start gap-2.5">
                  <StepNumber n={i + 1} />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-fg">{title}</p>
                    {detail && <p className="mt-0.5 whitespace-pre-wrap">{detail}</p>}
                  </div>
                  {changed.includes(i) && <Changed />}
                </li>
              )
            })}
          </ol>
        </section>
        {files.length > 0 && (
          <section aria-label="Will change">
            <h3 className="mb-2 text-caption font-semibold text-fg">Will change</h3>
            <ul className="overflow-hidden rounded-lg border border-line">
              {files.map((f) => (
                <li key={f.path} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0">
                  <span className="min-w-0 flex-1 break-all font-mono text-caption text-fg">{f.path}</span>
                  <span className={clsx('shrink-0 text-caption', MARK[f.change].cls)}>{MARK[f.change].word}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {plan.diagram && (
          <section aria-label="Diagram">
            <h3 className="mb-2 text-caption font-semibold text-fg">Diagram</h3>
            <Diagram source={plan.diagram} />
          </section>
        )}
        {plan.notes && (
          <section aria-label="Good to know">
            <h3 className="mb-2 text-caption font-semibold text-fg">Good to know</h3>
            <Markdown text={plan.notes} />
          </section>
        )}
      </div>
    </Modal>
  )
}
