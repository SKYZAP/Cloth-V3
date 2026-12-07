import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { motion } from 'motion/react'
import { ArrowSquareOut, CheckCircle, GitBranch, MinusCircle, XCircle } from '@phosphor-icons/react'
import type { JobReport, ToolTrace, UiMessage } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { useApp } from '@/lib/store'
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
            <OpenChat id={r.chatId} label="Open" />
          </span>
        )
      })}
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
