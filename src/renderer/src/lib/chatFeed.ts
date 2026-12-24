import { useEffect, useRef, useState } from 'react'
import { warned } from '@shared/failures'
import type { ChatSession, ContextUsage, PendingApproval, PendingQuestion, UiMessage } from '@shared/types'
import { api, useEvent } from './api'
import { lruSet } from './cache'
import { chatMessagesCache, chatUsageCache } from './chatCache'
import { useApp } from './store'
import { finishedOf, type Finished } from './strip'

export type AltVersions = Record<string, { versions: UiMessage[]; index: number }>

const startedAt = new Map<string, number>()
const finishedAt = new Map<string, Finished>()

export function useChatFeed(session: ChatSession, running: boolean) {
  const id = session.id
  const cached = chatMessagesCache.get(id)
  const [messages, setMessages] = useState<UiMessage[]>(() => cached ?? [])
  const synced = useRef(cached !== undefined)
  const initialIds = useRef<Set<string> | null>(cached ? new Set(cached.map((m) => m.id)) : null)
  const [approvals, setApprovals] = useState<PendingApproval[]>([])
  const [questions, setQuestions] = useState<PendingQuestion[]>([])
  const [usage, setUsage] = useState<ContextUsage | null>(() => chatUsageCache.get(id) ?? null)
  const [compacting, setCompacting] = useState(false)
  const [altVersions, setAltVersions] = useState<AltVersions>({})
  const [finished, setFinished] = useState<Finished | null>(() => finishedAt.get(id) ?? null)
  const pendingRegenUser = useRef<string | null>(null)
  const reconnectTick = useApp((s) => s.reconnectTick)

  const pending = useRef(new Map<string, UiMessage>())
  const raf = useRef(0)
  const cancelPending = () => {
    if (raf.current) {
      cancelAnimationFrame(raf.current)
      raf.current = 0
    }
    pending.current.clear()
  }
  const flushPending = () => {
    raf.current = 0
    if (!pending.current.size) return
    const batch = new Map(pending.current)
    pending.current.clear()
    setMessages((ms) => {
      const next = ms.slice()
      for (const msg of batch.values()) {
        const i = next.findIndex((m) => m.id === msg.id)
        if (i < 0) next.push(msg)
        else next[i] = msg
      }
      return next
    })
  }

  useEffect(() => {
    if (synced.current) lruSet(chatMessagesCache, id, messages, 30)
  }, [id, messages])

  useEffect(() => {
    cancelPending()
    let live = true
    void api.chat.messages(id).then((ms) => {
      if (!live) return
      synced.current = true
      lruSet(chatMessagesCache, id, ms, 30)
      initialIds.current = new Set(ms.map((m) => m.id))
      setMessages(ms)
    }, warned('loading the messages'))
    void api.chat.pendingApprovals(id).then((as) => live && setApprovals(as), warned('loading approvals'))
    void api.chat.pendingQuestions(id).then((qs) => live && setQuestions(qs), warned('loading questions'))
    setAltVersions({})
    setFinished(finishedAt.get(id) ?? null)
    pendingRegenUser.current = null
    return () => {
      live = false
      cancelPending()
    }
  }, [id])

  useEffect(() => {
    if (!reconnectTick) return
    void api.chat.messages(id).then((ms) => {
      synced.current = true
      lruSet(chatMessagesCache, id, ms, 30)
      setMessages(ms)
    }).catch(warned('reloading the messages'))
    void api.chat.pendingApprovals(id).then(setApprovals).catch(warned('loading approvals'))
    void api.chat.pendingQuestions(id).then(setQuestions).catch(warned('loading questions'))
  }, [reconnectTick, id])

  const refreshUsage = () =>
    void api.chat
      .contextUsage(id)
      .then((u) => {
        lruSet(chatUsageCache, id, u, 30)
        setUsage(u)
      })
      .catch(() => setUsage(null))
  useEffect(refreshUsage, [id, session.model?.modelId, session.contextLimit])

  const settleRegen = (ms: UiMessage[]) => {
    const userId = pendingRegenUser.current
    if (!userId) return
    pendingRegenUser.current = null
    const at = ms.findIndex((m) => m.id === userId)
    const reply = at >= 0 ? ms[at + 1] : undefined
    if (reply?.role !== 'assistant') return
    setAltVersions((prev) => {
      const cur = prev[userId]
      if (!cur) return prev
      const versions = cur.versions.some((v) => v.id === reply.id) ? cur.versions.map((v) => (v.id === reply.id ? reply : v)) : [...cur.versions, reply]
      return { ...prev, [userId]: { versions, index: versions.length - 1 } }
    })
  }

  useEvent('chat', (e) => {
    if (e.type === 'start') {
      startedAt.set(e.sessionId, Date.now())
      finishedAt.delete(e.sessionId)
    }
    if (e.sessionId !== id) return
    if (e.type === 'start') setFinished(null)
    if (e.type === 'setup') refreshUsage()
    if (e.type === 'message') {
      pending.current.set(e.message.id, e.message)
      if (!raf.current) raf.current = requestAnimationFrame(flushPending)
    }
    if (e.type === 'approval') setApprovals((as) => (as.some((a) => a.id === e.approval.id) ? as : [...as, e.approval]))
    if (e.type === 'approval-done') setApprovals((as) => as.filter((a) => a.id !== e.id))
    if (e.type === 'question') setQuestions((qs) => (qs.some((q) => q.id === e.question.id) ? qs : [...qs, e.question]))
    if (e.type === 'question-done') setQuestions((qs) => qs.filter((q) => q.id !== e.id))
    if (e.type === 'compacting') setCompacting(true)
    if (e.type === 'compacted') {
      cancelPending()
      setCompacting(false)
      void api.chat.messages(id).then((ms) =>
        setMessages((cur) => {
          const ids = new Set(ms.map((m) => m.id))
          const last = ms.at(-1)?.createdAt ?? 0
          return [...ms, ...cur.filter((m) => !ids.has(m.id) && m.createdAt > last)]
        })
      )
      refreshUsage()
      if (e.error) useApp.getState().toast(`Couldn't summarise: ${e.error}`, 'error')
    }
    if (e.type === 'end') {
      cancelPending()
      const began = startedAt.get(id) ?? messages.findLast((m) => m.role === 'user')?.createdAt ?? Date.now()
      const end = finishedOf(e, Date.now() - began)
      startedAt.delete(id)
      lruSet(finishedAt, id, end, 30)
      setFinished(end)
      setApprovals([])
      setQuestions([])
      refreshUsage()
      void api.chat.messages(id).then((ms) => {
        setMessages(ms)
        settleRegen(ms)
      })
      if (e.error && !/abort/i.test(e.error)) useApp.getState().toast(e.error, 'error')
    }
  })

  const since = running ? (startedAt.get(id) ?? messages.findLast((m) => m.role === 'user')?.createdAt ?? null) : null

  const markRegen = (user: UiMessage, current: UiMessage) => {
    pendingRegenUser.current = user.id
    setAltVersions((prev) => {
      const cur = prev[user.id]
      const versions = cur ? (cur.versions.some((v) => v.id === current.id) ? cur.versions : [...cur.versions, current]) : [current]
      return { ...prev, [user.id]: { versions, index: versions.length - 1 } }
    })
  }

  return { messages, setMessages, initialIds, approvals, questions, usage, refreshUsage, compacting, altVersions, setAltVersions, markRegen, finished, clearFinished: () => (finishedAt.delete(id), setFinished(null)), since }
}
