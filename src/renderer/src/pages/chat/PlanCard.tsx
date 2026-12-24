import { useState } from 'react'
import { motion } from 'motion/react'
import { CaretRight, CheckCircle, ListBullets } from '@phosphor-icons/react'
import type { PlanProposal, UiMessage } from '@shared/types'
import { plural } from '@shared/text'
import { PlanModal } from './PlanPopup'
import { openPlan } from './setupNav'

export function PlanCard({ plan }: { plan: PlanProposal }) {
  const [reading, setReading] = useState(false)
  const files = plan.files?.length ?? 0
  return (
    <div className="mb-2 grid min-w-0 gap-1.5">
      <button
        type="button"
        onClick={() => setReading(true)}
        aria-haspopup="dialog"
        aria-label={`Read the plan: ${plan.title}`}
        className="flex w-full min-w-0 items-center gap-3 rounded-xl border border-line bg-card px-3.5 py-3 text-left outline-none transition-colors hover:border-line-strong focus-visible:ring-2 focus-visible:ring-crimson-line"
      >
        <ListBullets size={16} className="shrink-0 text-muted" />
        <span className="grid min-w-0 flex-1">
          <span className="truncate text-body font-semibold text-fg">{plan.title}</span>
          <span className="truncate text-caption text-dim">
            {[plural(plan.steps.length, 'step'), files ? plural(files, 'file') : '', plan.diagram ? 'state diagram' : ''].filter(Boolean).join(', ')}
          </span>
        </span>
        <CaretRight size={13} className="shrink-0 text-dim" />
      </button>
      {plan.file && (
        <button type="button" onClick={() => openPlan(plan.file!)} className="justify-self-start rounded px-1 font-mono text-caption text-dim outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line" title="Open it in the side panel">
          plans/{plan.file}
        </button>
      )}
      <PlanModal plan={plan} open={reading} onClose={() => setReading(false)} />
    </div>
  )
}

export function PlanApprovalLine({ message, fresh }: { message: UiMessage; fresh: boolean }) {
  return (
    <motion.div initial={fresh ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0 }} className="mb-7 flex justify-end">
      <span className="flex items-center gap-1.5 rounded-full border border-line bg-elev px-3 py-1 text-caption text-muted">
        <CheckCircle size={13} weight="fill" className="text-ok" />
        Approved the plan
        <span className="text-dim">· works in {message.planApproval === 'manual' ? 'Manual' : 'Auto'}</span>
      </span>
    </motion.div>
  )
}
