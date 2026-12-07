import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { motion } from 'motion/react'
import { Archive, ArrowSquareOut, CaretDown, CheckCircle, GitBranch, GitMerge, MinusCircle, Trash, XCircle } from '@phosphor-icons/react'
import type { JobReport, PlanFileChange, ToolTrace, UiMessage, WorktreeFinish, WorktreeStatus } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { confirmAction } from '@/components/ui'
import { runAbout, runCardId, runName } from '@/lib/workbar'

/*
 * Background jobs: a job an agent started with `task` (background) runs as a chat of its own. Its call shows as one line
 * that opens that chat; its report comes back as a line in the chat that started it.
 */

/** Whether a chat is working now, kept up to date. */
function useChatRunning(id: string): boolean {
  const [running, setRunning] = useState(false)
  useEffect(() => {
    let live = true
    void api.chat.running().then((ids) => live && setRunning(ids.includes(id)))
    return () => {
      live = false
    }
  }, [id])
  useEvent('chat', (e) => {
    if (e.sessionId !== id) return
    if (e.type === 'start') setRunning(true)
    if (e.type === 'end') setRunning(false)
  })
  return running
}

/** A chat's title, for naming the chat a job came from. */
function useChatTitle(id: string): string | null {
  const [title, setTitle] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void api.chat.list().then((list) => live && setTitle(list.find((c) => c.id === id)?.title ?? null))
    return () => {
      live = false
    }
  }, [id])
  return title
}

const open = (id: string) => useApp.getState().openChatById(id)

function OpenChat({ id, label = 'Open its chat' }: { id: string; label?: string }) {
  return (
    <button onClick={() => open(id)} className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-caption text-muted transition-colors hover:bg-elev-2 hover:text-fg">
      {label}
      <ArrowSquareOut size={12} aria-hidden />
    </button>
  )
}

/** The call that started a background job: who works on it, whether it still runs, and its chat. */
export function BackgroundJobLine({ trace, fresh }: { trace: ToolTrace; fresh?: boolean }) {
  const run = trace.subagent!
  const id = run.chatId!
  const running = useChatRunning(id)
  return (
    <motion.div id={runCardId(trace.id)} initial={fresh ? { opacity: 0, y: 6 } : false} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 28 }} className="-ml-1 mb-1.5 flex min-w-0 items-center gap-2 rounded-lg px-2 py-1">
      {running ? (
        <span aria-label="Working" className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-line-strong border-t-agent motion-reduce:animate-none" />
      ) : (
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full border border-line-strong" />
      )}
      <span title={runAbout(run)} className={clsx('shrink-0 text-ui font-semibold', run.agent ? 'text-agent' : 'text-fg')}>
        {runName(run)}
      </span>
      <span className="min-w-[6rem] flex-1 truncate text-ui text-muted">{run.description}</span>
      {run.branch && (
        // The job's name comes first: the branch gives way, and shows whole on hover.
        <span title={`Works on branch ${run.branch}`} className="flex min-w-0 max-w-[30%] shrink-[2] items-center gap-1 font-mono text-caption text-dim">
          <GitBranch size={12} aria-hidden className="shrink-0" />
          <span className="truncate">{run.branch}</span>
        </span>
      )}
      <span className="shrink-0 text-caption text-dim">{running ? 'In the background' : 'Background job'}</span>
      <OpenChat id={id} />
    </motion.div>
  )
}

const STATUS: Record<JobReport['status'], { word: string; cls: string; Icon: typeof CheckCircle }> = {
  done: { word: 'finished', cls: 'text-ok', Icon: CheckCircle },
  failed: { word: 'failed', cls: 'text-danger-hi', Icon: XCircle },
  stopped: { word: 'was stopped', cls: 'text-warn', Icon: MinusCircle }
}

