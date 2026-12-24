import { memo, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { create } from 'zustand'
import { Archive, ArrowElbowDownRight, PushPin, PushPinSlash } from '@phosphor-icons/react'
import type { ChatSession } from '@shared/types'
import { isMobile } from '@/lib/platform'

export type RowMark = 'waiting' | 'running' | null

export interface RowActions {
  open(id: string): void
  prefetch(id: string): void
  menu(chat: ChatSession, at: { x: number; y: number }): void
  drag(e: PointerEvent, chat: ChatSession): void
  startRename(id: string | null): void
  rename(chat: ChatSession, title: string): void
  archive(id: string): void
  pin(id: string, on: boolean): void
}

const useTip = create<{ tip: { text: string; x: number; y: number } | null }>(() => ({ tip: null }))

export const hideTip = () => useTip.getState().tip && useTip.setState({ tip: null })

function showTipIfCut(row: HTMLElement, text: string): void {
  const name = row.querySelector<HTMLElement>('[data-chat-name]')
  if (isMobile || !name || name.scrollWidth <= name.clientWidth) return void hideTip()
  const r = row.getBoundingClientRect()
  useTip.setState({ tip: { text, x: r.right + 10, y: r.top + r.height / 2 } })
}

export function RowTip() {
  const tip = useTip((s) => s.tip)
  if (!tip) return null
  return (
    <div role="tooltip" style={{ left: tip.x, top: tip.y }} className="pointer-events-none fixed z-[80] max-w-80 -translate-y-1/2 rounded-card border border-line-strong bg-elev-2 px-2.5 py-1.5 text-caption text-fg shadow-xl shadow-black/40">
      {tip.text}
    </div>
  )
}

export function RowAction({ label, onClick, children }: { label: string; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      title={label}
      aria-label={label}
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-dim transition-colors hover:bg-tint/[0.08] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-9 mobile:w-9"
    >
      {children}
    </button>
  )
}

export function Mark({ mark }: { mark: RowMark }) {
  if (!mark) return null
  return (
    <span
      role="img"
      aria-label={mark === 'waiting' ? 'Needs you' : 'Running'}
      title={mark === 'waiting' ? 'Needs you' : 'Running'}
      className={clsx('h-[7px] w-[7px] shrink-0 rounded-full', mark === 'waiting' ? 'bg-warn' : 'animate-pulse bg-info motion-reduce:animate-none')}
    />
  )
}

export const ChatRow = memo(function ChatRow({
  chat,
  group,
  lined,
  job,
  mark,
  changes,
  current,
  tabStop,
  renaming,
  dragged,
  drop,
  actions
}: {
  chat: ChatSession
  group: string
  lined: boolean
  job: boolean
  mark: RowMark
  changes: number
  current: boolean
  tabStop: boolean
  renaming: boolean
  dragged: boolean
  drop: 'before' | 'after' | null
  actions: RowActions
}) {
  const fixed = job || !!chat.pinnedAt
  if (renaming) {
    return (
      <div className={clsx('flex h-7 items-center pr-1 mobile:h-12', lined ? 'pl-9' : 'pl-1')}>
        <input
          autoFocus
          aria-label="Chat title"
          defaultValue={chat.title}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            actions.startRename(null)
            actions.rename(chat, e.currentTarget.value)
          }}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              e.preventDefault()
              e.currentTarget.value = chat.title
              actions.startRename(null)
            }
          }}
          className="h-7 min-w-0 flex-1 rounded-md border border-crimson-line bg-bg px-1.5 text-ui text-fg outline-none"
        />
      </div>
    )
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      actions.open(chat.id)
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault()
      const b = e.currentTarget.getBoundingClientRect()
      actions.menu(chat, { x: b.left + 24, y: b.bottom + 2 })
    } else if (e.key === 'F2') {
      e.preventDefault()
      actions.startRename(chat.id)
    }
  }
  return (
    <div
      role="button"
      tabIndex={tabStop ? 0 : -1}
      aria-current={current ? 'page' : undefined}
      aria-haspopup="menu"
      data-nav-row=""
      data-chat-row={fixed ? undefined : chat.id}
      data-group={fixed ? undefined : group}
      onClick={() => actions.open(chat.id)}
      onPointerEnter={(e) => {
        actions.prefetch(chat.id)
        showTipIfCut(e.currentTarget, chat.title)
      }}
      onPointerLeave={hideTip}
      onFocus={(e) => {
        actions.prefetch(chat.id)
        if (e.target === e.currentTarget && e.currentTarget.matches(':focus-visible')) showTipIfCut(e.currentTarget, chat.title)
      }}
      onBlur={hideTip}
      onPointerDown={(e) => {
        hideTip()
        if (!fixed) actions.drag(e, chat)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        actions.menu(chat, { x: e.clientX, y: e.clientY })
      }}
      onKeyDown={onKeyDown}
      className={clsx(
        'group relative flex h-7 cursor-default select-none items-center gap-1.5 rounded-md pr-2 text-ui outline-none transition-colors duration-150 [contain-intrinsic-size:auto_28px] [content-visibility:auto] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:h-12 mobile:text-body mobile:[contain-intrinsic-size:auto_48px]',
        lined ? (job ? 'pl-[45px]' : 'pl-[41px]') : job ? 'pl-3' : 'pl-2',
        dragged && 'opacity-35',
        current ? 'bg-tint/[0.09] font-medium text-fg' : mark === 'waiting' ? 'text-fg hover:bg-tint/[0.05]' : 'text-muted hover:bg-tint/[0.05] hover:text-fg'
      )}
    >
      {drop && <span aria-hidden="true" className={clsx('pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-crimson-hi', drop === 'before' ? 'top-0' : 'bottom-0')} />}
      {job && <ArrowElbowDownRight size={12} aria-label="Background job" className="shrink-0 text-dim" />}
      <span data-chat-name="" className="min-w-0 flex-1 truncate">
        {chat.title}
      </span>
      <span className={clsx('flex shrink-0 items-center', !isMobile && 'group-hover:hidden group-focus-within:hidden')}>
        {mark ? (
          <Mark mark={mark} />
        ) : (
          changes > 0 && (
            <span title={`${changes} changed file${changes === 1 ? '' : 's'}`} aria-label={`${changes} changed file${changes === 1 ? '' : 's'}`} className="text-caption tabular-nums text-ok">
              ±{changes}
            </span>
          )
        )}
      </span>
      <span className={clsx('-mr-1 items-center', isMobile ? 'flex' : 'hidden group-focus-within:flex group-hover:flex')}>
        {!job && !isMobile && (
          <RowAction label={chat.pinnedAt ? 'Unpin' : 'Pin'} onClick={() => actions.pin(chat.id, !chat.pinnedAt)}>
            {chat.pinnedAt ? <PushPinSlash size={13} /> : <PushPin size={13} />}
          </RowAction>
        )}
        <RowAction label="Archive chat" onClick={() => actions.archive(chat.id)}>
          <Archive size={isMobile ? 15 : 13} />
        </RowAction>
      </span>
    </div>
  )
})
