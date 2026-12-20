import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { CaretDown, FolderSimple, GitBranch } from '@phosphor-icons/react'
import type { ChatSession, Project, WorkflowStage } from '@shared/types'
import type { WorkBar } from '@/lib/workbar'
import type { StageRecord } from '@/lib/stages'
import { WorkBarBody, WorkBarTrigger } from '@/components/WorkBar'
import { ComposerPopover, FolderMenu } from './StatusLine'
import { BranchWorktreeMenu } from './BranchWorktreeMenu'

export function ComposerHeader({
  session,
  project,
  running,
  workBar,
  flowBar,
  stages,
  workOpen,
  onToggleWork,
  onAutoContinue,
  gitInfo,
  onUpdate,
  onSessionChange,
  onReview
}: {
  session: ChatSession
  project: Project | null
  running: boolean
  workBar: WorkBar | null
  flowBar: boolean
  stages: Partial<Record<WorkflowStage, StageRecord>> | undefined
  workOpen: boolean
  onToggleWork(): void
  onAutoContinue(on: boolean): void
  gitInfo: { changes: number; branch: string | null; repo: boolean; refresh: () => void }
  onUpdate(patch: Partial<ChatSession>): Promise<void>
  onSessionChange(s: ChatSession): void
  onReview(): void
}) {
  const folderName = (session.worktree?.origin ?? session.workspace)?.split(/[\\/]/).pop()
  return (
    <>
      <AnimatePresence initial={false}>
        {workOpen && (!!workBar || flowBar) && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 32 }}
            className="overflow-hidden rounded-t-[14px] border-b border-line bg-bg/50"
          >
            <WorkBarBody bar={workBar} flow={session.workflow} stages={stages} onAutoContinue={onAutoContinue} />
          </motion.div>
        )}
      </AnimatePresence>
      <div
        className={clsx(
          'flex flex-wrap items-center justify-between gap-2 border-b border-line bg-white/[0.015] px-3.5 py-1.5 text-caption',
          !(workOpen && (!!workBar || flowBar)) && 'rounded-t-[14px]'
        )}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ComposerPopover
            width={360}
            sheetTitle="Folder"
            trigger={(open, toggle) => (
              <button
                type="button"
                onClick={toggle}
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-label={`Folder: ${folderName ?? 'none chosen'}`}
                className={clsx(
                  'inline-flex h-6 min-w-0 items-center gap-1.5 rounded px-1.5 transition-colors',
                  open ? 'bg-white/[0.08] text-fg' : 'text-dim hover:bg-white/[0.05] hover:text-fg'
                )}
              >
                <FolderSimple size={13} className="shrink-0" />
                <span className="max-w-[160px] truncate">{project?.name ?? folderName ?? 'Workspace'}</span>
                <span className="opacity-40">·</span>
                <span className="text-fg">
                  {session.container ? 'Linux Docker' : session.worktree ? 'Worktree' : session.workspace ? 'Local' : 'No folder'}
                </span>
                <CaretDown size={10} className="shrink-0 opacity-70" />
              </button>
            )}
          >
            {() => <FolderMenu session={session} update={onUpdate} />}
          </ComposerPopover>
          {(gitInfo.repo || gitInfo.branch || session.worktree) && (
            <>
              <span className="text-dim/35" aria-hidden="true">|</span>
              <ComposerPopover
                width={360}
                sheetTitle="Branch & Worktree"
                trigger={(open, toggle) => (
                  <button
                    type="button"
                    onClick={toggle}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    aria-label={`Branch: ${gitInfo.branch ?? session.worktree?.branch ?? 'detached HEAD'}`}
                    title="Switch branch or worktree"
                    className={clsx(
                      'inline-flex h-6 min-w-0 items-center gap-1 rounded px-1.5 font-mono text-micro transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                      open ? 'bg-white/[0.08] text-fg' : 'text-dim hover:bg-white/[0.05] hover:text-fg'
                    )}
                  >
                    <GitBranch size={12} className={clsx('shrink-0', session.worktree ? 'text-ok' : undefined)} />
                    <span className="max-w-[200px] truncate">{gitInfo.branch ?? session.worktree?.branch ?? 'detached HEAD'}</span>
                    <CaretDown size={10} className={clsx('shrink-0 opacity-60 transition-transform', open && 'rotate-180')} />
                  </button>
                )}
              >
                {(close) => (
                  <BranchWorktreeMenu
                    session={session}
                    currentBranch={gitInfo.branch ?? session.worktree?.branch ?? null}
                    running={running}
                    onSessionChange={(s) => {
                      onSessionChange(s)
                      gitInfo.refresh()
                    }}
                    onGitChanged={() => gitInfo.refresh()}
                    onClose={close}
                  />
                )}
              </ComposerPopover>
            </>
          )}
          {gitInfo.changes > 0 && (
            <>
              <span className="text-dim/35" aria-hidden="true">|</span>
              <div className="flex items-center gap-2 font-mono text-micro tabular-nums">
                <span className="text-dim">
                  {gitInfo.changes} {gitInfo.changes === 1 ? 'file' : 'files'} changed
                </span>
                <button
                  type="button"
                  onClick={onReview}
                  className="font-sans text-caption font-medium text-fg underline decoration-white/25 underline-offset-4 transition-colors hover:decoration-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
                >
                  Review
                </button>
              </div>
            </>
          )}
        </div>
        {(!!workBar || flowBar) && (
          <WorkBarTrigger bar={workBar} flow={session.workflow} open={workOpen} onToggle={onToggleWork} />
        )}
      </div>
    </>
  )
}
