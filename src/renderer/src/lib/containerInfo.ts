import { useEffect } from 'react'
import { create } from 'zustand'
import { warned } from '@shared/failures'
import type { ChatSession, ContainerChanges } from '@shared/types'
import { api } from './api'

const useStore = create<{ bySession: Record<string, ContainerChanges> }>(() => ({ bySession: {} }))

export const setContainerChanges = (id: string, data: ContainerChanges) => useStore.setState((s) => ({ bySession: { ...s.bySession, [id]: data } }))

export function useContainerChanges(session: Pick<ChatSession, 'id' | 'workspace' | 'container'>, running: boolean, open = false): ContainerChanges | null {
  const data = useStore((s) => s.bySession[session.id]) ?? null
  const on = !!session.container
  useEffect(() => {
    if (on) void api.containers.changes(session.id).then((d) => setContainerChanges(session.id, d), warned('reading the container changes'))
  }, [on, session.id, session.workspace, running, open])
  return on ? data : null
}
