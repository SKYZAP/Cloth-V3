import type { RefObject } from 'react'
import clsx from 'clsx'
import { Archive, ArrowsIn, SidebarSimple } from '@phosphor-icons/react'
import type { ChatSession, Project } from '@shared/types'
import { isMobile } from '@/lib/platform'
import { useComputerWord } from '@/lib/computer'
import { SplitBack } from '@/components/SplitView'
import { Tooltip } from '@/components/Tooltip'
import { Breadcrumb } from './Switcher'
import { ContainerPill } from './ContainerChanges'
import { HeaderMenu } from './HeaderMenu'

const HEADER_BUTTON = 'flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-tint/[0.06] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line'

export function ThreadHeader({
  session,
  project,
  projects,
  chats,
  running,
  isMac,
  zenMode,
  panelOpen,
  overviewControlActive,
  gitChanges,
  renamingTitle,
  setRenamingTitle,
  titleInput,
  titling,
  onRetitle,
  onArchive,
  onDelete,
  onOpen,
  onNewChat,
  onUpdate,
  onToggleOverview,
  onToggleSidebar,
  onToggleZen,
  onToggleMobilePanel
}: {
  session: ChatSession
  project: Project | null
  projects: Project[]
  chats: ChatSession[]
  running: boolean
  isMac: boolean
  zenMode: boolean
  panelOpen: boolean
  overviewControlActive: boolean
  gitChanges: number
  renamingTitle: boolean
  setRenamingTitle(v: boolean): void
  titleInput: RefObject<HTMLInputElement | null>
  titling: boolean
  onRetitle(): void
  onArchive(on: boolean): void
  onDelete(): void
  onOpen(id: string): void
  onNewChat(projectId: string | null): void
  onUpdate(patch: Partial<ChatSession>): void
  onToggleOverview(): void
  onToggleSidebar(): void
  onToggleZen(): void
  onToggleMobilePanel(): void
}) {
  const computer = useComputerWord(isMobile)
  const folder = (session.worktree?.origin ?? session.workspace)?.split(/[\\/]/).filter(Boolean).pop()
  const where = isMobile && computer ? (folder ? `${folder} on your ${computer}` : `On your ${computer}`) : null
  const keys = isMac ? '⌘⇧D' : 'Ctrl+Shift+D'
  return (
    <header className={clsx('@container z-10 flex h-12 shrink-0 items-center justify-between gap-2 px-4 mobile:h-14 mobile:border-b mobile:border-line mobile:bg-bg/95 mobile:px-3', !panelOpen && 'pr-[max(16px,var(--window-controls))]', isMac && 'drag', isMac && zenMode && !isMobile && 'pl-[76px]')}>
      <div className="no-drag flex min-w-0 flex-1 items-center gap-2">
        <SplitBack />
        {renamingTitle ? (
          <input
            ref={titleInput}
            autoFocus
            aria-label="Chat title"
            className="min-w-0 flex-1 truncate rounded-md border border-crimson-line bg-bg px-2 py-1 text-body font-semibold tracking-tight outline-none"
            defaultValue={session.title}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => {
              setRenamingTitle(false)
              if (e.target.value.trim() && e.target.value !== session.title) onUpdate({ title: e.target.value.trim() })
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') (e.preventDefault(), (e.currentTarget.value = session.title), e.currentTarget.blur())
            }}
          />
        ) : (
          <div className="min-w-0">
            <Breadcrumb session={session} project={project} projects={projects} chats={chats} showProject={!isMobile} onOpen={onOpen} onNewChat={onNewChat} />
            {where && <p className="-mt-0.5 truncate px-1.5 text-caption text-muted">{where}</p>}
          </div>
        )}
        {session.archivedAt && (
          <Tooltip content="Unarchive chat">
            <button
              type="button"
              onClick={() => onArchive(false)}
              aria-label="Unarchive chat"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              <Archive size={15} />
            </button>
          </Tooltip>
        )}
        {titling && <span role="status" className="shrink-0 text-caption text-dim">Writing a title…</span>}
        {session.container && <ContainerPill session={session} running={running} />}
      </div>

      <div className="no-drag flex shrink-0 items-center gap-1">
        {zenMode && !isMobile && (
          <Tooltip content="Exit fullscreen">
            <button type="button" onClick={onToggleZen} aria-label="Exit fullscreen" className={HEADER_BUTTON}>
              <ArrowsIn size={16} />
            </button>
          </Tooltip>
        )}
        <HeaderMenu
          session={session}
          projects={projects}
          fullscreen={zenMode}
          overview={overviewControlActive}
          actions={{
            rename: () => setRenamingTitle(true),
            retitle: () => !titling && onRetitle(),
            move: (p) => onUpdate({ projectId: p?.id ?? null, sortOrder: null, ...(p?.folder && !session.workspace ? { workspace: p.folder } : {}) }),
            archive: onArchive,
            remove: onDelete,
            overview: onToggleOverview,
            fullscreen: onToggleZen,
            panel: onToggleMobilePanel
          }}
        />
        {!isMobile && (
          <Tooltip content={panelOpen ? `Close sidebar (${keys})` : gitChanges > 0 ? `Open sidebar (${gitChanges} changed) (${keys})` : `Open sidebar (${keys})`}>
            <button type="button" onClick={onToggleSidebar} aria-label={panelOpen ? 'Close sidebar' : 'Open sidebar'} aria-pressed={panelOpen} className={clsx(HEADER_BUTTON, 'relative', panelOpen && 'bg-tint/[0.08] text-fg')}>
              <SidebarSimple size={16} weight={panelOpen ? 'fill' : 'regular'} className="-scale-x-100" />
              {gitChanges > 0 && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-ok" aria-hidden="true" />}
            </button>
          </Tooltip>
        )}
      </div>
    </header>
  )
}