/** Background jobs' reports, back in the chat that started them (their text went to the agent). */
export function JobReportsLine({ message, fresh }: { message: UiMessage; fresh: boolean }) {
  const reports = message.jobReports ?? []
  const [open, setOpen] = useState<string | null>(null)
  return (
    <motion.div initial={fresh ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0 }} className="mb-7 flex flex-col items-end gap-1">
      {reports.map((r) => {
        const s = STATUS[r.status]
        return (
          <span key={r.chatId} className="flex max-w-full items-center gap-1.5 rounded-full border border-line bg-elev py-0.5 pl-3 pr-1 text-caption text-muted">
            <s.Icon size={13} weight="fill" aria-hidden className={clsx('shrink-0', s.cls)} />
            <span className="min-w-0 truncate">
              Background job <span className="text-fg">{r.title}</span> {s.word}
              {r.branch && <span className="text-dim"> · on {r.branch}</span>}
            </span>
            {r.branch && (
              <button
                type="button"
                aria-expanded={open === r.chatId}
                onClick={() => setOpen((o) => (o === r.chatId ? null : r.chatId))}
                className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-caption text-muted transition-colors hover:bg-elev-2 hover:text-fg"
              >
                Merge…
                <CaretDown size={11} aria-hidden className={clsx('transition-transform motion-reduce:transition-none', open === r.chatId && 'rotate-180')} />
              </button>
            )}
            <OpenChat id={r.chatId} label="Open" />
          </span>
        )
      })}
      {open && (
        <div className="w-full max-w-[34rem]">
          <JobBranchPanel chatId={open} />
        </div>
      )}
      {!reports.length && <span className="rounded-full border border-line bg-elev px-3 py-1 text-caption text-muted">Background jobs reported back</span>}
    </motion.div>
  )
}

/** Above a background job's brief: the chat whose agent started it. */
export function JobBriefNote({ from }: { from: string }) {
  const title = useChatTitle(from)
  return (
    <div className="flex items-center gap-1 text-caption text-dim">
      <span>Brief from {title ? <span className="text-muted">{title}</span> : 'another chat'}, whose agent started this job. Its report goes back there.</span>
      {title && <OpenChat id={from} label="Open" />}
    </div>
  )
}

const MARK: Record<PlanFileChange['change'], { sign: string; cls: string; word: string }> = {
  add: { sign: '+', cls: 'text-ok', word: 'Added' },
  change: { sign: '~', cls: 'text-warn', word: 'Changed' },
  remove: { sign: '−', cls: 'text-danger-hi', word: 'Removed' }
}

/** How many changed files the panel lists before "and N more". */
const FILES_SHOWN = 8

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/**
 * A background job's branch, waiting to be merged: what it changes and the ways to end it. Shown at the end of the
 * job's chat, and under the job's report in the chat that started it. Merge brings the work into the branch the job
 * started from; Keep leaves it on its branch; Discard deletes it. All three remove the job's copy of the folder.
 */
