import { createContext, memo, useContext, useMemo, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowCounterClockwise, Brain, CaretRight, Check, CircleNotch, FileText, MagnifyingGlass, WarningCircle, Wrench } from '@phosphor-icons/react'
import type { ToolTrace, UiBlock } from '@shared/types'
import { duration, formatCost, formatTokens } from '@/lib/format'
import { plural } from '@shared/text'
import { activityStats, changedFiles, spanMs } from '@/lib/activity'
import { exploredText, stepRows, thoughtLine } from '@/lib/step-details'
import { blocksKey, startOf, useSince } from '@/lib/since'
import { useHarness } from '@/lib/harness'
import { liveStep, toolVerb } from '@/lib/tool-verbs'
import { StepDetails, UnderStep } from './StepDetails'
import { describeTools, ICONS } from './ToolTrace'

const EASE = [0.32, 0.72, 0, 1] as const

export const LiveUsage = createContext<{ tokens: number; cost: number } | null>(null)

export function PhaseDot({ phase }: { phase: 'tool' | 'thinking' | 'writing' }) {
  return (
    <span
      aria-hidden
      className={clsx(
        'h-[7px] w-[7px] shrink-0 animate-pulse rounded-full motion-reduce:animate-none',
        phase === 'tool' ? 'bg-crimson-hi' : phase === 'thinking' ? 'bg-info' : 'bg-ok'
      )}
    />
  )
}

export function UsageNote({ className }: { className?: string }) {
  const u = useContext(LiveUsage)
  if (!u || (!u.tokens && !u.cost)) return null
  const parts = [u.tokens > 0 && `${formatTokens(u.tokens)} tokens`, u.cost > 0 && formatCost(u.cost)].filter(Boolean)
  return <span className={clsx('shrink-0 whitespace-nowrap text-caption tabular-nums text-dim', className)}>{parts.join(', ')}</span>
}

const lowerFirst = (s: string) => s && s[0].toLowerCase() + s.slice(1)

export const ActivityGroup = memo(function ActivityGroup({
  blocks,
  live,
  fresh,
  awaiting,
  onUndo
}: {
  blocks: UiBlock[]
  live: boolean
  fresh?: boolean
  awaiting: Set<string>
  onUndo?(toolCallId: string): Promise<void>
}) {
  const density = useHarness((s) => s.density)
  const [openOverride, setOpenOverride] = useState<boolean | null>(null)
  const traces = useMemo(() => blocks.flatMap((b) => (b.type === 'tool' ? [b.trace] : [])), [blocks])
  const stats = useMemo(() => activityStats(traces), [traces])
  const waiting = traces.some((t) => awaiting.has(t.id))
  const defaultOpen = density === 'verbose'
  const shown = waiting || (openOverride !== null ? openOverride : defaultOpen)
  const setOpen = (next: boolean) => setOpenOverride(next)

  const chevron = (
    <motion.span animate={{ rotate: shown ? 90 : 0 }} transition={{ duration: 0.18, ease: EASE }} className="flex shrink-0 text-dim">
      <CaretRight size={11} />
    </motion.span>
  )

  return (
    <motion.div initial={fresh ? { opacity: 0, y: 6 } : false} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 28 }} className="mb-3.5 mt-0.5">
      {live ? (
        <LiveLine blocks={blocks} start={startOf(traces)} open={shown} onToggle={() => setOpen(!shown)} />
      ) : (
        <button
          type="button"
          onClick={() => setOpen(!shown)}
          aria-expanded={shown}
          className="group flex min-h-9 w-full items-center gap-2.5 rounded-[10px] border border-line-strong px-3 py-1.5 text-left text-ui text-fg transition-colors hover:bg-panel mobile:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
        >
          {stats.failed ? <WarningCircle size={15} className="shrink-0 text-danger-hi" aria-hidden="true" /> : <Check size={14} className="shrink-0 text-ok" aria-hidden="true" />}
          <span className="min-w-0 flex-1 truncate">
            {!traces.length ? (
              'Thought it through'
            ) : stats.ms > 0 ? (
              <>
                Worked for {duration(stats.ms)}
                <span aria-hidden="true"> · </span>
                {stats.failed ? `${plural(stats.failed, 'step')} failed` : lowerFirst(describeTools(traces))}
              </>
            ) : stats.failed ? (
              `${plural(stats.failed, 'step')} failed`
            ) : (
              describeTools(traces)
            )}
          </span>
          {stats.changed && (
            <span className="shrink-0 font-mono text-caption tabular-nums">
              <span className="text-ok">+{stats.added}</span> <span className="text-danger">-{stats.removed}</span>
            </span>
          )}
          {chevron}
        </button>
      )}
      <AnimatePresence initial={false}>
        {shown && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25, ease: EASE }} className="overflow-hidden">
            <div className="pt-1">
              <StepList blocks={blocks} awaiting={awaiting} onUndo={onUndo} verbose={density === 'verbose'} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
})

