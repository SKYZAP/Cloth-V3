import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { ArrowSquareOut, GitBranch, GitMerge, GitPullRequest, Trash, Archive } from '@phosphor-icons/react'
import type { ChatSession, WorktreeFinish, WorktreeStatus } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { confirmAction } from '@/components/ui'

type Update = (p: Partial<ChatSession>) => Promise<void>

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** Start a worktree for the chat: a checkout of its folder's repository on a new branch. */
export async function startWorktree(session: ChatSession, update: Update): Promise<void> {
  const st = await attempt(() => api.worktrees.start(session.id))
  // Reload the chat: its folder is now the worktree.
  if (st) await update({})
}

/**
 * The chat's worktree in the Folder menu: its branch, how far it is from where it started, and the ways to end it.
 * Open pull request keeps the worktree (later work is pushed to the same PR); the others take the chat back to its folder.
 */
export function WorktreeOptions({ session, update }: { session: ChatSession; update: Update }) {
  const w = session.worktree
  const [status, setStatus] = useState<WorktreeStatus | null>(null)
  const [busy, setBusy] = useState<WorktreeFinish['action'] | null>(null)
  useEffect(() => {
    if (w) void api.worktrees.status(session.id).then(setStatus, () => undefined)
  }, [session.id, w?.branch, w?.prUrl]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!w) return null

  const finish = async (action: WorktreeFinish['action']) => {
    if (action === 'discard' && !(await confirmAction(`Every change on ${w.branch} is deleted, committed or not. The chat goes back to its folder.`, { title: 'Discard this branch?', confirmLabel: 'Discard', danger: true }))) return
    setBusy(action)
    const r = await attempt(() => api.worktrees.finish(session.id, action))
    setBusy(null)
    if (!r) return
    useApp.getState().toast(r.message, r.ok ? 'ok' : 'error')
    await update({})
  }

  const row = 'flex h-8 items-center gap-2 rounded-lg px-2 text-left text-ui text-muted hover:bg-elev-2 hover:text-fg disabled:opacity-50'
  return (
    <div className="grid gap-2 rounded-[10px] border border-line bg-bg p-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <GitBranch size={15} weight="bold" className="shrink-0 text-ok" />
        <span className="min-w-0 flex-1 truncate font-mono text-caption text-fg" title={w.branch}>
          {w.branch}
        </span>
      </div>
      <p className="text-caption text-dim">
        From <span className="font-mono">{w.base}</span>
        {status ? `: ${plural(status.ahead, 'commit')} ahead${status.behind ? `, ${status.behind} behind` : ''}${status.uncommitted ? `, ${plural(status.uncommitted, 'file')} not committed yet` : ''}.` : '.'}
      </p>
      <div className="grid gap-0.5">
        <button type="button" disabled={!!busy} onClick={() => void finish('merge')} className={row}>
          <GitMerge size={14} className="shrink-0" /> {busy === 'merge' ? 'Merging…' : `Merge back into ${w.base}`}
        </button>
        <button type="button" disabled={!!busy} onClick={() => void finish('pr')} className={row}>
          <GitPullRequest size={14} className="shrink-0" /> {busy === 'pr' ? 'Pushing…' : w.prUrl ? 'Push to the pull request' : 'Open a pull request'}
        </button>
        {w.prUrl && (
          <button type="button" onClick={() => void api.app.openExternal(w.prUrl!)} className={clsx(row, 'text-crimson-text')}>
            <ArrowSquareOut size={14} className="shrink-0" /> <span className="truncate">{w.prUrl.replace(/^https?:\/\/(www\.)?github\.com\//, '')}</span>
          </button>
        )}
        <button type="button" disabled={!!busy} onClick={() => void finish('keep')} className={row}>
          <Archive size={14} className="shrink-0" /> Keep the branch, leave the worktree
        </button>
        <button type="button" disabled={!!busy} onClick={() => void finish('discard')} className={clsx(row, 'hover:text-danger-hi')}>
          <Trash size={14} className="shrink-0" /> Discard
        </button>
      </div>
    </div>
  )
}
