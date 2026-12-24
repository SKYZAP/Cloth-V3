import clsx from 'clsx'
import { Cube, FolderDashed, FolderSimple, GitBranch, Sparkle } from '@phosphor-icons/react'
import type { ChatSession } from '@shared/types'
import { effortFor, effortLabel } from '@shared/effort'
import { folderName } from '@/lib/folders'
import { useApp } from '@/lib/store'
import { FolderMenu, type GitInfo } from './FolderMenu'
import { ComposerPopover, ModelEffortMenu } from './StatusLine'

const CHIP = 'flex h-7 max-w-full items-center gap-1.5 rounded-md px-1.5 text-caption text-muted outline-none transition-colors hover:bg-tint/[0.06] hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-9'

export function placeText(session: Pick<ChatSession, 'workspace' | 'worktree' | 'container'>, branch: string | null): string {
  const folder = folderName(session.worktree?.origin ?? session.workspace)
  if (!folder) return session.container ? 'No folder, in container' : 'Choose a folder'
  const at = session.worktree?.branch ?? branch
  return `${[folder, at].filter(Boolean).join(', ')}${session.container ? ' in container' : session.worktree ? ' worktree' : ''}`
}

export function QuietLine({ session, git, running, folderOpen, onFolderOpen, onUpdate, onSession }: { session: ChatSession; git: GitInfo; running: boolean; folderOpen: boolean; onFolderOpen(on: boolean): void; onUpdate(p: Partial<ChatSession>): Promise<void>; onSession(s: ChatSession): void }) {
  const providers = useApp((s) => s.providers)
  const model = providers.find((p) => p.id === session.model?.providerId)?.models.find((m) => m.id === session.model?.modelId)
  const place = placeText(session, git.branch)
  const PlaceIcon = session.container ? Cube : session.worktree ? GitBranch : session.workspace ? FolderSimple : FolderDashed
  const name = session.model ? (model?.name ?? session.model.modelId) : null
  const effort = model?.reasoning ? effortLabel(effortFor(session.thinking, model.efforts)) : null
  return (
    <div className="flex items-center justify-between gap-3 px-1.5 pt-1.5">
      <ComposerPopover
        width={360}
        sheetTitle="Folder"
        className="min-w-0"
        open={folderOpen}
        onOpen={onFolderOpen}
        trigger={(open, toggle) => (
          <button type="button" onClick={toggle} aria-haspopup="dialog" aria-expanded={open} aria-label={`Folder: ${place}`} title={session.worktree?.origin ?? session.workspace ?? undefined} className={clsx(CHIP, open && 'bg-tint/[0.08] text-fg')}>
            <PlaceIcon size={14} className="shrink-0" />
            <span className="truncate">{place}</span>
          </button>
        )}
      >
        {(close) => <FolderMenu session={session} git={git} running={running} onUpdate={onUpdate} onSession={onSession} onClose={close} />}
      </ComposerPopover>
      <ComposerPopover
        width={400}
        sheetTitle="Model"
        align="right"
        className="min-w-0 max-w-[60%]"
        trigger={(open, toggle) => (
          <button type="button" onClick={toggle} aria-haspopup="dialog" aria-expanded={open} aria-label={name ? `Model: ${name}${effort ? `, reasoning: ${effort}` : ''}` : 'Pick a model'} className={clsx(CHIP, open && 'bg-tint/[0.08] text-fg', !name && 'text-warn')}>
            <Sparkle size={14} className="shrink-0" />
            <span className="truncate">{name ?? 'Pick a model'}</span>
            {effort && <span className="-ml-1.5 shrink-0">, {effort}</span>}
          </button>
        )}
      >
        {(close) => <ModelEffortMenu session={session} update={onUpdate} reasoning={!!model?.reasoning} efforts={model?.efforts} onPicked={close} />}
      </ComposerPopover>
    </div>
  )
}