function LiveLine({ blocks, start, open, onToggle }: { blocks: UiBlock[]; start: number | undefined; open: boolean; onToggle(): void }) {
  const last = blocks[blocks.length - 1]
  const timer = useSince(start, blocksKey(blocks))
  const step = last?.type === 'tool' && last.trace.status === 'running' ? liveStep(last.trace) : null
  return (
    <button onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-[9px] text-left text-ui text-muted">
      <PhaseDot phase={step ? 'tool' : last?.type === 'thinking' ? 'thinking' : 'tool'} />
      <span aria-live="polite" className="flex min-w-0 items-center gap-[9px]">
        {step ? (
          <>
            <span className="shrink-0 text-fg">{step.verb}</span>
            <span className="min-w-0 truncate font-mono text-caption text-dim">{step.target}</span>
          </>
        ) : (
          <span className="text-fg">{last?.type === 'thinking' ? 'Reasoning' : 'Reading the results'}</span>
        )}
      </span>
      <UsageNote />
      <span className="ml-auto shrink-0 font-mono text-caption text-dim">{timer}</span>
    </button>
  )
}

const plainThought = (text: string) =>
  text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .split('\n')
    .filter((l) => !/^\s*(\.{3}|…)?\s*$/.test(l))
    .join('\n')

const ROW = 'flex min-h-9 w-full items-center gap-2.5 rounded-[10px] border border-line-strong px-3 py-1.5 text-left text-ui text-muted transition-colors hover:bg-elev/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line mobile:min-h-11'

const Caret = ({ open }: { open: boolean }) => <CaretRight size={12} className={clsx('shrink-0 text-muted transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-90')} aria-hidden="true" />

export function StepList({ blocks, awaiting, onUndo, verbose, offset }: { blocks: UiBlock[]; awaiting: Set<string>; onUndo?(toolCallId: string): Promise<void>; verbose?: boolean; offset?: number }) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const rows = useMemo(() => stepRows(blocks, awaiting, offset), [blocks, awaiting, offset])
  const toggle = (key: string) =>
    setPicked((cur) => {
      const next = new Set(cur)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const tool = (t: ToolTrace) => {
    const open = !!verbose !== picked.has(t.id)
    return (
      <div key={t.id}>
        <ToolRow trace={t} open={open} awaiting={awaiting.has(t.id)} onToggle={() => toggle(t.id)} />
        {open && (
          <UnderStep>
            <StepDetails trace={t} onUndo={onUndo} />
          </UnderStep>
        )}
      </div>
    )
  }
  return (
    <div className="space-y-1">
      {rows.map((r) => {
        if (r.kind === 'thinking') return <ThinkingRow key={r.key} text={r.text} />
        if (r.kind === 'tool') return tool(r.trace)
        const open = !!verbose !== picked.has(r.key)
        return (
          <div key={r.key}>
            <button type="button" aria-expanded={open} onClick={() => toggle(r.key)} className={ROW}>
              <MagnifyingGlass size={15} className="shrink-0" aria-hidden="true" />
              <span className="shrink-0 font-medium text-fg">Explored</span>
              <span className="min-w-0 flex-1 truncate">{exploredText(r.traces)}</span>
              <span className="shrink-0 font-mono text-caption tabular-nums">{duration(spanMs(r.traces))}</span>
              <Caret open={open} />
            </button>
            {open && (
              <UnderStep>
                <div className="space-y-1">{r.traces.map(tool)}</div>
              </UnderStep>
            )}
          </div>
        )
      })}
    </div>
  )
}

function ThinkingRow({ text: raw }: { text: string }) {
  const text = useMemo(() => plainThought(raw), [raw])
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={ROW}>
        <Brain size={15} className="shrink-0" aria-hidden="true" />
        <span className="shrink-0 font-medium text-fg">Thought</span>
        <span className="min-w-0 flex-1 truncate">{!open && thoughtLine(raw)}</span>
        <Caret open={open} />
      </button>
      {open && (
        <UnderStep>
          <div className="selectable whitespace-pre-wrap break-words text-ui text-muted">{text}</div>
        </UnderStep>
      )}
    </div>
  )
}

