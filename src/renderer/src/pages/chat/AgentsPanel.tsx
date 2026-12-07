import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { FolderPlus, GitMerge, NotePencil, Trash } from '@phosphor-icons/react'
import type { ChatSession, UiMessage } from '@shared/types'
import type { SessionPatch } from '@shared/api'
import { api } from '@/lib/api'
import { formatCost, formatTokens } from '@/lib/format'
import { chatAgents, runAbout, shortfall, type RunInfo } from '@/lib/workbar'
import { scrollToRun } from '@/components/WorkBar'
import { Button } from '@/components/ui'
import { takeAgentRun, useSetupNav } from './setupNav'

function RunRow({ run, focused }: { run: RunInfo; focused?: boolean }) {
  const short = shortfall(run)
  return (
    <button
      data-run={run.id}
      onClick={() => scrollToRun(run.cardId)}
      className={clsx('block w-full rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-elev', focused && 'bg-elev')}
      title="Show this run in the chat"
    >
      <div className="flex items-center gap-2 text-ui">
        <span
          className={clsx(
            'h-2 w-2 shrink-0 rounded-full',
            run.status === 'running' ? 'animate-pulse bg-warn' : run.outcome === 'partial' ? 'bg-warn' : run.status === 'done' && run.outcome !== 'blocked' ? 'bg-ok' : 'bg-danger'
          )}
          aria-label={run.status === 'running' ? 'Running' : (short ?? (run.status === 'done' ? 'Done' : 'Failed'))}
        />
        <span className="min-w-0 truncate text-fg" title={runAbout(run)}>
          {run.name}
        </span>
        {short && <span className={clsx('shrink-0 text-micro', run.outcome === 'partial' ? 'text-warn' : 'text-danger-hi')}>{short}</span>}
        <div className="flex-1" />
        {run.cost > 0 && <span className="shrink-0 font-mono text-caption tabular-nums text-dim">{formatCost(run.cost)}</span>}
      </div>
      <div className="mt-0.5 truncate pl-4 font-mono text-caption text-dim">
        {run.model ? `${run.model} · ` : ''}
        {run.tierName ? `${run.tierName} effort · ` : ''}
        {formatTokens(run.tokensIn)} in / {formatTokens(run.tokensOut)} out
      </div>
      {run.status === 'running'
        ? run.current && (
            <div className="mt-0.5 truncate pl-4 text-caption text-muted">
              Now: {run.current.tool} {run.current.summary}
            </div>
          )
        : ((run.stepText && run.step !== undefined) || run.files.length > 0) && (
            <div className="mt-0.5 flex gap-2 pl-4 text-caption text-muted">
              {run.stepText && run.step !== undefined && <span className="min-w-0 truncate">for step {run.step}: {run.stepText}</span>}
              {run.files.length > 0 && (
                <span className="shrink-0 text-dim" title={run.files.join('\n')}>
                  {run.files.length} file{run.files.length === 1 ? '' : 's'} changed
                </span>
              )}
            </div>
          )}
    </button>
  )
}

