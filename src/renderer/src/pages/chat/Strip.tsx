import type { ReactNode } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { CaretDown, CaretUp, Check, Circle, CircleNotch, ShieldCheck, WarningCircle } from '@phosphor-icons/react'
import { isMobile } from '@/lib/platform'
import { runningFor, stepWindow, type Strip as StripState, type StripAction, type StripStep } from '@/lib/strip'
import { useNow } from '@/lib/visibility'
import { Switch } from '@/components/ui'
import { StripGlow, TONE_EDGE } from './StripGlow'

const ACTION: Record<Exclude<StripAction, null>, string> = {
  request: 'See the request',
  changes: 'See the changes',
  plan: 'Show the plan',
  apply: 'Review and apply',
  agree: 'Agree and build'
}

function StepIcon({ step, live }: { step: StripStep; live: boolean }) {
  if (step.status === 'done') return <Check size={12} weight="bold" className="shrink-0 text-ok" />
  if (step.status === 'failed') return <WarningCircle size={13} weight="fill" className="shrink-0 text-danger-hi" />
  if (step.you) return <ShieldCheck size={13} className="shrink-0 text-warn" />
  if (step.status === 'now' && live) return <CircleNotch size={12} className="shrink-0 animate-spin text-info motion-reduce:animate-none" />
  return <Circle size={10} className={clsx('shrink-0', step.status === 'now' ? 'text-fg' : 'text-dim')} />
}

const STATUS_WORD: Record<StripStep['status'], string> = { done: 'done', now: 'now', next: 'to do', failed: 'failed' }

function Steps({ steps, live, one }: { steps: StripStep[]; live: boolean; one: boolean }) {
  const { before, shown, after } = stepWindow(steps, isMobile || one ? 1 : 4)
  const done = steps.filter((s) => s.status === 'done').length
  return (
    <ol aria-label={`${done} of ${steps.length} steps done`} className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden">
      {before > 0 && !isMobile && !one && <li className="shrink-0 text-caption tabular-nums text-ok">{before} done</li>}
      {shown.map((s) => (
        <li key={s.key} aria-current={s.status === 'now' ? 'step' : undefined} title={s.text} className={clsx('flex min-w-0 items-center gap-1.5', s.status === 'now' ? 'shrink font-medium text-fg' : s.status === 'done' ? 'shrink-[3] text-muted' : s.you ? 'shrink-[2] text-warn' : 'shrink-[3] text-dim')}>
          <StepIcon step={s} live={live} />
          {one && <span className="shrink-0 tabular-nums text-muted">{before + 1}/{steps.length}</span>}
          <span className="truncate">{s.text}</span>
          <span className="sr-only">({STATUS_WORD[s.status]})</span>
        </li>
      ))}
      {one ? null : isMobile ? steps.length > 1 && <li className="shrink-0 tabular-nums text-dim">{Math.min(before + 1, steps.length)} of {steps.length}</li> : after > 0 && <li className="shrink-0 tabular-nums text-dim">{after} more</li>}
    </ol>
  )
}

export function Strip({ strip, since, busy, approvals, onAction, details, open, onOpen }: { strip: StripState; since: number | null; busy: boolean; approvals: { on: boolean; onChange(on: boolean): void } | null; onAction(a: Exclude<StripAction, null>): void; details: ReactNode; open: boolean; onOpen(on: boolean): void }) {
  const now = useNow(since !== null)
  const { tone, steps, action } = strip
  const working = tone === 'work'
  const stepsOnly = working && steps.length > 0
  return (
    <section aria-label="Progress" className={clsx('relative mx-3.5 rounded-t-xl border border-b-0 bg-panel transition-colors duration-300 mobile:mx-1.5', TONE_EDGE[tone])}>
      <AnimatePresence initial={false}>
        {open && details && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: 'easeOut' }} className="overflow-hidden border-b border-line">
            {details}
          </motion.div>
        )}
      </AnimatePresence>
      <div className="relative isolate flex h-[42px] items-center gap-2.5 px-3.5 text-caption">
        <StripGlow tone={tone} run={tone === 'done' ? strip.title : ''} />
        {!stepsOnly && (
          <>
            {working ? (
              <CircleNotch size={13} className="shrink-0 animate-spin text-info motion-reduce:animate-none" />
            ) : tone === 'done' ? (
              <Check size={13} weight="bold" className="shrink-0 text-ok" />
            ) : (
              <span aria-hidden="true" className={clsx('h-[7px] w-[7px] shrink-0 rounded-full', tone === 'ask' || strip.halted ? 'bg-warn' : 'bg-ok')} />
            )}
            <span role="status" className={clsx('font-medium', tone === 'ask' ? 'shrink-0 text-warn' : 'truncate text-fg', !strip.detail && !steps.length && 'flex-1')}>
              {strip.title}
            </span>
          </>
        )}
        {steps.length > 0 && (tone !== 'ask' || !strip.detail) ? <Steps steps={steps} live={working} one={!!strip.oneStep} /> : strip.detail && <span className="min-w-0 flex-1 truncate text-dim" title={strip.detail}>{strip.detail}</span>}
        {stepsOnly && strip.detail && <span className="max-w-[34%] shrink-0 truncate text-dim mobile:hidden">{strip.detail}</span>}
        {since !== null && <span className="shrink-0 font-mono tabular-nums text-dim" aria-label="Time so far">{runningFor(now - since)}</span>}
        {action && (
          <button type="button" disabled={busy} onClick={() => onAction(action)} className="shrink-0 rounded-md px-1.5 py-1 font-medium text-fg underline decoration-tint/25 underline-offset-4 outline-none transition-colors hover:decoration-tint/70 focus-visible:ring-2 focus-visible:ring-crimson-line disabled:opacity-50">
            {ACTION[action]}
          </button>
        )}
        {approvals && (
          <span title={approvals.on ? 'On: waits for you to approve the spec, and when something is left to fix' : 'Off: runs to the end without asking, risky commands included'} className="flex shrink-0 items-center gap-2 text-muted">
            <span aria-hidden="true">{isMobile ? 'Approvals' : 'Stop for approvals'}</span>
            <Switch checked={approvals.on} disabled={busy} onChange={approvals.onChange} ariaLabel="Stop for approvals" />
          </span>
        )}
        {details && (
          <button type="button" onClick={() => onOpen(!open)} aria-expanded={open} aria-label={open ? 'Hide the steps' : 'Show the steps'} title={open ? 'Hide the steps' : 'Show the steps'} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim outline-none hover:bg-tint/[0.06] hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-9 mobile:w-9">
            {open ? <CaretDown size={12} /> : <CaretUp size={12} />}
          </button>
        )}
      </div>
      {strip.progress !== null && (
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden">
          <span className="block h-full origin-left bg-ok transition-transform duration-300 ease-out" style={{ transform: `scaleX(${strip.progress})` }} />
        </span>
      )}
    </section>
  )
}
