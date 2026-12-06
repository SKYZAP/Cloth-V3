import { useEffect, useState } from 'react'
import clsx from 'clsx'
import type { Agent, SpecWorkflow } from '@shared/types'
import { ROLES, STAGE_ROLES, type Squad, type SquadRole } from '@shared/squads'
import { AgentFace } from '@/components/AgentFace'
import { api } from '@/lib/api'

/*
 * A squad chat as a room: the squad, where the change is in Grill → Build → Review → Done, who leads the stage
 * it's in, and who takes over next. Shown at the top of a chat that talks to a squad.
 */

const ROOM = ['grill', 'build', 'review', 'done'] as const
type RoomStage = (typeof ROOM)[number]
const LABEL: Record<RoomStage, string> = { grill: 'Grill', build: 'Build', review: 'Review', done: 'Done' }
const DOING: Record<RoomStage, string> = { grill: 'asking', build: 'building', review: 'reviewing', done: 'wrapping up' }
/** Who takes over after the stage, and when. */
const NEXT: Partial<Record<RoomStage, { roles: SquadRole[]; when: string }>> = {
  grill: { roles: ['lead'], when: 'writes the spec once you’ve answered' },
  build: { roles: ['qa', 'security'], when: 'reviews it when the build is done' },
  review: { roles: ['pm', 'release'], when: 'sums up once you accept the review' }
}

const roomStage = (s: SpecWorkflow['stage']): RoomStage => (s === 'spec' || s === 'tickets' ? 'grill' : s)
const names = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

export type RoomLead = { role: SquadRole; agent: Agent }

/** The squad behind a chat and its members by role, loaded once per squad. */
export function useSquadRoom(squadId: string | null | undefined) {
  const [room, setRoom] = useState<{ squad: Squad; byRole: Map<SquadRole, Agent> } | null>(null)
  useEffect(() => {
    if (!squadId) return setRoom(null)
    let gone = false
    void Promise.all([api.squads.list(), api.agents.list()]).then(([squads, agents]) => {
      const squad = squads.find((s) => s.id === squadId)
      if (gone || !squad) return
      const byId = new Map(agents.map((a) => [a.id, a]))
      setRoom({ squad, byRole: new Map(squad.members.flatMap((m) => { const a = byId.get(m.agentId); return a ? [[m.role, a] as const] : [] })) })
    }, () => undefined)
    return () => { gone = true }
  }, [squadId])
  return room
}

/** Who leads a stage now: its roles the squad has (in Grill, the ones asking; the tech lead writes the spec after). */
export function stageLeads(byRole: Map<SquadRole, Agent>, stage: SpecWorkflow['stage']): RoomLead[] {
  const at = roomStage(stage)
  return STAGE_ROLES[at].filter((r) => !(at === 'grill' && r === 'lead')).flatMap((role) => { const agent = byRole.get(role); return agent ? [{ role, agent }] : [] })
}

/** What the composer says in a squad chat: who to answer. */
export function squadHint(room: ReturnType<typeof useSquadRoom>, flow: SpecWorkflow | null | undefined): string | undefined {
  if (!room || !flow || roomStage(flow.stage) !== 'grill') return undefined
  const leads = stageLeads(room.byRole, flow.stage)
  return leads.length ? `Answer ${names(leads.map((l) => l.agent.name))}…` : undefined
}

export function SquadRoom({ room, flow }: { room: NonNullable<ReturnType<typeof useSquadRoom>>; flow: SpecWorkflow }) {
  const at = roomStage(flow.stage)
  const i = ROOM.indexOf(at)
  const leads = stageLeads(room.byRole, at)
  const next = NEXT[at]
  const after = next?.roles.flatMap((role) => { const agent = room.byRole.get(role); return agent ? [{ role, agent }] : [] })[0]
  return (
    <section aria-label={`${room.squad.name}, squad room`} className="mb-7 grid gap-3 rounded-[14px] border border-line bg-panel px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-ui font-semibold">{room.squad.name}</h2>
        <span className="flex-1" />
        <ol className="flex items-center gap-3" aria-label="Stages">
          {ROOM.map((s, n) => (
            <li key={s} aria-current={s === at ? 'step' : undefined} className={clsx('flex items-center gap-1.5 text-caption', s === at ? 'text-fg' : 'text-dim')}>
              <span aria-hidden className={clsx('size-2 rounded-full', s === at ? 'bg-crimson' : n < i ? 'bg-ok' : 'bg-line-strong')} />
              {LABEL[s]}
              {n < i && <span className="sr-only">(done)</span>}
            </li>
          ))}
        </ol>
      </div>
      {leads.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-2">
            <span className="flex" aria-hidden>
              {leads.map((l, n) => <AgentFace key={l.role} agent={l.agent} size={28} className={clsx('rounded-[30%] ring-2 ring-panel', n > 0 && '-ml-1.5')} />)}
            </span>
            <span className="text-ui">
              {names(leads.map((l) => l.agent.name))} <span className="text-dim">{leads.length === 1 ? 'is' : 'are'} {DOING[at]}</span>
            </span>
          </div>
          {after && next && (
            <div className="flex items-center gap-2 text-caption text-dim">
              <AgentFace agent={after.agent} size={20} className="opacity-60" />
              <span>{after.agent.name} ({ROLES[after.role].title}) {next.when}</span>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
