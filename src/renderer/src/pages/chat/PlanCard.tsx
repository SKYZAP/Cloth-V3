import { useState } from 'react'
import { motion } from 'motion/react'
import clsx from 'clsx'
import { CaretRight, CheckCircle, ListChecks } from '@phosphor-icons/react'
import type { PlanProposal, UiMessage } from '@shared/types'
import { Markdown } from '@/components/Markdown'
import { openPlan } from './setupNav'

/**
 * A plan the agent presented in Plan mode, as a box with its title: it opens in the side panel's Documents tab
 * (saved in ~/.cloth/plans), with the buttons to approve it while it is the latest word. A plan from before plans were
 * saved opens its steps here.
 */
export function PlanCard({ plan, actionable, onApprove, onRevise }: { plan: PlanProposal; actionable: boolean; onApprove(mode: 'auto' | 'manual'): Promise<void>; onRevise(): void }) {
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState(false)
  const approve = async (mode: 'auto' | 'manual') => {
    setBusy(true)
    try {
      await onApprove(mode)
    } finally {
      setBusy(false)
    }
  }
  const file = plan.file
  const n = plan.steps.length
  return (
    <div className="mb-2 rounded-[14px] border border-crimson-line bg-[linear-gradient(var(--color-crimson-soft),transparent_70%)]">
      <button
        type="button"
        onClick={() => (file ? openPlan(file) : setShown((v) => !v))}
        aria-expanded={file ? undefined : shown}
        className="flex w-full items-center gap-3 rounded-[14px] px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
      >
        <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-crimson-soft text-crimson-text">
          <ListChecks size={16} weight="fill" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-semibold" title={plan.title}>
            {plan.title}
          </span>
          <span className="block truncate text-caption text-dim">
            Plan with {n} {n === 1 ? 'step' : 'steps'}
            {plan.diagram ? ' and a state diagram' : ''}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-caption font-semibold text-crimson-text">
          {file ? 'Read' : shown ? 'Hide' : 'Show'}
          <CaretRight size={11} weight="bold" aria-hidden="true" className={clsx(!file && shown && 'rotate-90', 'transition-transform motion-reduce:transition-none')} />
        </span>
      </button>
      {!file && shown && (
        <div className="px-4 pb-1">
          <ol className="mb-2 list-decimal space-y-0.5 pl-[18px] text-ui leading-relaxed text-muted marker:text-dim">
            {plan.steps.map((s, i) => (
              <li key={i} className="selectable">
                {s}
              </li>
            ))}
          </ol>
          {plan.notes && (
            <div className="mb-2 [&_*]:!text-ui [&_*]:!font-normal [&_*]:!leading-relaxed [&_*]:!text-dim">
              <Markdown text={plan.notes} />
            </div>
          )}
        </div>
      )}
      {actionable && (
        <div className="flex flex-wrap gap-2 px-4 pb-3.5">
          <button disabled={busy} onClick={() => void approve('auto')} className="h-8 rounded-[9px] bg-crimson px-3 text-ui font-semibold text-white transition-colors hover:bg-crimson-hi disabled:bg-elev-2 disabled:text-dim">
            Approve and continue in Auto
          </button>
          <button disabled={busy} onClick={() => void approve('manual')} className="h-8 rounded-[9px] border border-line-strong px-3 text-ui text-fg transition-colors hover:bg-elev-2 disabled:opacity-50">
            Approve, ask before risky actions
          </button>
          <button disabled={busy} onClick={onRevise} className="h-8 rounded-[9px] border border-line-strong px-3 text-ui text-fg transition-colors hover:bg-elev-2 disabled:opacity-50">
            Change the plan…
          </button>
        </div>
      )}
    </div>
  )
}

/** The user line that approved a plan, kept small: it is a button press, not something typed. */
export function PlanApprovalLine({ message, fresh }: { message: UiMessage; fresh: boolean }) {
  return (
    <motion.div initial={fresh ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0 }} className="mb-7 flex justify-end">
      <span className="flex items-center gap-1.5 rounded-full border border-line bg-elev px-3 py-1 text-caption text-muted">
        <CheckCircle size={13} weight="fill" className="text-ok" />
        Approved the plan
        <span className="text-dim">· {message.planApproval === 'manual' ? 'asks before risky actions' : 'continues in Auto'}</span>
      </span>
    </motion.div>
  )
}
