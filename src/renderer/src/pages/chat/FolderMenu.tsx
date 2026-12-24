import { useState } from 'react'
import clsx from 'clsx'
import { ArrowSquareOut, CaretLeft, CaretRight, Check, Cube, Desktop, FolderDashed, FolderSimple, FolderSimplePlus, GitBranch, X } from '@phosphor-icons/react'
import { DEFAULT_CONTAINER, type ChatSession, type ContainerStatus, type Project } from '@shared/types'
import { warned } from '@shared/failures'
import { plural } from '@shared/text'
import { api } from '@/lib/api'
import { useContainerChanges } from '@/lib/containerInfo'
import { folderName, recentFolders, type RecentFolder } from '@/lib/folders'
import { timeAgo } from '@/lib/format'
import { useSyncEffect } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { attempt, useApp } from '@/lib/store'
import { Button, confirmAction, Spinner, Switch } from '@/components/ui'
import { BranchWorktreeMenu } from './BranchWorktreeMenu'
import { Segmented } from './StatusLine'

export interface GitInfo {
  changes: number
  branch: string | null
  repo: boolean
  refresh(): void
}

type Place = 'local' | 'worktree' | 'container'

const ROW = 'flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-ui text-fg outline-none transition-colors hover:bg-tint/[0.06] focus-visible:bg-tint/[0.06] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line disabled:opacity-50'

const HINT: Record<Place, string> = {
  local: 'Edits your folder directly. You can undo.',
  worktree: 'Works on its own branch in a separate copy. Merge it when you are ready.',
  container: 'Nothing reaches your folder until you review and apply it.'
}

const RUNTIMES = [
  { name: 'Docker Desktop', url: 'https://www.docker.com/products/docker-desktop/' },
  { name: 'Rancher Desktop', url: 'https://rancherdesktop.io/' }
]

export function FolderMenu({ session, git, running, onUpdate, onSession, onClose }: { session: ChatSession; git: GitInfo; running: boolean; onUpdate(p: Partial<ChatSession>): Promise<void>; onSession(s: ChatSession): void; onClose(): void }) {
  const [view, setView] = useState<'main' | 'branches'>('main')
  const [recent, setRecent] = useState<RecentFolder[]>([])
  const [busy, setBusy] = useState<Place | null>(null)
  const [docker, setDocker] = useState<ContainerStatus | null>(null)
  const unapplied = useContainerChanges(session, running)?.changes.length ?? 0
  const home = session.worktree?.origin ?? session.workspace
  const place: Place = session.container ? 'container' : session.worktree ? 'worktree' : 'local'
  const branch = git.branch ?? session.worktree?.branch ?? null

  useSyncEffect(() => {
    void Promise.all([api.chat.list(), api.projects.list()]).then(([chats, projects]: [ChatSession[], Project[]]) => setRecent(recentFolders(chats, projects, home)), warned('listing recent folders'))
  }, [home])

  if (view === 'branches')
    return (
      <>
        <button type="button" onClick={() => setView('main')} className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line px-3 text-caption font-medium text-muted hover:text-fg">
          <CaretLeft size={12} /> Folder
        </button>
        <BranchWorktreeMenu session={session} currentBranch={branch} running={running} onSessionChange={onSession} onGitChanged={git.refresh} onClose={onClose} />
      </>
    )

  const setFolder = async (path: string | null) => {
    if (session.worktree) return void useApp.getState().toast('Leave the worktree first, then change the folder', 'info')
    if (unapplied && !(await confirmAction(`${plural(unapplied, 'file')} in the container ${unapplied === 1 ? 'has' : 'have'} not been applied to your folder yet.`, { title: 'Change folder anyway?', confirmLabel: 'Change folder', danger: true }))) return
    await onUpdate({ workspace: path })
    git.refresh()
  }
  const choose = async () => {
    const [dir] = (await attempt(() => api.app.pickPaths({ directory: true, title: 'Choose a folder for this chat' }))) ?? []
    if (dir) await setFolder(dir)
  }

  const leave = async (): Promise<boolean> => {
    if (session.worktree) {
      const r = await attempt(() => api.worktrees.finish(session.id, 'keep'))
      if (!r) return false
      useApp.getState().toast(r.message, r.ok ? 'ok' : 'error')
      return r.ok
    }
    if (session.container) {
      if (unapplied && !(await confirmAction(`${plural(unapplied, 'file')} in the container ${unapplied === 1 ? 'has' : 'have'} not been applied to your folder yet.`, { title: 'Leave the container?', confirmLabel: 'Leave', danger: true }))) return false
      return !!(await attempt(() => api.chat.update(session.id, { container: null }, { local: true })))
    }
    return true
  }
  const reload = async () => {
    const fresh = (await attempt(() => api.chat.list()))?.find((c) => c.id === session.id)
    if (fresh) onSession(fresh)
    git.refresh()
  }
  const containerReady = async (): Promise<boolean> => {
    const status = await attempt(() => api.containers.status(true))
    if (!status) return false
    setDocker(status.available ? null : status)
    return status.available
  }
  const moveTo = async (next: Place) => {
    if (next === place || busy) return
    setBusy(next)
    try {
      if (next === 'container' && !(await containerReady())) return
      if (next !== 'container') setDocker(null)
      if (!(await leave())) return
      if (next === 'container') await attempt(() => api.chat.update(session.id, { container: DEFAULT_CONTAINER }, { local: true }))
      if (next === 'worktree') await attempt(() => api.worktrees.start(session.id), 'Worktree branch created')
      await reload()
    } finally {
      setBusy(null)
    }
  }
  const noTree = running || !session.workspace || !(git.repo || session.worktree)

  return (
    <div className="flex min-h-0 flex-col overflow-y-auto p-1.5">
      <div className={clsx('flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 py-1.5', home && 'bg-tint/[0.05]')}>
        {home ? <FolderSimple size={16} className="shrink-0 text-muted" /> : <FolderDashed size={16} className="shrink-0 text-dim" />}
        <span className="grid min-w-0 flex-1" title={home ?? undefined}>
          <span className="truncate text-ui font-medium text-fg">{folderName(home) ?? 'No folder'}</span>
          <span className="truncate text-caption text-dim">{!home ? "Cloth can't read or change files" : branch ? `Branch ${branch}${git.changes ? `, ${plural(git.changes, 'file')} changed` : ''}` : home}</span>
        </span>
        {home && !session.worktree && (
          <button type="button" onClick={() => void setFolder(null)} aria-label="Work without a folder" title="Work without a folder" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim hover:bg-tint/[0.06] hover:text-fg">
            <X size={13} />
          </button>
        )}
        {home && <Check size={14} weight="bold" className="shrink-0 text-ok" aria-label="In use" />}
      </div>
      {!session.worktree &&
        recent.map((f) => (
          <button key={f.path} type="button" title={f.path} onClick={() => void setFolder(f.path)} className={ROW}>
            <FolderSimple size={16} className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">{folderName(f.path)}</span>
            {f.usedAt && <span className="shrink-0 text-caption text-dim">Used {timeAgo(f.usedAt)}</span>}
          </button>
        ))}
      {!session.worktree && (
        <button type="button" onClick={() => void choose()} className={ROW}>
          <FolderSimplePlus size={16} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate">{home ? 'Choose another folder' : 'Choose a folder'}</span>
        </button>
      )}
      {(git.repo || session.worktree) && !session.container && (
        <button type="button" onClick={() => setView('branches')} className={ROW}>
          <GitBranch size={16} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate">Branches and worktrees</span>
          <CaretRight size={12} className="shrink-0 text-dim" />
        </button>
      )}
      <div className="mx-1 mt-1.5 grid gap-2 border-t border-line px-1.5 pb-1.5 pt-3">
        <div className="flex items-center gap-2 text-caption font-medium text-fg">
          Run in {busy && <Spinner size={12} />}
        </div>
        <Segmented<Place>
          value={place}
          onChange={(v) => void moveTo(v)}
          label="Run in"
          disabled={[...(noTree && place !== 'worktree' ? ['worktree'] : []), ...(running ? (['local', 'worktree', 'container'] as const).filter((p) => p !== place) : [])]}
          options={[
            { value: 'local', label: isMobile ? 'Computer' : window.cloth.platform === 'darwin' ? 'This Mac' : 'This computer', icon: Desktop },
            { value: 'worktree', label: 'Worktree', icon: GitBranch, title: git.repo || session.worktree ? undefined : 'Needs a folder with a git repository' },
            { value: 'container', label: 'Container', icon: Cube }
          ]}
        />
        <p className="text-caption text-dim">{running ? 'Wait for this reply to finish to change it.' : HINT[place]}</p>
        {docker && <ContainerSetup status={docker} onRetry={() => void moveTo('container')} />}
        {session.container && <ContainerOptions key={session.container.image} session={session} onUpdate={onUpdate} />}
      </div>
    </div>
  )
}

