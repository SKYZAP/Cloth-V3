import { useState } from 'react'
import { motion } from 'motion/react'
import clsx from 'clsx'
import { CheckCircle } from '@phosphor-icons/react'
import type { PlanFileChange, PlanProposal, UiMessage } from '@shared/types'
import { Markdown } from '@/components/Markdown'
import { openPlan } from './setupNav'

/**
 * A plan the agent presented in Plan mode, drawn as a document with a folded corner: its title, its goal, how many steps
 * and files it has, and the files it will change. Clicking it opens the saved plan (~/.cloth/plans) in the side panel's
 * Documents tab; the buttons to approve it sit under it while it is the latest word. A plan from before plans were
 * saved opens its steps here instead.
 */

const MARK: Record<PlanFileChange['change'], { sign: string; cls: string; word: string }> = {
  add: { sign: '+', cls: 'text-ok', word: 'Adds' },
  change: { sign: '~', cls: 'text-warn', word: 'Changes' },
  remove: { sign: '−', cls: 'text-danger-hi', word: 'Removes' }
}

/** How many files the card lists before "and N more". */
const FILES_SHOWN = 6

const isTest = (path: string) => /(^|[/._-])(tests?|specs?|__tests__)([/._-]|$)/i.test(path)

const count = (n: number, one: string, many = `${one}s`) => (
  <span>
    <b className="font-semibold text-fg">{n}</b> {n === 1 ? one : many}
  </span>
)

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
  const files = plan.files ?? []
  const tests = files.filter((f) => f.change === 'add' && isTest(f.path)).length
  const pathId = `plan-path-${file ?? plan.title}`.replace(/[^\w-]/g, '-')
  return (
    <div className="@container mb-2 grid min-w-0 grid-cols-1 gap-2.5">
      <button
        type="button"
        onClick={() => (file ? openPlan(file) : setShown((v) => !v))}
        aria-expanded={file ? undefined : shown}
        aria-describedby={file ? pathId : undefined}
        className={clsx(
          'relative grid w-full gap-x-[22px] gap-y-4 rounded-[12px_26px_12px_12px] border border-line bg-[linear-gradient(#17171c,#121216)] px-[22px] py-5 text-left outline-none transition-colors hover:border-[#5a5a62] focus-visible:ring-2 focus-visible:ring-crimson-text focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none',
          files.length > 0 && '@[34rem]:grid-cols-[minmax(0,1fr)_180px]',
          // The folded corner.
          "before:absolute before:-right-px before:-top-px before:h-[26px] before:w-[26px] before:rounded-[0_26px_0_8px] before:bg-[linear-gradient(225deg,var(--color-bg)_50%,#2a2a30_50%)] before:content-['']"
        )}
      >
        <span className="grid min-w-0 content-start gap-2">
          <span className="text-[18px] font-bold leading-snug tracking-[-0.01em] text-fg">{plan.title}</span>
          {plan.goal && <span className="selectable max-w-[52ch] text-ui text-muted">{plan.goal}</span>}
          <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-caption text-dim">
            {count(plan.steps.length, 'step')}
            {files.length > 0 && count(files.length, 'file')}
            {tests > 0 && count(tests, 'new test file')}
            {plan.diagram && <span>State diagram</span>}
          </span>
        </span>
        {files.length > 0 && (
          <span className="grid min-w-0 content-start gap-[5px] border-line @[34rem]:border-l @[34rem]:pl-[18px]">
            <span className="mb-0.5 text-micro text-dim">Will change</span>
            {files.slice(0, FILES_SHOWN).map((f) => {
              const m = MARK[f.change]
              return (
                <span key={f.path} title={`${m.word} ${f.path}`} className="flex min-w-0 items-center gap-1.5 font-mono text-[11.5px] text-muted">
                  <span aria-hidden="true" className={clsx('w-3.5 shrink-0 text-center font-semibold', m.cls)}>
                    {m.sign}
                  </span>
                  <span className="sr-only">{m.word}</span>
                  {/* The file's name matters most: cut the start of the path, not its end. */}
                  <span className="truncate [direction:rtl] [text-align:left]">
                    <bdi>{f.path}</bdi>
                  </span>
                </span>
              )
            })}
            {files.length > FILES_SHOWN && <span className="pl-5 text-micro text-dim">and {files.length - FILES_SHOWN} more</span>}
          </span>
        )}
      </button>
      {!file && shown && (
        <div className="px-1">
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
      {(actionable || file) && (
        <div className="flex flex-wrap items-center gap-2">
          {actionable && (
            <>
              <button disabled={busy} onClick={() => void approve('auto')} className="h-8 rounded-lg bg-crimson px-3 text-caption font-medium text-white transition-colors hover:bg-crimson-hi disabled:bg-elev-2 disabled:text-dim">
                Approve and build
              </button>
              <button disabled={busy} onClick={() => void approve('manual')} className="h-8 rounded-lg border border-line bg-elev px-3 text-caption font-medium text-fg transition-colors hover:bg-elev-2 disabled:opacity-50">
                Approve, ask before risky actions
              </button>
              <button disabled={busy} onClick={onRevise} className="h-8 rounded-lg px-3 text-caption font-medium text-muted transition-colors hover:bg-elev-2 hover:text-fg disabled:opacity-50">
                Ask for changes…
              </button>
            </>
          )}
          {file && (
            <span id={pathId} title={`Opens plans/${file}`} className="min-w-[10rem] flex-1 truncate text-right font-mono text-micro text-dim">
              Opens plans/{file}
            </span>
          )}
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
