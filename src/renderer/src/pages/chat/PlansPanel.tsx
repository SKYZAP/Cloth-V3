import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { ArrowLeft, ArrowsOut, FolderOpen, ListChecks } from '@phosphor-icons/react'
import type { PlanFile } from '@shared/types'
import { api } from '@/lib/api'
import { Modal } from '@/components/ui'
import { Markdown } from '@/components/Markdown'

const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-crimson-line'

const when = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(at).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })

function usePlanText(file: string | null): string | null {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    setText(null)
    if (!file) return
    let cancelled = false
    void api.plans.read(file).then(
      (t) => !cancelled && setText(t),
      () => !cancelled && setText('This plan’s file is gone from the plans folder.')
    )
    return () => {
      cancelled = true
    }
  }, [file])
  return text
}

/**
 * The Documents tab's Plans: every plan Plan mode presented, saved as Markdown in ~/.cloth/plans. This chat's come
 * first. A plan opened from its box in the chat reads here in the panel; one picked from the list opens in a window.
 */
export function PlansPanel({ sessionId, focus, version }: { sessionId: string; focus: string | null; version: number }) {
  const [plans, setPlans] = useState<PlanFile[] | null>(null)
  const [reading, setReading] = useState<string | null>(focus)
  const [windowed, setWindowed] = useState<string | null>(null)
  useEffect(() => {
    void api.plans.list().then(setPlans, () => setPlans([]))
  }, [version, focus])
  useEffect(() => {
    if (focus) setReading(focus)
  }, [focus])
  const text = usePlanText(reading)
  const mine = (plans ?? []).filter((p) => p.chatId === sessionId)
  const others = (plans ?? []).filter((p) => p.chatId !== sessionId)
  const current = plans?.find((p) => p.file === reading)

  if (reading)
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center gap-1 px-2 pt-2">
          <button type="button" onClick={() => setReading(null)} className={clsx('flex h-7 items-center gap-1.5 rounded-lg px-2 text-caption text-muted hover:bg-elev-2 hover:text-fg', FOCUS)}>
            <ArrowLeft size={12} aria-hidden="true" /> All plans
          </button>
          <span className="flex-1" />
          <button type="button" onClick={() => setWindowed(reading)} title="Open larger" aria-label="Open larger" className={clsx('flex h-7 w-7 items-center justify-center rounded-lg text-dim hover:bg-elev-2 hover:text-fg', FOCUS)}>
            <ArrowsOut size={13} />
          </button>
          <button type="button" onClick={() => void api.plans.reveal(reading)} title="Show in folder" aria-label="Show in folder" className={clsx('flex h-7 w-7 items-center justify-center rounded-lg text-dim hover:bg-elev-2 hover:text-fg', FOCUS)}>
            <FolderOpen size={13} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 text-ui">
          {current && <div className="mb-1 mt-1 font-mono text-caption text-dim">~/.cloth/plans/{current.file}</div>}
          {text === null ? <p className="py-4 text-caption text-dim">Loading…</p> : <Markdown text={text} />}
        </div>
        <PlanWindow file={windowed} onClose={() => setWindowed(null)} />
      </div>
    )

  return (
    <div className="h-full overflow-y-auto px-2 pb-6 pt-2">
      {plans === null ? null : !plans.length ? (
        <p className="px-2 py-4 text-ui text-dim">No plans yet. Switch the chat to Plan mode from the message box: the plans it presents are kept here, and in ~/.cloth/plans.</p>
      ) : (
        <>
          <PlanList label="This chat" plans={mine} onOpen={setWindowed} />
          <PlanList label={mine.length ? 'Other chats' : 'All plans'} plans={others} onOpen={setWindowed} />
          <button type="button" onClick={() => void api.plans.reveal()} className={clsx('mt-2 flex h-7 items-center gap-1.5 rounded-lg px-2 text-caption text-dim hover:text-fg', FOCUS)}>
            <FolderOpen size={12} aria-hidden="true" /> Show the plans folder
          </button>
        </>
      )}
      <PlanWindow file={windowed} onClose={() => setWindowed(null)} />
    </div>
  )
}

function PlanList({ label, plans, onOpen }: { label: string; plans: PlanFile[]; onOpen(file: string): void }) {
  if (!plans.length) return null
  return (
    <section className="mb-2">
      <h3 className="px-2 pb-1 pt-2 text-caption text-dim">{label}</h3>
      <ul>
        {plans.map((p) => (
          <li key={p.file}>
            <button type="button" onClick={() => onOpen(p.file)} aria-haspopup="dialog" className={clsx('grid w-full grid-cols-[16px_minmax(0,1fr)] items-start gap-2 rounded-[10px] px-2 py-2 text-left hover:bg-elev', FOCUS)}>
              <ListChecks size={14} className="mt-0.5 text-crimson-text" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block truncate text-ui font-semibold" title={p.title}>
                  {p.title}
                </span>
                <span className="block text-caption text-dim">
                  {p.steps} {p.steps === 1 ? 'step' : 'steps'}, {when(p.createdAt)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** A plan in a window, for reading at full width. */
function PlanWindow({ file, onClose }: { file: string | null; onClose(): void }) {
  const text = usePlanText(file)
  return (
    <Modal open={!!file} onClose={onClose} width={720} title={<span className="font-mono text-ui">{file}</span>}>
      <div className="text-ui">{text === null ? <p className="text-caption text-dim">Loading…</p> : <Markdown text={text} />}</div>
    </Modal>
  )
}
