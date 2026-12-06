import { CORE_ROLES, OPTIONAL_ROLES, ROLES, STAGE_MODEL_ROLES, squadSection, type Squad, type SquadPerson, type SquadRole } from '@shared/squads'
import type { ModelRef, WorkflowStage } from '@shared/types'
import { newId, type Ctx } from '../core/context'
import type { AgentService } from './agents'

/*
 * Squads: a named group of saved agents, one per role. Making a squad makes its agents (with memory on and a look
 * of their own); deleting it can keep them. A chat talking to a squad runs Spec → Ship with each stage led by its
 * roles: their instructions in the prompt, and the stage on their model when they have one.
 */

const K_SQUADS = 'squads'

export function readSquads(kv: Ctx['kv']): Squad[] {
  return kv.get<Squad[]>(K_SQUADS, [])
}

export class SquadService {
  constructor(
    private ctx: Ctx,
    private agents: AgentService
  ) {}

  /** Squads, with members whose agent was deleted left out. */
  list(): Squad[] {
    return readSquads(this.ctx.kv).map((s) => ({ ...s, members: s.members.filter((m) => this.agents.find(m.agentId)) }))
  }

  get(id: string): Squad {
    const s = this.list().find((x) => x.id === id)
    if (!s) throw new Error('That squad no longer exists')
    return s
  }

  private save(all: Squad[]): void {
    this.ctx.kv.set(K_SQUADS, all)
    this.ctx.emit('agents', { type: 'changed' })
  }

  private member(squad: string, role: SquadRole): string {
    const r = ROLES[role]
    return this.agents.create({
      name: r.name,
      purpose: `${r.title} in the ${squad} squad. ${r.does}`,
      instructions: r.instructions,
      memory: true,
      fileAccess: r.fileAccess,
      shell: r.shell
    }).id
  }

  /** Make a squad: the core roles plus the optional ones asked for, each a new agent. */
  create(input: { name: string; extra?: SquadRole[] }): Squad {
    const name = input.name.trim() || 'Squad'
    const roles = [...CORE_ROLES, ...(input.extra ?? []).filter((r) => OPTIONAL_ROLES.includes(r))]
    const squad: Squad = { id: newId('sq_'), name, members: roles.map((role) => ({ role, agentId: this.member(name, role) })), createdAt: Date.now() }
    this.save([...readSquads(this.ctx.kv), squad])
    return squad
  }

  rename(id: string, name: string): Squad {
    const all = readSquads(this.ctx.kv)
    const s = all.find((x) => x.id === id)
    if (!s) throw new Error('That squad no longer exists')
    s.name = name.trim() || s.name
    this.save(all)
    return this.get(id)
  }

  /** Add an optional role (a new agent), or a core one whose agent was deleted. */
  addRole(id: string, role: SquadRole): Squad {
    const all = readSquads(this.ctx.kv)
    const s = all.find((x) => x.id === id)
    if (!s) throw new Error('That squad no longer exists')
    s.members = s.members.filter((m) => this.agents.find(m.agentId) && m.role !== role)
    s.members.push({ role, agentId: this.member(s.name, role) })
    this.save(all)
    return this.get(id)
  }

  /** Take a role out of the squad; its agent stays unless `deleteAgent`. */
  removeRole(id: string, role: SquadRole, deleteAgent = false): Squad {
    const all = readSquads(this.ctx.kv)
    const s = all.find((x) => x.id === id)
    if (!s) throw new Error('That squad no longer exists')
    const m = s.members.find((x) => x.role === role)
    s.members = s.members.filter((x) => x.role !== role)
    this.save(all)
    if (m && deleteAgent && this.agents.find(m.agentId)) this.agents.remove(m.agentId)
    return this.get(id)
  }

  /** Delete a squad; its agents stay unless `deleteAgents`. */
  remove(id: string, deleteAgents = false): void {
    const all = readSquads(this.ctx.kv)
    const s = all.find((x) => x.id === id)
    this.save(all.filter((x) => x.id !== id))
    if (s && deleteAgents) for (const m of s.members) if (this.agents.find(m.agentId)) this.agents.remove(m.agentId)
  }
}

/** The people of a squad, for the prompt. */
export function squadPeople(squad: Squad, agents: Pick<AgentService, 'find'>): SquadPerson[] {
  return squad.members.flatMap((m) => {
    const a = agents.find(m.agentId)
    return a ? [{ role: m.role, name: a.name, instructions: a.instructions }] : []
  })
}

/** The squad's prompt section for a chat at this stage (null: no such squad). */
export function squadPrompt(kv: Ctx['kv'], agents: Pick<AgentService, 'find'>, squadId: string, stage: WorkflowStage | null): string | null {
  const s = readSquads(kv).find((x) => x.id === squadId)
  return s ? squadSection(s.name, squadPeople(s, agents), stage) : null
}

/** The model a stage runs on: its leading role's own model, if it has one. */
export function squadModel(kv: Ctx['kv'], agents: Pick<AgentService, 'find'>, squadId: string, stage: WorkflowStage): ModelRef | null {
  const s = readSquads(kv).find((x) => x.id === squadId)
  if (!s) return null
  const st = stage === 'spec' || stage === 'tickets' ? 'grill' : stage
  for (const role of STAGE_MODEL_ROLES[st]) {
    const m = s.members.find((x) => x.role === role)
    const model = m ? agents.find(m.agentId)?.model : null
    if (model) return model
  }
  return null
}
