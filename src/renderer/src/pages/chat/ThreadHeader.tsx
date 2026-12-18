import type { RefObject } from 'react'
import clsx from 'clsx'
import { motion } from 'motion/react'
import { Archive, ArrowSquareOut, CornersIn, CornersOut, ListBullets, SidebarSimple, Sparkle } from '@phosphor-icons/react'
import type { ChatSession, Project } from '@shared/types'
import { api } from '@/lib/api'
import { attempt } from '@/lib/store'
import { isMobile } from '@/lib/platform'
import { SplitBack } from '@/components/SplitView'
import { Tooltip } from '@/components/Tooltip'
import { Breadcrumb } from './Switcher'
import { ContainerPill } from './ContainerChanges'
import { ChatMenu } from './Menus'
import { openSetupSection } from './setupNav'
import { SPRING_PRESS } from './state'

export function ThreadHeader({
  session,
  project,
  projects,
  chats,
  running,
  isMac,
  zenMode,
  panelOpen,
  overviewOpen,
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
  overviewOpen: boolean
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
  const folderName = (session.worktree?.origin ?? session.workspace)?.split(/[\\/]/).pop()
  return (
    <header className={clsx('@container z-10 flex h-12 shrink-0 items-center justify-between gap-2 px-4 mobile:border-b mobile:border-line mobile:bg-bg/95 mobile:px-3', isMac && 'drag', isMac && zenMode && !isMobile && 'pl-[76px]')}>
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
          <Breadcrumb session={session} project={project} projects={projects} chats={chats} showProject={!isMobile} onOpen={onOpen} onNewChat={onNewChat} />
        )}
        {session.titleSource && (
          <Tooltip content={titling ? 'Writing a title…' : 'Write a new title with AI'}>
            <button
              type="button"
              onClick={onRetitle}
              disabled={titling}
              aria-label="Write a new title with AI"
              className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev hover:text-fg disabled:opacity-60 @[540px]:flex mobile:hidden"
            >
              <Sparkle size={14} className={titling ? 'animate-pulse text-fg' : undefined} />
            </button>
          </Tooltip>
        )}
        {session.archivedAt && (
          <Tooltip content="Unarchive thread">
            <button
              type="button"
              onClick={() => onArchive(false)}
              aria-label="Unarchive thread"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              <Archive size={15} />
            </button>
          </Tooltip>
        )}
        {session.container && <ContainerPill session={session} running={running} />}
      </div>

      <div className="no-drag flex shrink-0 items-center gap-1.5">
        {!isMobile ? (
          <div className="inline-flex items-center gap-0.5 rounded-full border border-line bg-panel/85 p-[3px] backdrop-blur-md shadow-[0_6px_18px_-6px_rgb(0_0_0/0.5)]">
            {session.workspace && (
              <Tooltip content={`Open ${folderName ?? 'folder'} externally`}>
                <button
                  type="button"
                  onClick={() => void attempt(() => api.app.openPath(session.workspace!))}
                  aria-label={`Open ${folderName ?? 'folder'} externally`}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-dim transition-colors hover:bg-white/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
                >
                  <ArrowSquareOut size={15} />
                </button>
              </Tooltip>
            )}
            <Tooltip content={panelOpen ? 'Toggle Overview tab' : 'Thread Overview'}>
              <button
                type="button"
                onClick={onToggleOverview}
                aria-label="Toggle thread overview"
                aria-pressed={overviewControlActive}
                className={clsx(
                  'flex h-7 w-7 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                  overviewControlActive ? 'bg-elev-2 text-fg' : 'text-dim hover:bg-white/[0.07] hover:text-fg'
                )}
              >
                <ListBullets size={15} weight={overviewControlActive ? 'bold' : 'regular'} />
              </button>
            </Tooltip>
            <Tooltip content={panelOpen ? 'Hide inspector (⌘⇧D)' : overviewOpen ? 'Pin Overview & open inspector (⌘⇧D)' : gitChanges > 0 ? `Open inspector (${gitChanges} changed) (⌘⇧D)` : 'Open Changes, Preview, Plan & Files (⌘⇧D)'}>
              <button
                type="button"
                onClick={onToggleSidebar}
                aria-label="Toggle side panel"
                aria-pressed={panelOpen}
                className={clsx(
                  'relative flex h-7 w-7 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                  panelOpen ? 'bg-elev-2 text-fg' : 'text-dim hover:bg-white/[0.07] hover:text-fg'
                )}
              >
                <SidebarSimple size={15} weight={panelOpen ? 'fill' : 'regular'} className="-scale-x-100" />
                {gitChanges > 0 && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-ok" aria-hidden="true" />}
              </button>
            </Tooltip>
            <ChatMenu
              archived={!!session.archivedAt}
              projects={projects}
              projectId={session.projectId}
              onRename={() => setRenamingTitle(true)}
              onSetup={() => openSetupSection('knowledge')}
              onMove={(p) => onUpdate({ projectId: p?.id ?? null, sortOrder: null, ...(p?.folder && !session.workspace ? { workspace: p.folder } : {}) })}
              onArchive={onArchive}
              onDelete={onDelete}
            />
          </div>
        ) : (
          <ChatMenu
            archived={!!session.archivedAt}
            projects={projects}
            projectId={session.projectId}
            onRename={() => setRenamingTitle(true)}
            onSetup={() => openSetupSection('knowledge')}
            onMove={(p) => onUpdate({ projectId: p?.id ?? null, sortOrder: null, ...(p?.folder && !session.workspace ? { workspace: p.folder } : {}) })}
            onArchive={onArchive}
            onDelete={onDelete}
          />
        )}
        {!isMobile && (
          <Tooltip content={zenMode ? 'Exit Zen Focus' : 'Zen Focus'}>
            <button
              type="button"
              onClick={onToggleZen}
              aria-label="Toggle Zen Focus"
              aria-pressed={zenMode}
              className={clsx(
                'flex h-8 w-8 items-center justify-center rounded-full border transition-colors backdrop-blur-md shadow-[0_6px_18px_-6px_rgb(0_0_0/0.5)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                zenMode ? 'border-line-strong bg-elev-2 text-fg' : 'border-line bg-panel/85 text-dim hover:border-line-strong hover:text-fg'
              )}
            >
              {zenMode ? <CornersIn size={15} /> : <CornersOut size={15} />}
            </button>
          </Tooltip>
        )}
        {isMobile && (
          <Tooltip content={panelOpen ? 'Hide the side panel' : 'Changes, files, terminal, preview and setup'}>
            <motion.button
              whileTap={{ scale: 0.88 }}
              transition={SPRING_PRESS}
              onClick={onToggleMobilePanel}
              aria-pressed={panelOpen}
              aria-label="Toggle side panel"
              className={clsx('flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-elev-2', panelOpen ? 'bg-elev-2 text-fg' : 'text-dim hover:text-fg')}
            >
              <SidebarSimple size={17} weight={panelOpen ? 'fill' : 'regular'} className="-scale-x-100" />
            </motion.button>
          </Tooltip>
        )}
      </div>
    </header>
  )
}
