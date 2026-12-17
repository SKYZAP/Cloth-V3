import { GitBranch, GitDiff } from '@phosphor-icons/react'

/**
 * Sticky Change Review Strip anchored directly above the composer box (Codex / Claude Code / Cursor Agent pattern).
 * Only renders when the workspace has uncommitted git changes.
 */
export function ReviewStrip({
  changedCount,
  branch,
  onReview
}: {
  changedCount: number
  branch?: string | null
  onReview(): void
}) {
  if (changedCount <= 0) return null
  return (
    <div className="pointer-events-auto mx-auto mb-1.5 flex w-[min(calc(var(--chat-col)-8px),calc(100%-72px))] items-center justify-between gap-2 rounded-xl border border-line bg-panel/95 px-3 py-1.5 text-caption shadow-sm backdrop-blur-sm mobile:w-[calc(100%-28px)]">
      <div className="flex min-w-0 items-center gap-2 font-mono tabular-nums">
        <GitDiff size={14} className="shrink-0 text-ok" />
        <span className="truncate font-medium text-fg">
          {changedCount} file{changedCount === 1 ? '' : 's'} changed
        </span>
        {branch && (
          <span className="hidden items-center gap-1 truncate text-dim sm:inline-flex">
            <GitBranch size={12} className="shrink-0" />
            {branch}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onReview}
          className="rounded-md border border-line-strong bg-elev px-2.5 py-0.5 text-caption font-medium text-fg transition-colors hover:bg-elev-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
        >
          Review changes
        </button>
      </div>
    </div>
  )
}