const ToolRow = memo(function ToolRow({ trace, open, awaiting, onToggle }: { trace: ToolTrace; open: boolean; awaiting: boolean; onToggle(): void }) {
  const Icon = ICONS[trace.name] ?? Wrench
  const { verb, target } = trace.status === 'running' ? liveStep(trace) : toolVerb(trace)
  const failed = trace.status === 'error'
  const { added, removed, changed } = activityStats([trace])
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} className={ROW}>
      <Icon size={15} className={clsx('shrink-0', failed && 'text-danger-hi')} aria-hidden="true" />
      <span className="shrink-0 font-medium text-fg first-letter:uppercase">{verb}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-caption" title={target || undefined}>
        {target}
      </span>
      {awaiting ? (
        <span className="shrink-0 rounded-full bg-warn/10 px-2 py-px text-micro text-warn">{trace.name === 'ask_user' ? 'waiting for you' : 'awaiting approval'}</span>
      ) : trace.status === 'running' ? (
        <CircleNotch size={13} className="shrink-0 animate-spin motion-reduce:animate-none" />
      ) : failed ? (
        <span className="shrink-0 font-mono text-caption tabular-nums text-danger-hi">failed{trace.durationMs !== null ? ` · ${duration(trace.durationMs)}` : ''}</span>
      ) : changed ? (
        <span className="shrink-0 font-mono text-caption tabular-nums">
          <span className="text-ok">+{added}</span> <span className="text-danger-hi">-{removed}</span>
        </span>
      ) : (
        <span className="shrink-0 font-mono text-caption tabular-nums">{duration(trace.durationMs)}</span>
      )}
      <Caret open={open} />
    </button>
  )
})

export const ChangedFiles = memo(function ChangedFiles({ traces, onUndo }: { traces: ToolTrace[]; onUndo?(toolCallId: string): Promise<void> }) {
  const { files, added, removed, undoable } = useMemo(() => changedFiles(traces), [traces])
  const [busy, setBusy] = useState(false)
  if (!files.length) return null
  const undoAll = async () => {
    if (!onUndo) return
    setBusy(true)
    try {
      for (const id of undoable) await onUndo(id)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="my-2.5 space-y-1.5">
      <div className="flex items-center gap-2 px-0.5 text-caption text-dim">
        <span className="tabular-nums font-medium text-muted">
          {files.length} {files.length === 1 ? 'file' : 'files'} changed
        </span>
        <span className="font-mono tabular-nums text-ok">+{added}</span>
        <span className="font-mono tabular-nums text-danger">-{removed}</span>
        {onUndo && undoable.length > 0 ? (
          <button
            disabled={busy}
            onClick={() => void undoAll()}
            title="Restore every file as it was before this reply"
            className="ml-auto flex items-center gap-1 text-caption text-dim transition-colors hover:text-fg disabled:opacity-50"
          >
            <ArrowCounterClockwise size={12} />
            Undo all
          </button>
        ) : (
          !undoable.length && <span className="ml-auto text-caption text-dim">undone</span>
        )}
      </div>
      <div className="space-y-1">
        {files.map((f) => (
          <button
            key={f.path}
            type="button"
            onClick={() => useHarness.getState().requestToggleInspector('git')}
            className={clsx(
              'flex w-full items-center justify-between gap-3 rounded-lg border border-line bg-elev px-3 py-2 text-left transition-colors hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
              f.undone && 'line-through opacity-50'
            )}
          >
            <span className="flex min-w-0 items-center gap-2 font-mono text-caption text-fg">
              <FileText size={13} className="shrink-0 text-dim" aria-hidden="true" />
              <span className="truncate" title={f.path}>{f.path}</span>
            </span>
            <span className="shrink-0 font-mono text-caption tabular-nums">
              <span className="text-ok">+{f.added}</span> <span className="text-danger">-{f.removed}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
})
