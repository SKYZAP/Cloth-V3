import { useState } from 'react'
import clsx from 'clsx'
import { CaretDown, Cube, FolderDashed, FolderSimple, GitBranch, GitFork, Sparkle } from '@phosphor-icons/react'
import type { ChatSession } from '@shared/types'
import { effortFor, effortLabel } from '@shared/effort'
import { folderName } from '@/lib/folders'
import { useApp } from '@/lib/store'
import { BranchWorktreeMenu } from './BranchWorktreeMenu'
import { FolderMenu, type GitInfo } from './FolderMenu'
import { ComposerPopover, ModelEffortMenu } from './StatusLine'

const CHIP = 'flex h-7 max-w-full items-center gap-1.5 rounded-md px-1.5 text-caption text-muted outline-none transition-colors hover:bg-tint/[0.06] hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-9'

const BUTTON = 'flex h-[30px] max-w-full items-center gap-1.5 rounded-lg border border-line-strong bg-panel px-2 text-caption text-muted outline-none transition-colors hover:border-tint/30 hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-9'
const OPEN = 'border-tint/30 bg-tint/[0.08] text-fg'

export function QuietLine({ session, git, running, folderOpen, onFolderOpen, onUpdate, onSession }: { session: ChatSession; git: GitInfo; running: boolean; folderOpen: boolean; onFolderOpen(on: boolean): void; onUpdate(p: Partial<ChatSession>): Promise<void>; onSession(s: ChatSession): void }) {
  const providers = useApp((s) => s.providers)
  const model = providers.find((p) => p.id === session.model?.providerId)?.models.find((m) => m.id === session.model?.modelId)
  const [branchOpen, setBranchOpen] = useState(false)
  const home = session.worktree?.origin ?? session.workspace
  const folder = folderName(home) ?? (session.container ? 'No folder' : 'Choose a folder')
  const branch = session.worktree?.branch ?? git.branch
  const FolderIcon = session.container ? Cube : home ? FolderSimple : FolderDashed
  const BranchIcon = session.worktree ? GitFork : GitBranch
  const name = session.model ? (model?.name ?? session.model.modelId) : null
  const effort = model?.reasoning ? effortLabel(effortFor(session.thinking, model.efforts)) : null
  return (
    <div className="flex items-center justify-between gap-3 pt-2 mobile:gap-1.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <ComposerPopover
          width={360}
          sheetTitle="Folder"
          className="min-w-0"
          open={folderOpen}
          onOpen={onFolderOpen}
          trigger={(open, toggle) => (
            <button type="button" onClick={toggle} aria-haspopup="dialog" aria-expanded={open} aria-label={`Folder: ${folder}${session.container ? ', in a container' : ''}`} title={home ?? undefined} className={clsx(BUTTON, open && OPEN)}>
              <FolderIcon size={14} className="shrink-0" />
              <span className="truncate">{folder}</span>
              <CaretDown size={10} className="shrink-0 text-dim" />
            </button>
          )}
        >
          {() => <FolderMenu session={session} git={git} running={running} onUpdate={onUpdate} onSession={onSession} />}
        </ComposerPopover>
        {home && (git.repo || session.worktree) && (
          <ComposerPopover
            width={360}
            sheetTitle="Branch or worktree"
            className="min-w-0"
            open={branchOpen}
            onOpen={setBranchOpen}
            trigger={(open, toggle) => (
              <button type="button" onClick={toggle} aria-haspopup="dialog" aria-expanded={open} aria-label={`${session.worktree ? 'Worktree' : 'Branch'}: ${branch ?? 'none'}`} title={branch ?? undefined} className={clsx(BUTTON, open && OPEN)}>
                <BranchIcon size={14} className="shrink-0" />
                <span className="truncate">{branch ?? 'No branch'}</span>
                <CaretDown size={10} className="shrink-0 text-dim" />
              </button>
            )}
          >
            {(close) => <BranchWorktreeMenu session={session} currentBranch={branch} running={running} onSessionChange={onSession} onGitChanged={git.refresh} onClose={close} />}
          </ComposerPopover>
        )}
      </div>
      <ComposerPopover
        width={400}
        sheetTitle="Model"
        align="right"
        className="min-w-[96px] max-w-[60%] mobile:max-w-[40%]"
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
