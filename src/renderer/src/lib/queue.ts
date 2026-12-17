import { create } from 'zustand'
import type { ChatAttachment, NudgeInput, PendingNudge } from '@shared/types'
import { api } from './api'
import { useApp } from './store'

export interface QueuedMessage {
  id: string
  text: string
  skills: string[]
  agents: string[]
  attachments: ChatAttachment[]
}

export const useQueue = create<{ bySession: Record<string, QueuedMessage[]>; nudges: Record<string, PendingNudge[]> }>(() => ({ bySession: {}, nudges: {} }))

export function setNudges(sessionId: string, pending: PendingNudge[]): void {
  useQueue.setState((s) => {
    const nudges = { ...s.nudges }
    if (pending.length) nudges[sessionId] = pending
    else delete nudges[sessionId]
    return { nudges }
  })
}

export function requeue(sessionId: string, items: NudgeInput[]): void {
  edit(sessionId, (q) => [...items.map((m) => ({ ...m, id: `q${++seq}` })), ...q])
}

const edit = (sessionId: string, fn: (q: QueuedMessage[]) => QueuedMessage[]) =>
  useQueue.setState((s) => {
    const next = fn(s.bySession[sessionId] ?? [])
    const bySession = { ...s.bySession }
    if (next.length) bySession[sessionId] = next
    else delete bySession[sessionId]
    return { bySession }
  })

let seq = 0
export function enqueue(sessionId: string, m: Omit<QueuedMessage, 'id'>): void {
  edit(sessionId, (q) => [...q, { ...m, id: `q${++seq}` }])
}

export function unqueue(sessionId: string, id: string): QueuedMessage | undefined {
  const m = useQueue.getState().bySession[sessionId]?.find((x) => x.id === id)
  edit(sessionId, (q) => q.filter((x) => x.id !== id))
  return m
}

export function promote(sessionId: string, id: string): void {
  edit(sessionId, (q) => {
    const m = q.find((x) => x.id === id)
    return m ? [m, ...q.filter((x) => x !== m)] : q
  })
}

const sending = new Set<string>()

export async function drain(sessionId: string): Promise<void> {
  if (sending.has(sessionId)) return
  const next = useQueue.getState().bySession[sessionId]?.[0]
  if (!next) return
  sending.add(sessionId)
  edit(sessionId, (q) => q.filter((x) => x.id !== next.id))
  try {
    await api.chat.send(sessionId, next.text, next.skills, next.attachments, next.agents)
  } catch (e) {
    edit(sessionId, (q) => [next, ...q])
    const msg = e instanceof Error ? e.message : String(e)
    if (!/already running/i.test(msg)) useApp.getState().toast(`Couldn’t send the queued message: ${msg}`, 'error')
  } finally {
    sending.delete(sessionId)
  }
}