/** Every agent run in this chat, plus its live Swarm Blackboard & linked secondary repositories. */
export function AgentsPanel({ session, messages, update }: { session: ChatSession; messages: UiMessage[]; update(patch: SessionPatch): void }) {
  const { runs, cost } = useMemo(() => chatAgents(messages), [messages])
  const [sub, setSub] = useState<'runs' | 'swarm'>('runs')
  const [board, setBoard] = useState<{
    entries: { key: string; value: string; author: string; tags: string[]; updatedAt: number }[]
    claims: { path: string; owner: string; claimedAt: number }[]
  }>({ entries: [], claims: [] })

  const refreshBoard = useCallback(() => {
    void api.chat.blackboard(session.id).then(setBoard, () => undefined)
  }, [session.id])

  useEffect(() => {
    refreshBoard()
  }, [refreshBoard, messages.length, sub])

  const addExtraRepo = async () => {
    const picked = await api.app.pickPaths({ directory: true, title: 'Link secondary repository (read-only)' })
    const dir = picked[0]
    if (!dir) return
    const cur = session.extraWorkspaces ?? []
    if (cur.includes(dir) || dir === session.workspace) return
    update({ extraWorkspaces: [...cur, dir] })
  }

  const removeExtraRepo = (dir: string) => {
    update({ extraWorkspaces: (session.extraWorkspaces ?? []).filter((d) => d !== dir) })
  }

  // openAgentRun(): scroll to that run and mark it for a moment.
  const pending = useSetupNav((s) => s.run)
  const list = useRef<HTMLDivElement>(null)
  const [focused, setFocused] = useState<string | null>(null)
  useEffect(() => {
    if (!pending) return
    takeAgentRun(pending.seq)
    setSub('runs')
    setFocused(pending.id)
    const el = list.current?.querySelector<HTMLElement>(`[data-run="${CSS.escape(pending.id)}"]`)
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    el?.focus({ preventScroll: true })
  }, [pending])
  useEffect(() => {
    if (!focused) return
    const t = window.setTimeout(() => setFocused(null), 1600)
    return () => window.clearTimeout(t)
  }, [focused])

  const extraRepos = session.extraWorkspaces ?? []
  const swarmBadge = board.entries.length + board.claims.length + extraRepos.length

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-2.5">
        <div className="inline-flex rounded-md border border-line bg-card p-0.5">
          <button
            type="button"
            onClick={() => setSub('runs')}
            className={clsx('rounded px-2 py-0.5 text-caption font-medium transition', sub === 'runs' ? 'bg-elev-2 text-fg' : 'text-dim hover:text-fg')}
          >
            Runs{runs.length ? ` (${runs.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setSub('swarm')}
            className={clsx('rounded px-2 py-0.5 text-caption font-medium transition', sub === 'swarm' ? 'bg-elev-2 text-fg' : 'text-dim hover:text-fg')}
          >
            Swarm &amp; Repos{swarmBadge ? ` (${swarmBadge})` : ''}
          </button>
        </div>
        <div className="flex-1" />
        {cost > 0 && <span className="font-mono text-caption tabular-nums text-dim">{formatCost(cost)}</span>}
      </div>

      {sub === 'runs' ? (
        <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {runs.length ? (
            runs.map((r) => <RunRow key={r.id} run={r} focused={r.id === focused} />)
          ) : (
            <p className="px-3 py-6 text-center text-ui leading-relaxed text-dim">No agents yet.</p>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
          {/* Swarm Blackboard */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-caption font-semibold uppercase tracking-wider text-dim">
                <NotePencil size={13} /> Swarm Blackboard
              </span>
              <button type="button" onClick={refreshBoard} className="text-micro text-dim hover:text-fg">
                Refresh
              </button>
            </div>
            {board.entries.length === 0 && board.claims.length === 0 ? (
              <p className="rounded-lg border border-line bg-card px-3 py-3 text-caption text-dim">
                No shared notes or file claims yet. Parallel subagents coordinate here via <span className="font-mono">blackboard_write</span> and merge-conflict handoffs.
              </p>
            ) : (
              <div className="space-y-1.5">
                {board.entries.map((e) => {
                  const isConflict = e.tags.includes('merge-conflict')
                  const isResolved = e.tags.includes('resolved')
                  return (
                    <div
                      key={e.key}
                      className={clsx(
                        'rounded-lg border bg-card p-2.5 text-caption',
                        isConflict && !isResolved ? 'border-warn/40' : isResolved ? 'border-ok/35' : 'border-line'
                      )}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="flex items-center gap-1 font-mono font-semibold text-fg">
                          {isConflict && <GitMerge size={12} className={isResolved ? 'text-ok' : 'text-warn'} />}
                          {e.key}
                        </span>
                        <span className="rounded-full border border-line bg-elev px-1.5 py-0.5 text-micro text-dim">{e.author}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-muted">{e.value}</p>
                    </div>
                  )
                })}
                {board.claims.length > 0 && (
                  <div className="rounded-lg border border-line bg-card p-2.5">
                    <div className="mb-1 text-micro font-semibold uppercase tracking-wider text-dim">Active File Claims</div>
                    <div className="space-y-1">
                      {board.claims.map((c) => (
                        <div key={c.path} className="flex items-center justify-between gap-2 font-mono text-micro">
                          <span className="truncate text-fg">{c.path}</span>
                          <span className="shrink-0 text-agent">{c.owner}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Multi-Root Secondary Repositories */}
          <div className="space-y-2 border-t border-line pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption font-semibold uppercase tracking-wider text-dim">Linked Repos (Read-Only)</span>
              <Button size="sm" onClick={() => void addExtraRepo()}>
                <FolderPlus size={13} /> Add repo
              </Button>
            </div>
            {extraRepos.length === 0 ? (
              <p className="text-caption text-dim">Link secondary folders so the agent can read across microservices or shared SDKs in this chat.</p>
            ) : (
              <div className="space-y-1.5">
                {extraRepos.map((dir) => (
                  <div key={dir} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-card px-2.5 py-2">
                    <div className="min-w-0">
                      <div className="truncate text-caption font-medium text-fg">{dir.split(/[\\/]/).filter(Boolean).pop() ?? dir}</div>
                      <div className="truncate font-mono text-micro text-dim">{dir}</div>
                    </div>
                    <button type="button" onClick={() => removeExtraRepo(dir)} className="text-dim hover:text-danger-hi" aria-label="Unlink repository">
                      <Trash size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