function ContainerSetup({ status, onRetry }: { status: ContainerStatus; onRetry(): void }) {
  return (
    <div role="status" className="grid gap-2 rounded-lg border border-warn/40 bg-warn/10 p-2.5 text-caption">
      <p className="font-medium text-fg">Containers need a free app that runs them</p>
      <p className="text-muted">Install one, start it, then check again.{status.error ? ` ${status.error}` : ''}</p>
      <div className="flex flex-wrap gap-1.5">
        {RUNTIMES.map((r) => (
          <Button key={r.name} size="sm" onClick={() => void attempt(() => api.app.openExternal(r.url))}>
            {r.name} <ArrowSquareOut size={12} />
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={onRetry}>
          Check again
        </Button>
      </div>
    </div>
  )
}

function ContainerOptions({ session, onUpdate }: { session: ChatSession; onUpdate(p: Partial<ChatSession>): Promise<void> }) {
  const settings = session.container ?? DEFAULT_CONTAINER
  const [image, setImage] = useState(settings.image)
  const [editing, setEditing] = useState(false)
  const save = (next: string) => {
    setEditing(false)
    if (next.trim() && next.trim() !== settings.image) void onUpdate({ container: { ...settings, image: next.trim() } })
    else setImage(settings.image)
  }
  return (
    <div className="grid gap-1.5 text-caption">
      <div className="flex min-h-8 items-center gap-2">
        <span className="w-24 shrink-0 text-muted">Image</span>
        {editing ? (
          <input
            autoFocus
            value={image}
            onChange={(e) => setImage(e.target.value)}
            onBlur={() => save(image)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            list="container-images"
            spellCheck={false}
            aria-label="Docker image"
            className="h-8 min-w-0 flex-1 rounded-md border border-line bg-bg px-2 font-mono outline-none focus:border-crimson-line"
          />
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate font-mono text-fg">{settings.image}</span>
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              Change
            </Button>
          </>
        )}
        <datalist id="container-images">
          <option value="node:22" />
          <option value="python:3.12" />
        </datalist>
      </div>
      <div className="flex min-h-8 items-center gap-2">
        <span className="flex-1 text-muted">Internet access</span>
        <Switch checked={settings.network} onChange={(network) => void onUpdate({ container: { ...settings, network } })} ariaLabel="Internet access" />
      </div>
    </div>
  )
}
