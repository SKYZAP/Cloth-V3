import { create } from 'zustand'
import type { ChatSession } from '@shared/types'
import { useThreads } from './threads'
import { useApp } from './store'

interface Starters {
  draft: { sessionId: string; text: string } | null
  automation: boolean
  automationSeq: number
}

export const useStarters = create<Starters>(() => ({ draft: null, automation: false, automationSeq: 0 }))

export async function newChatAbout(text: string, projectId: string | null = null): Promise<ChatSession | undefined> {
  const chat = await useThreads.getState().create(projectId)
  if (chat) useStarters.setState({ draft: { sessionId: chat.id, text } })
  return chat
}

export function openNewAutomation(): void {
  useStarters.setState((s) => ({ automation: true, automationSeq: s.automationSeq + 1 }))
  useApp.getState().setPage('workflows')
}

export function takeNewAutomation(): boolean {
  const wanted = useStarters.getState().automation
  if (wanted) useStarters.setState({ automation: false })
  return wanted
}
