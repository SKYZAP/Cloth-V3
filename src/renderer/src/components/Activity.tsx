import { createContext, memo, useContext, useMemo, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowCounterClockwise, Brain, CaretRight, Check, CircleNotch, FileText, Wrench } from '@phosphor-icons/react'
import type { ToolTrace, UiBlock } from '@shared/types'
import { duration, formatCost, formatTokens } from '@/lib/format'
import { activityStats, changedFiles } from '@/lib/activity'
import { blocksKey, startOf, useSince } from '@/lib/since'
import { useHarness } from '@/lib/harness'
import { describeTools, ICONS, liveStep, ToolTraceCard, toolVerb } from './ToolTrace'

const EASE = [0.32, 0.72, 0, 1] as const

/** The streaming reply's tokens and cost so far, for its status line. Null when nothing streams. */
export const LiveUsage = createContext<{ tokens: number; cost: number } | null>(null)

/** The pulsing dot that leads a live status line: its colour says what the reply is doing. */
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

/** "74k tokens, $0.13": quiet, after the step. */
export function UsageNote({ className }: { className?: string }) {
  const u = useContext(LiveUsage)
  if (!u || (!u.tokens && !u.cost)) return null
  const parts = [u.tokens > 0 && `${formatTokens(u.tokens)} tokens`, u.cost > 0 && formatCost(u.cost)].filter(Boolean)
  return <span className={clsx('shrink-0 whitespace-nowrap text-caption tabular-nums text-dim', className)}>{parts.join(', ')}</span>
}

const lowerFirst = (s: string) => s && s[0].toLowerCase() + s.slice(1)

/** A stretch of thinking and tool calls, folded into one quiet line that opens into a slim timeline. */
export const ActivityGroup = memo(function ActivityGroup({
  blocks,
  live,
  fresh,
  awaiting,
  onUndo
}: {
  blocks: UiBlock[]
  /** The turn is streaming and this is its last item: show the current step in place of the summary. */
  live: boolean
  fresh?: boolean
  awaiting: Set<string>
  onUndo?(toolCallId: string): Promise<void>
}) {
  const density = useHarness((s) => s.density)
  const [openOverride, setOpenOverride] = useState<boolean | null>(null)
  const [rows, setRows] = useState<Set<string>>(new Set())
  const traces = useMemo(() => blocks.flatMap((b) => (b.type === 'tool' ? [b.trace] : [])), [blocks])
  const stats = useMemo(() => activityStats(traces), [traces])
  // Nothing that needs the person stays hidden. Verbose opens groups by default; compact folds them unless clicked.
  const waiting = traces.some((t) => awaiting.has(t.id))
  const defaultOpen = density === 'verbose'
  const shown = waiting || (openOverride !== null ? openOverride : defaultOpen)
  const setOpen = (next: boolean) => setOpenOverride(next)
  const toggleRow = (id: string) =>
    setRows((cur) => {
      const next = new Set(cur)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const caret = (
    <motion.span animate={{ rotate: shown ? 90 : 0 }} transition={{ duration: 0.18, ease: EASE }} className="flex shrink-0">
      <CaretRight size={11} />
    </motion.span>
  )

  return (
    <motion.div initial={fresh ? { opacity: 0, y: 6 } : false} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 28 }} className="mb-3.5 mt-0.5">
      {live ? (
        <LiveLine blocks={blocks} start={startOf(traces)} open={shown} onToggle={() => setOpen(!open)} />
      ) : (
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={shown}
          className="inline-flex max-w-full items-center gap-2 rounded-md py-0.5 text-left text-caption text-dim transition-colors hover:text-fg"
        >
          {traces.some((t) => t.status === 'error') ? caret : <Check size={12} weight="bold" className="shrink-0 text-ok" />}
          <span className="min-w-0 truncate">
            {!traces.length ? (
              'Thought it through'
            ) : stats.ms > 0 ? (
              <>
                Worked for {duration(stats.ms)}
                <span aria-hidden="true"> · </span>
                {lowerFirst(describeTools(traces))}
              </>
            ) : (
              describeTools(traces)
            )}
          </span>
          {stats.changed && (
            <span className="shrink-0 font-mono text-caption tabular-nums">
              <span className="text-ok">+{stats.added}</span> <span className="text-danger">-{stats.removed}</span>
            </span>
          )}
        </button>
      )}
      <AnimatePresence initial={false}>
        {shown && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25, ease: EASE }} className="overflow-hidden">
            <div className="my-1.5 ml-1.5 border-l border-line pl-4">
              {blocks.map((b, i) =>
                b.type === 'thinking' ? (
                  <ThinkingRow key={`think:${i}`} text={b.text} />
                ) : b.type === 'tool' ? (
                  <div key={b.trace.id}>
                    <ToolRow trace={b.trace} open={density === 'verbose' || rows.has(b.trace.id)} awaiting={awaiting.has(b.trace.id)} onToggle={() => toggleRow(b.trace.id)} />
                    {(density === 'verbose' || rows.has(b.trace.id)) && (
                      <div className="mb-2 ml-[26px] [&>div]:mb-0">
                        <ToolTraceCard trace={b.trace} awaiting={awaiting.has(b.trace.id)} onUndo={onUndo} compact defaultOpen />
                      </div>
                    )}
                  </div>
                ) : null
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
})

/** The step in progress, updated in place, with a timer since the group started (its first step's reply). */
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

/** Reasoning summaries arrive as Markdown ("**Title**\n\n…"): plain text reads better in the timeline. */
const plainThought = (text: string) =>
  text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .split('\n')
    .filter((l) => !/^\s*(\.{3}|…)?\s*$/.test(l))
    .join('\n')

export function ThinkingRow({ text: raw }: { text: string }) {
  const text = useMemo(() => plainThought(raw), [raw])
  const [full, setFull] = useState(false)
  const toggle = () => {
    // Selecting text should not fold it.
    if (window.getSelection()?.toString()) return
    setFull(!full)
  }
  return (
    <div className="-ml-1.5 grid grid-cols-[16px_minmax(0,1fr)] gap-2.5 px-1.5 py-1 text-ui">
      <span className="mt-[4px] flex text-dim">
        <Brain size={13} />
      </span>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={full}
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setFull(!full)
          }
        }}
        className={clsx('selectable cursor-pointer whitespace-pre-wrap italic text-dim', !full && 'line-clamp-2')}
      >
        {text}
      </div>
    </div>
  )
}

