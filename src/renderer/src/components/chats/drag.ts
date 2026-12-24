import { useRef, useState, type PointerEvent } from 'react'
import type { ChatSession } from '@shared/types'
import { ordered, projectOf } from '@shared/chat-order'
import { LOOSE_GROUP, useThreads } from '@/lib/threads'
import { isMobile } from '@/lib/platform'

export interface DropTarget {
  group: string
  before?: string
  after?: string
}

export interface ChatDrag {
  chat: ChatSession
  x: number
  y: number
  target: DropTarget | null
}

export const groupOf = (chat: ChatSession): string => projectOf(chat, new Set(useThreads.getState().projects.map((p) => p.id))) ?? LOOSE_GROUP

export async function dropChat(chat: ChatSession, target: DropTarget): Promise<void> {
  const { moveTo, saveOrder } = useThreads.getState()
  const moved = target.group === groupOf(chat) ? chat : await moveTo(chat, target.group === LOOSE_GROUP ? null : target.group)
  const at = target.before ?? target.after
  if (!moved || !at) return
  const list = ordered(useThreads.getState().sessions.filter((c) => !c.archivedAt && !c.pinnedAt && c.origin?.kind !== 'job' && c.id !== chat.id && groupOf(c) === target.group))
  const i = list.findIndex((c) => c.id === at)
  if (i < 0) return
  list.splice(target.after ? i + 1 : i, 0, moved)
  await saveOrder(list.map((c) => c.id))
}

function targetAt(x: number, y: number, chat: ChatSession): DropTarget | null {
  const el = document.elementFromPoint(x, y)
  const head = el?.closest<HTMLElement>('[data-drop-group]')?.dataset.dropGroup
  if (head) return head === groupOf(chat) ? null : { group: head }
  const row = el?.closest<HTMLElement>('[data-chat-row]')
  if (!row?.dataset.group || !row.dataset.chatRow || row.dataset.chatRow === chat.id) return null
  const b = row.getBoundingClientRect()
  return y < b.top + b.height / 2 ? { group: row.dataset.group, before: row.dataset.chatRow } : { group: row.dataset.group, after: row.dataset.chatRow }
}

export function useChatDrag(): { drag: ChatDrag | null; overSwitcher: boolean; justDragged(): boolean; start(e: PointerEvent, chat: ChatSession): void } {
  const [drag, setDrag] = useState<ChatDrag | null>(null)
  const [overSwitcher, setOverSwitcher] = useState(false)
  const dragged = useRef(false)

  const start = (e: PointerEvent, chat: ChatSession) => {
    if (e.button !== 0 || isMobile || (e.target as HTMLElement).closest('button, input')) return
    const from = { x: e.clientX, y: e.clientY }
    let last = from
    let on = false
    let frame = 0
    const flush = () => {
      frame = 0
      if (document.elementFromPoint(last.x, last.y)?.closest('[data-project-switcher]')) setOverSwitcher(true)
      setDrag({ chat, ...last, target: targetAt(last.x, last.y, chat) })
    }
    const move = (ev: globalThis.PointerEvent) => {
      if (!on && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 4) return
      on = true
      last = { x: ev.clientX, y: ev.clientY }
      if (!frame) frame = requestAnimationFrame(flush)
    }
    const end = (drop: boolean) => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key, true)
      setDrag(null)
      setOverSwitcher(false)
      if (!on) return
      dragged.current = true
      setTimeout(() => (dragged.current = false), 0)
      const target = drop ? targetAt(last.x, last.y, chat) : null
      if (target) void dropChat(chat, target)
    }
    const up = () => end(true)
    const cancel = () => end(false)
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      end(false)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key, true)
  }

  return { drag, overSwitcher, justDragged: () => dragged.current, start }
}
