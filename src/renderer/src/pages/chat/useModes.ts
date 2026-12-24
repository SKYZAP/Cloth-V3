import { useState } from 'react'
import type { ChatSession } from '@shared/types'
import type { Squad } from '@shared/squads'
import { api } from '@/lib/api'
import { accessOf, chatMode, type ChatMode } from '@/lib/permissions'
import { attempt, useApp } from '@/lib/store'
import type { Chip } from './Composer'
import { specWaiting, squadWaiting } from './state'

type Named = { id: string; name: string }

export function useModes({ session, running, onUpdate, onChange, onNeedFolder, onFocus }: { session: ChatSession; running: boolean; onUpdate(p: Partial<ChatSession>): Promise<void>; onChange(s: ChatSession): void; onNeedFolder(): void; onFocus(): void }) {
  const [spec, setSpecState] = useState(() => specWaiting.has(session.id))
  const [squad, setSquadState] = useState<Named | null>(() => squadWaiting.get(session.id) ?? null)
  const [choices, setChoices] = useState<Squad[] | null>(null)
  const setSpec = (on: boolean) => {
    if (on) specWaiting.add(session.id)
    else specWaiting.delete(session.id)
    setSpecState(on)
  }
  const setSquad = (next: Named | null) => {
    if (next) squadWaiting.set(session.id, next)
    else squadWaiting.delete(session.id)
    setSquadState(next)
    setChoices(null)
  }
  const flowing = !!session.workflow && session.workflow.stage !== 'done'
  const now = chatMode(session)
  const mode: ChatMode = flowing ? now : squad || choices ? 'squads' : spec ? 'spec' : now

  const disarm = () => {
    setSpec(false)
    setSquad(null)
  }
  const leave = async () => {
    disarm()
    if (running && (flowing || now === 'openspec')) await attempt(() => api.chat.abort(session.id))
    if (now === 'openspec') await onUpdate({ openspec: null })
    if (flowing) {
      const s = await attempt(() => api.chat.stopWorkflow(session.id))
      if (s) onChange(s)
    }
  }

  const pick = async (next: ChatMode): Promise<boolean> => {
    if (next === mode && next !== 'squads') return true
    if (running) {
      useApp.getState().toast('Wait for this reply to finish, or stop it, then change the mode', 'info')
      return false
    }
    if (next !== 'chat' && next !== 'plan' && !session.workspace) {
      useApp.getState().toast('Choose a folder for this chat first', 'info')
      onNeedFolder()
      return false
    }
    await leave()
    const acting = session.permissions === 'plan' ? { permissions: accessOf(session) } : {}
    if (next === 'plan') await onUpdate({ permissions: 'plan' })
    if (next === 'chat' && session.permissions === 'plan') await onUpdate(acting)
    if (next === 'spec') setSpec(true)
    if (next === 'openspec') await onUpdate({ openspec: { step: 'setup', change: null, waitAfterPropose: true, tasks: null, pr: null, startedAt: Date.now() }, ...acting })
    if (next === 'squads') {
      const squads = (await attempt(() => api.squads.list())) ?? []
      if (squads.length === 1) setSquad(squads[0])
      else setChoices(squads)
    }
    onFocus()
    return true
  }

  const chip: Chip | null =
    mode === 'openspec' ? { text: '/openspec', label: 'Leave OpenSpec', leave: () => void leave() } : mode === 'squads' ? { text: squad ? `/squads ${squad.name}` : '/squads', label: 'Leave Squads', leave: () => void leave() } : null

  const cycle = () => {
    if (mode === 'spec' && !flowing) return disarm()
    if (mode === 'chat' || mode === 'plan') void pick(mode === 'plan' ? 'chat' : 'plan')
  }

  return { mode, chip, armed: !flowing && (spec || !!squad), squad, choices, setSquad, closeChoices: () => setChoices(null), pick, disarm, cycle }
}