export const ToolRow = memo(function ToolRow({ trace, open, awaiting, onToggle }: { trace: ToolTrace; open: boolean; awaiting: boolean; onToggle(): void }) {
  const Icon = ICONS[trace.name] ?? Wrench
  // Running steps read in the present tense ("Reading"), finished ones in the past ("Read").
  const { verb, target } = trace.status === 'running' ? liveStep(trace) : toolVerb(trace)
  const failed = trace.status === 'error'
  return (
    <button
      onClick={onToggle}
      aria-expanded={open}
      className={clsx('-ml-1.5 grid w-full grid-cols-[16px_minmax(0,1fr)_auto] items-baseline gap-2.5 rounded-[7px] px-1.5 py-1 text-left text-ui text-muted transition-colors hover:bg-panel', open && 'bg-panel')}
    >
      <span className={clsx('flex self-center', failed ? 'text-danger-hi' : 'text-dim')}>
        <Icon size={13} />
      </span>
      <span className="min-w-0 truncate">
        <span className="font-medium text-fg">{verb}</span> <span className="font-mono text-caption text-dim">{target}</span>
      </span>
      {awaiting ? (
        <span className="self-center rounded-full bg-warn/10 px-2 py-px text-micro text-warn">{trace.name === 'ask_user' ? 'waiting for you' : 'awaiting approval'}</span>
      ) : trace.status === 'running' ? (
        <CircleNotch size={12} className="self-center animate-spin text-dim motion-reduce:animate-none" />
      ) : (
        <span className={clsx('font-mono text-caption', failed ? 'text-danger-hi' : 'text-dim')}>
          {failed ? `failed${trace.durationMs !== null ? ` · ${duration(trace.durationMs)}` : ''}` : duration(trace.durationMs)}
        </span>
      )}
    </button>
  )
})

/** Cursor stacked full-width file-diff pills: clicking any file opens the diff review drawer. */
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
