import { useEffect } from 'react'
import { create } from 'zustand'
import type { ChatEvent, PendingApproval, PendingQuestion } from '@shared/types'
import { api, useEvent } from './api'
import { drain, requeue, setNudges } from './queue'

interface ChatRuntimeState {
  runningIds: string[]
  approvals: PendingApproval[]
  questions: PendingQuestion[]
  hydrate(): Promise<void>
  applyEvent(e: ChatEvent): void
}

export const useChatRuntime = create<ChatRuntimeState>((set) => ({
  runningIds: [],
  approvals: [],
  questions: [],
  hydrate: async () => {
    const [runningIds, att] = await Promise.all([
      api.chat.running().catch(() => [] as string[]),
      api.chat.allAttention().catch(() => ({ approvals: [] as PendingApproval[], questions: [] as PendingQuestion[] }))
    ])
    set({ runningIds, approvals: att.approvals, questions: att.questions })
  },
  applyEvent: (e) => {
    if (e.type === 'start') {
      set((s) => (s.runningIds.includes(e.sessionId) ? s : { runningIds: [...s.runningIds, e.sessionId] }))
      return
    }
    if (e.type === 'end') {
      set((s) => ({
        runningIds: s.runningIds.filter((id) => id !== e.sessionId),
        approvals: s.approvals.filter((a) => a.sessionId !== e.sessionId),
        questions: s.questions.filter((q) => q.sessionId !== e.sessionId)
      }))
      // Drain queued messages globally even while the user is on Boards, Knowledge, or Settings.
      void drain(e.sessionId)
      return
    }
    if (e.type === 'nudges') {
      setNudges(e.sessionId, e.pending)
      if (e.returned?.length) requeue(e.sessionId, e.returned)
      return
    }
    if (e.type === 'approval') {
      set((s) => (s.approvals.some((a) => a.id === e.approval.id) ? s : { approvals: [...s.approvals, e.approval] }))
      return
    }
    if (e.type === 'approval-done') {
      set((s) => ({ approvals: s.approvals.filter((a) => a.id !== e.id) }))
      return
    }
    if (e.type === 'question') {
      set((s) => (s.questions.some((q) => q.id === e.question.id) ? s : { questions: [...s.questions, e.question] }))
      return
    }
    if (e.type === 'question-done') {
      set((s) => ({ questions: s.questions.filter((q) => q.id !== e.id) }))
    }
  }
}))

/** Mount once at the desktop or mobile shell root to keep attention badges & queues live across page switches. */
export function useChatRuntimeBridge(reconnectKey = 0): void {
  const hydrate = useChatRuntime((s) => s.hydrate)
  const applyEvent = useChatRuntime((s) => s.applyEvent)
  useEffect(() => {
    void hydrate()
  }, [hydrate, reconnectKey])
  useEvent('chat', applyEvent)
}

export function attentionCountFor(approvals: PendingApproval[], questions: PendingQuestion[], sessionId?: string): number {
  if (!sessionId) return approvals.length + questions.length
  let n = 0
  for (const a of approvals) if (a.sessionId === sessionId) n++
  for (const q of questions) if (q.sessionId === sessionId) n++
  return n
}
