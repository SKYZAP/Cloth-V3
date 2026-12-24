import { useRef, useState, type FocusEvent } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { CaretUpDown, Check, DotsThree, GitBranch } from '@phosphor-icons/react'
import type { Project } from '@shared/types'
import { LOOSE_GROUP } from '@shared/chat-order'
import { folderName } from '@/lib/folders'
import { useProjectBranch } from '@/lib/gitInfo'
import { isMobile } from '@/lib/platform'
import { RowEnd, type RowMark } from './ChatRow'

export interface SwitchItem {
  id: string
  name: string
  mark: RowMark
  end: string
}

type At = { x: number; y: number }

const RING = 'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line'

function underName(project: Project | undefined): string {
  if (!project) return 'Not in a project'
  if (project.builtin === 'automation') return 'Chats from automations'
  return folderName(project.folder) ?? 'No folder'
}

export function ProjectSwitcher({
  shown,
  project,
  items,
  dragging,
  target,
  onPick,
  onMenu
}: {
  shown: string
  project: Project | undefined
  items: SwitchItem[]
  dragging: boolean
  target: string | null
  onPick(id: string): void
  onMenu(id: string, name: string, at: At): void
}) {
  const [picking, setPicking] = useState(false)
  const card = useRef<HTMLButtonElement>(null)
  const branch = useProjectBranch(project)
  const open = picking || dragging
  const name = project?.name ?? 'Other chats'
  const leave = (e: FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget)) setPicking(false)
  }
  const pick = (id: string) => {
    setPicking(false)
    onPick(id)
    card.current?.focus()
  }
  return (
    <div
      data-project-switcher=""
      className="relative z-20 pb-1.5 pt-1"
      onBlur={leave}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !picking) return
        e.preventDefault()
        e.stopPropagation()
        setPicking(false)
        card.current?.focus()
      }}
    >
      <div
        className={clsx('group relative flex items-center rounded-card border bg-elev transition-colors', open ? 'border-tint/30' : 'border-line-strong hover:border-tint/30')}
        onContextMenu={(e) => {
          e.preventDefault()
          onMenu(shown, name, { x: e.clientX, y: e.clientY })
        }}
      >
        <button
          ref={card}
          type="button"
          data-nav-row=""
          onClick={() => setPicking(!picking)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Project: ${name}. Switch project`}
          title={project?.folder ?? undefined}
          className={clsx('flex min-w-0 flex-1 items-center gap-2 rounded-card py-2 pl-2.5 pr-2.5 text-left mobile:min-h-14', RING)}
        >
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate text-body font-semibold leading-tight text-fg">{name}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-caption leading-tight text-muted">
              {branch && <GitBranch size={12} className="shrink-0" />}
              <span className="truncate">{branch ?? underName(project)}</span>
            </span>
          </span>
          <CaretUpDown size={15} className="shrink-0 text-dim" />
        </button>
        <button
          type="button"
          aria-label={`Actions for ${name}`}
          title="More"
          aria-haspopup="menu"
          onClick={(e) => {
            const b = e.currentTarget.getBoundingClientRect()
            setPicking(false)
            onMenu(shown, name, { x: b.left, y: b.bottom + 4 })
          }}
          className={clsx(
            'h-6 w-6 shrink-0 items-center justify-center rounded text-dim transition-colors hover:bg-tint/[0.08] hover:text-fg',
            isMobile ? 'mr-1.5 flex h-10 w-10' : 'absolute right-8 flex bg-elev opacity-0 focus-visible:opacity-100 group-hover:opacity-100',
            RING
          )}
        >
          <DotsThree size={16} weight="bold" />
        </button>
      </div>
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            aria-label="Switch project"
            tabIndex={-1}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={{ duration: 0.14 }}
            className="absolute inset-x-0 top-full max-h-[min(420px,55vh)] overflow-y-auto rounded-card border border-line-strong bg-elev p-1 shadow-[0_24px_50px_-16px_var(--color-shadow)] outline-none"
          >
            {items.map((it) => (
              <button
                key={it.id}
                type="button"
                role="menuitemradio"
                aria-checked={it.id === shown}
                data-nav-row=""
                data-drop-group={it.id}
                onClick={() => pick(it.id)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  onMenu(it.id, it.name, { x: e.clientX, y: e.clientY })
                }}
                className={clsx(
                  'flex h-[34px] w-full items-center gap-2 rounded-md px-2 text-left text-ui text-fg transition-colors mobile:h-11 mobile:text-body',
                  RING,
                  it.id === LOOSE_GROUP && items.length > 1 && 'mt-1 border-t border-line',
                  target === it.id ? 'bg-crimson/10 shadow-[inset_0_0_0_1.5px_var(--color-crimson)]' : 'hover:bg-tint/[0.06]'
                )}
              >
                <span className="flex w-3.5 shrink-0">{it.id === shown && <Check size={13} weight="bold" className="text-ok" />}</span>
                <span className="min-w-0 flex-1 truncate">{it.name}</span>
                <RowEnd mark={it.mark} text={it.end} />
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