export function JobBranchPanel({ chatId, fresh }: { chatId: string; fresh?: boolean }) {
  const running = useChatRunning(chatId)
  const [status, setStatus] = useState<WorktreeStatus | null | undefined>(undefined)
  const [busy, setBusy] = useState<WorktreeFinish['action'] | null>(null)
  const [done, setDone] = useState<WorktreeFinish | null>(null)
  const load = () =>
    api.worktrees.status(chatId).then(
      (st) => setStatus(st),
      () => setStatus(null)
    )
  useEffect(() => {
    void load()
  }, [chatId, running]) // eslint-disable-line react-hooks/exhaustive-deps
  useEvent('chat', (e) => {
    if (e.sessionId === chatId && e.type === 'setup') void load()
  })

  const finish = async (action: WorktreeFinish['action']) => {
    if (!status) return
    if (action === 'discard' && !(await confirmAction(`Every change on ${status.branch} is deleted, committed or not.`, { title: 'Discard the job’s work?', confirmLabel: 'Discard', danger: true }))) return
    setBusy(action)
    const r = await attempt(() => api.worktrees.finish(chatId, action))
    setBusy(null)
    if (!r) return
    // A toast as well: in the job's own chat the panel goes once its branch does.
    useApp.getState().toast(r.message, r.ok ? 'ok' : 'error')
    if (r.ok) setDone(r)
    void load()
  }

  if (done)
    return (
      <p role="status" className="mb-6 flex items-center gap-1.5 rounded-[10px] border border-line bg-elev px-3 py-2 text-caption text-muted">
        <CheckCircle size={14} weight="fill" aria-hidden className={done.action === 'discard' ? 'text-dim' : 'text-ok'} />
        {done.message}
      </p>
    )
  if (status === undefined) return null
  // Not on a branch any more: merged, kept or discarded already.
  if (!status)
    return (
      <p className="mb-6 rounded-[10px] border border-line bg-elev px-3 py-2 text-caption text-dim">
        The job’s branch is closed: its work was merged, kept on the branch, or discarded.
      </p>
    )
  const files = status.files ?? []
  return (
    <motion.section
      aria-label="The job’s branch"
      initial={fresh ? { opacity: 0, y: 6 } : false}
      animate={{ opacity: 1, y: 0 }}
      className="mb-6 grid gap-3 rounded-[12px] border border-line bg-[linear-gradient(#17171c,#121216)] p-4"
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <GitBranch size={14} weight="bold" aria-hidden className="shrink-0 self-center text-ok" />
        <span className="min-w-0 truncate font-mono text-caption text-fg" title={status.branch}>
          {status.branch}
        </span>
        <span className="text-caption text-dim">
          from <span className="font-mono">{status.base}</span>
          {status.behind ? `, ${status.behind} behind` : ''}
        </span>
      </div>
      <p className="text-ui text-muted">
        {files.length
          ? `The job changed ${plural(files.length, 'file')}${status.uncommitted ? `, ${status.uncommitted} not committed yet` : ''}. They stay on its branch until you merge them.`
          : 'The job hasn’t changed any files on its branch.'}
      </p>
      {files.length > 0 && (
        <ul className="grid gap-[5px]">
          {files.slice(0, FILES_SHOWN).map((f) => {
            const m = MARK[f.change]
            return (
              <li key={f.path} title={`${m.word}: ${f.path}`} className="flex min-w-0 items-center gap-1.5 font-mono text-[11.5px] text-muted">
                <span aria-hidden="true" className={clsx('w-3.5 shrink-0 text-center font-semibold', m.cls)}>
                  {m.sign}
                </span>
                <span className="sr-only">{m.word}</span>
                <span className="truncate [direction:rtl] [text-align:left]">
                  <bdi>{f.path}</bdi>
                </span>
              </li>
            )
          })}
          {files.length > FILES_SHOWN && <li className="pl-5 text-micro text-dim">and {files.length - FILES_SHOWN} more</li>}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!!busy || running || !files.length} onClick={() => void finish('merge')} className="flex h-8 items-center gap-1.5 rounded-lg bg-crimson px-3 text-caption font-medium text-white transition-colors hover:bg-crimson-hi disabled:bg-elev-2 disabled:text-dim">
          <GitMerge size={14} aria-hidden />
          {busy === 'merge' ? 'Merging…' : `Merge into ${status.base}`}
        </button>
        <button type="button" disabled={!!busy || running} onClick={() => void finish('keep')} className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-elev px-3 text-caption font-medium text-fg transition-colors hover:bg-elev-2 disabled:opacity-50">
          <Archive size={14} aria-hidden />
          {busy === 'keep' ? 'Keeping…' : 'Keep the branch'}
        </button>
        <button type="button" disabled={!!busy || running} onClick={() => void finish('discard')} className="flex h-8 items-center gap-1.5 rounded-lg px-3 text-caption font-medium text-muted transition-colors hover:bg-elev-2 hover:text-danger-hi disabled:opacity-50">
          <Trash size={14} aria-hidden />
          Discard…
        </button>
        {running && <span className="text-caption text-dim">The job is still working. Merge once it finishes.</span>}
      </div>
    </motion.section>
  )
}
