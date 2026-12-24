import { useRef, useState } from 'react'
import { Archive, ArrowCounterClockwise, ArrowsIn, ArrowsOut, DotsThree, FolderOpen, FolderSimple, ListBullets, PencilSimple, SidebarSimple, SlidersHorizontal, Sparkle, Trash, X } from '@phosphor-icons/react'
import type { ChatSession, Project } from '@shared/types'
import { api } from '@/lib/api'
import { attempt } from '@/lib/store'
import { isMobile } from '@/lib/platform'
import { ContextMenu, type MenuEntry } from '@/components/ContextMenu'
import { Tooltip } from '@/components/Tooltip'
import { openSetupSection } from './setupNav'

export interface HeaderMenuActions {
  rename(): void
  retitle(): void
  move(project: Project | null): void
  archive(on: boolean): void
  remove(): void
  overview(): void
  fullscreen(): void
  panel(): void
}

function entriesFor(session: ChatSession, projects: Project[], fullscreen: boolean, overview: boolean, act: HeaderMenuActions): MenuEntry[] {
  const mod = !isMobile && window.cloth.platform === 'darwin' ? '⌘' : 'Ctrl+'
  const known = projects.some((p) => p.id === session.projectId)
  return [
    { kind: 'item', label: 'Rename', icon: <PencilSimple size={15} />, run: act.rename },
    ...(session.titleSource ? [{ kind: 'item', label: 'Write a new title with AI', icon: <Sparkle size={15} />, run: act.retitle } satisfies MenuEntry] : []),
    {
      kind: 'sub',
      label: 'Move to project',
      icon: <FolderSimple size={15} />,
      entries: [...projects, null].map((p): MenuEntry => ({
        kind: 'item',
        label: p?.name ?? 'No project',
        icon: p ? <FolderSimple size={15} weight="fill" style={{ color: p.color }} /> : <X size={13} />,
        checked: p ? p.id === session.projectId : !known,
        run: () => act.move(p)
      }))
    },
    { kind: 'item', label: 'Chat setup', icon: <SlidersHorizontal size={15} />, run: () => openSetupSection('knowledge') },
    ...(isMobile
      ? [{ kind: 'item', label: 'Files, changes and more', icon: <SidebarSimple size={15} className="-scale-x-100" />, run: act.panel } satisfies MenuEntry]
      : [
          { kind: 'sep' } satisfies MenuEntry,
          { kind: 'item', label: overview ? 'Hide overview' : 'Show overview', icon: <ListBullets size={15} />, run: act.overview } satisfies MenuEntry,
          { kind: 'item', label: fullscreen ? 'Exit fullscreen' : 'Fullscreen', icon: fullscreen ? <ArrowsIn size={15} /> : <ArrowsOut size={15} />, run: act.fullscreen } satisfies MenuEntry,
          ...(session.workspace ? [{ kind: 'item', label: 'Open folder', icon: <FolderOpen size={15} />, run: () => void attempt(() => api.app.openPath(session.workspace!)) } satisfies MenuEntry] : [])
        ]),
    { kind: 'sep' },
    session.archivedAt
      ? { kind: 'item', label: 'Unarchive', icon: <ArrowCounterClockwise size={15} />, hint: isMobile ? undefined : `${mod}E`, run: () => act.archive(false) }
      : { kind: 'item', label: 'Archive', icon: <Archive size={15} />, hint: isMobile ? undefined : `${mod}E`, run: () => act.archive(true) },
    { kind: 'item', label: 'Delete…', icon: <Trash size={15} />, danger: true, run: act.remove }
  ]
}

export function HeaderMenu({ session, projects, fullscreen, overview, actions }: { session: ChatSession; projects: Project[]; fullscreen: boolean; overview: boolean; actions: HeaderMenuActions }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const closedAt = useRef(0)
  return (
    <>
      <Tooltip content="More">
        <button
          ref={button}
          type="button"
          onClick={() => {
            if (Date.now() - closedAt.current < 250) return
            const b = button.current?.getBoundingClientRect()
            if (b) setAt({ x: b.right - 240, y: b.bottom + 4 })
          }}
          aria-haspopup="menu"
          aria-expanded={!!at}
          aria-label="Chat actions"
          className="flex h-8 w-8 mobile:h-10 mobile:w-10 items-center justify-center rounded-md text-muted transition-colors hover:bg-tint/[0.06] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line aria-expanded:bg-tint/[0.08]"
        >
          <DotsThree size={18} weight="bold" />
        </button>
      </Tooltip>
      {at && (
        <ContextMenu
          at={at}
          label="Chat actions"
          entries={entriesFor(session, projects, fullscreen, overview, actions)}
          onClose={() => {
            closedAt.current = Date.now()
            setAt(null)
            button.current?.focus()
          }}
        />
      )}
    </>
  )
}
