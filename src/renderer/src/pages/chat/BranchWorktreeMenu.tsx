import { useRef, useState } from 'react'
import clsx from 'clsx'
import { Check, FolderSimple, GitBranch, GitFork, Plus } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import type { ChatSession, GitBranch as Branch, GitWorktree } from '@shared/types'
import { api } from '@/lib/api'
import { useFocusOnOpen, useSyncEffect } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { attempt, useApp } from '@/lib/store'
import { Segmented } from './StatusLine'
import { WorktreeOptions } from './Worktree'

export function BranchWorktreeMenu({
  session,
  currentBranch,
  running,
  onSessionChange,
  onGitChanged,
  onClose
}: {
  session: ChatSession
  currentBranch: string | null
  running: boolean
  onSessionChange(s: ChatSession): void
  onGitChanged(): void
  onClose(): void
}) {
  const [tab, setTab] = useState<'branches' | 'worktrees'>(session.worktree ? 'worktrees' : 'branches')
  const [branches, setBranches] = useState<Branch[] | null>(null)
  const [worktrees, setWorktrees] = useState<GitWorktree[] | null>(null)
  const [query, setQuery] = useState('')
  const [working, setWorking] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useSyncEffect(() => {
    let live = true
    void Promise.all([
      api.panel.gitBranches(session.id).catch(warned('listing branches', [] as Branch[])),
      api.panel.gitWorktrees(session.id).catch(warned('listing worktrees', [] as GitWorktree[]))
    ]).then(([bs, ws]) => {
      if (!live) return
      setBranches(bs)
      setWorktrees(ws)
    })
    return () => {
      live = false
    }
  }, [session.id, session.workspace, session.worktree?.branch])

  useFocusOnOpen(tab === 'branches' && !isMobile, inputRef, [tab])

  const q = query.trim()
  const shown = (branches ?? []).filter((b) => !q || b.name.toLowerCase().includes(q.toLowerCase()))
  const local = shown.filter((b) => !b.remote)
  const remote = shown.filter((b) => b.remote)
  const exact = (branches ?? []).find((b) => !b.remote && b.name === q)
  const canCreate = !!q && !exact && !/\s/.test(q)
  const busy = running || !!working || !!session.container

  const runBranch = async (label: string, fn: () => Promise<unknown>, verb: string, name: string) => {
    setWorking(label)
    const ok = await attempt(fn)
    setWorking(null)
    if (!ok) return
    useApp.getState().toast(`${verb} ${name}`, 'ok')
    onGitChanged()
    onClose()
  }

  const switchWorktree = async (w: GitWorktree) => {
    if (w.current) return onClose()
    setWorking(w.path)
    const updated = await attempt(() => api.worktrees.switch(session.id, w.path))
    setWorking(null)
    if (!updated) return
    const label = w.branch ?? (w.path.split(/[\\/]/).pop() || w.path)
    useApp.getState().toast(`Switched to worktree ${label}`, 'ok')
    onSessionChange(updated)
    onGitChanged()
    onClose()
  }

  const switchBranch = (b: Branch) => {
    if (b.current) return onClose()
    const wt = !b.remote ? (worktrees ?? []).find((w) => !w.current && w.branch === b.name) : undefined
    if (wt) return void switchWorktree(wt)
    const nextName = b.remote ? b.name.slice(b.name.indexOf('/') + 1) : b.name
    void runBranch(b.name, () => api.panel.gitSwitch(session.id, b.name, b.remote), 'Switched to', nextName)
  }

  const createBranch = () => void runBranch('create', () => api.panel.gitCreateBranch(session.id, q), 'Created branch', q)

  const startWorktree = async () => {
    setWorking('start-wt')
    const st = await attempt(() => api.worktrees.start(session.id), 'Worktree branch created')
    if (st) {
      const fresh = (await api.chat.list()).find((c) => c.id === session.id)
      if (fresh) onSessionChange(fresh)
      onGitChanged()
      onClose()
    }
    setWorking(null)
  }

  const moveFocus = (delta: 1 | -1) => {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-branch-item]:not(:disabled)') ?? [])]
    if (!items.length) return
    const i = items.indexOf(document.activeElement as HTMLElement)
    items[(i + delta + items.length) % items.length]?.focus()
  }

  const rowCls =
    'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ui transition-colors hover:bg-elev-2 focus-visible:bg-elev-2 focus-visible:outline-none disabled:opacity-50'

  const renderBranch = (b: Branch) => {
    const wt = !b.remote ? (worktrees ?? []).find((w) => !w.current && w.branch === b.name) : undefined
    return (
      <button
        key={b.name}
        type="button"
        data-branch-item
        role="menuitemradio"
        aria-checked={b.current}
        disabled={busy}
        className={rowCls}
        onClick={() => switchBranch(b)}
        title={
          wt
            ? `Checked out in worktree ${wt.path} — click to switch to it`
            : b.upstream
              ? `Tracks ${b.upstream}`
              : b.remote
                ? `Creates a local ${b.name.slice(b.name.indexOf('/') + 1)} that tracks it`
                : undefined
        }
      >
        <GitBranch size={13} className={clsx('shrink-0', b.current ? 'text-crimson-hi' : 'text-dim')} />
        <span className="min-w-0 flex-1 truncate font-mono text-caption text-fg">{b.name}</span>
        {wt && <span className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[10px] text-dim">worktree</span>}
        <span className="shrink-0 text-micro text-dim">
          {working === b.name || (wt && working === wt.path) ? 'Switching…' : b.when.replace(' ago', '')}
        </span>
        <Check size={13} className={clsx('shrink-0 text-crimson-hi', !b.current && 'invisible')} />
      </button>
    )
  }

  const wtCount = worktrees?.length ?? 0

  return (
    <div ref={listRef} className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-line p-2">
        <Segmented<'branches' | 'worktrees'>
          size="sm"
          label="Branch or worktree view"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'branches', label: 'Branches', icon: GitBranch },
            { value: 'worktrees', label: wtCount > 1 ? `Worktrees (${wtCount})` : 'Worktrees', icon: GitFork }
          ]}
        />
      </div>

      {tab === 'branches' ? (
        <>
          <div className="border-b border-line p-2">
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  moveFocus(1)
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  moveFocus(-1)
                } else if (e.key === 'Enter' && q && !busy) {
                  e.preventDefault()
                  if (exact) switchBranch(exact)
                  else if (canCreate) createBranch()
                }
              }}
              placeholder="Find or create a branch..."
              aria-label="Find or create a branch"
              spellCheck={false}
              autoComplete="off"
              className="h-8 w-full rounded-lg border border-line bg-bg px-2.5 font-mono text-caption text-fg outline-none placeholder:font-sans placeholder:text-dim focus:border-crimson-line"
            />
          </div>
          <div role="menu" aria-label="Branches" className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {canCreate && (
              <button type="button" data-branch-item disabled={busy} className={rowCls} onClick={createBranch}>
                <Plus size={13} className="shrink-0 text-dim" />
                <span className="min-w-0 flex-1 truncate">
                  {working === 'create' ? 'Creating' : 'Create branch'} <span className="font-mono text-caption">{q}</span>
                </span>
                <span className="shrink-0 text-micro text-dim">from {currentBranch ?? 'here'}</span>
              </button>
            )}
            {!branches && <div className="px-2 py-2 text-caption text-dim">Reading branches…</div>}
            {local.length > 0 && <div className="px-2 pb-0.5 pt-1 text-micro font-medium text-dim">Branches</div>}
            {local.map(renderBranch)}
            {remote.length > 0 && <div className="px-2 pb-0.5 pt-2 text-micro font-medium text-dim">On the remote</div>}
            {remote.map(renderBranch)}
            {branches && !shown.length && !canCreate && (
              <div className="px-2 py-2 text-caption text-dim">
                {q ? `No branch matches “${q}”. Branch names can’t have spaces.` : 'No branches yet: make the first commit.'}
              </div>
            )}
          </div>
          <p className="border-t border-line px-2.5 py-1.5 text-micro text-dim">
            {session.container ? 'Leave the container to switch branch.' : running ? 'Wait for the agent to finish before switching.' : 'Uncommitted changes come along when they don’t clash.'}
          </p>
        </>
      ) : (
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2.5">
          {session.worktree ? (
            <WorktreeOptions session={session} onFinished={onClose} />
          ) : session.container ? (
            <p className="rounded-[10px] border border-line bg-bg px-2.5 py-2 text-caption text-dim">
              Container chats already work in an isolated copy.
            </p>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void startWorktree()}
              className="flex h-8 w-full items-center gap-2 rounded-lg border border-dashed border-line-strong px-2.5 text-left text-ui text-muted transition-colors hover:border-line-strong hover:bg-elev-2 hover:text-fg disabled:opacity-50"
            >
              <Plus size={14} className="shrink-0 text-ok" />
              <span className="min-w-0 flex-1 truncate">{working === 'start-wt' ? 'Creating a worktree…' : 'New worktree'}</span>
            </button>
          )}

          {!session.worktree && !session.container && <p className="px-1.5 text-caption text-dim">Works on its own branch in a separate copy. Merge it when you are ready.</p>}

          <div>
            <div className="px-1.5 pb-1 text-micro font-medium text-dim">Repository worktrees</div>
            {!worktrees ? (
              <div className="px-2 py-1.5 text-caption text-dim">Reading worktrees…</div>
            ) : worktrees.length === 0 ? (
              <div className="px-2 py-1.5 text-caption text-dim">No worktrees found.</div>
            ) : (
              <div className="space-y-0.5">
                {worktrees.map((w) => {
                  const folderName = w.path.split(/[\\/]/).pop() || w.path
                  return (
                    <button
                      key={w.path}
                      type="button"
                      disabled={busy}
                      onClick={() => void switchWorktree(w)}
                      title={w.path}
                      className={clsx(
                        'flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-elev-2 focus-visible:bg-elev-2 focus-visible:outline-none disabled:opacity-50',
                        w.current && 'bg-tint/[0.04]'
                      )}
                    >
                      <FolderSimple size={14} weight={w.current ? 'fill' : 'regular'} className={clsx('mt-0.5 shrink-0', w.current ? 'text-ok' : 'text-dim')} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-caption text-fg">{w.branch ?? 'detached HEAD'}</span>
                          <span className="truncate text-micro text-dim">· {folderName}</span>
                          {w.main && <span className="shrink-0 rounded border border-line px-1 text-[10px] text-dim">Main</span>}
                        </div>
                        <div className="truncate font-mono text-micro text-dim">{w.path}</div>
                      </div>
                      {working === w.path ? (
                        <span className="mt-0.5 shrink-0 text-micro text-dim">Switching…</span>
                      ) : (
                        <Check size={13} className={clsx('mt-0.5 shrink-0 text-crimson-hi', !w.current && 'invisible')} />
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
