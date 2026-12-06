import { describe, expect, it } from 'vitest'
import { CORE_ROLES, squadSection } from '../src/shared/squads'
import { squadModel, squadPrompt } from '../src/main/agent/squads'
import { makeServices } from './helpers'

describe('squads', () => {
  it('makes an agent with memory for each role, and keeps them when the squad goes', () => {
    const { services } = makeServices()
    const before = services.agents.list().length
    const s = services.squads.create({ name: 'Payments', extra: ['security'] })
    expect(s.members.map((m) => m.role)).toEqual([...CORE_ROLES, 'security'])
    expect(services.agents.list()).toHaveLength(before + 6)
    const pm = services.agents.get(s.members[0].agentId)
    expect(pm).toMatchObject({ name: 'Priya', memory: true, fileAccess: 'read' })
    expect(pm.purpose).toContain('Product manager in the Payments squad')
    expect(services.agents.get(s.members.find((m) => m.role === 'dev')!.agentId)).toMatchObject({ fileAccess: 'write', shell: true })

    const without = services.squads.removeRole(s.id, 'security')
    expect(without.members.map((m) => m.role)).not.toContain('security')
    expect(services.squads.addRole(s.id, 'ux').members.map((m) => m.role)).toContain('ux')
    services.squads.remove(s.id)
    expect(services.squads.list()).toEqual([])
    expect(services.agents.list()).toHaveLength(before + 7)
  })

  it('tells each stage who leads it, with their own instructions', () => {
    const people = [
      { role: 'pm' as const, name: 'Priya', instructions: 'PM-RULES' },
      { role: 'ba' as const, name: 'Ben', instructions: 'BA-RULES' },
      { role: 'lead' as const, name: 'Tomas', instructions: 'LEAD-RULES' },
      { role: 'dev' as const, name: 'Dana', instructions: 'DEV-RULES' },
      { role: 'qa' as const, name: 'Quinn', instructions: 'QA-RULES' }
    ]
    const grill = squadSection('Payments', people, 'grill')
    expect(grill).toContain('## Squad: Payments')
    expect(grill).toContain('Priya (Product manager) and Ben (Business analyst) grill the person')
    expect(grill).toContain('Tomas (Tech lead) reads the code and writes the spec')
    expect(grill).toContain('PM-RULES')
    expect(grill).not.toContain('DEV-RULES')
    const build = squadSection('Payments', people, 'build')
    expect(build).toContain('Dana (Developer) builds it')
    expect(build).toContain('DEV-RULES')
    expect(build).not.toContain('PM-RULES')
    expect(squadSection('Payments', people, 'review')).toContain('QA-RULES')
    // A ceremony chat has the members but no stage.
    expect(squadSection('Payments', people, null)).not.toContain('Who leads now')
  })

  it("runs each stage on its leading role's model, and puts the squad in a talking chat's prompt", async () => {
    const { services } = makeServices()
    const s = services.squads.create({ name: 'Core' })
    const dev = s.members.find((m) => m.role === 'dev')!.agentId
    const model = { providerId: 'p1', modelId: 'builder-model' }
    services.agents.update(dev, { model })
    expect(squadModel(services.ctx.kv, services.agents, s.id, 'build')).toEqual(model)
    expect(squadModel(services.ctx.kv, services.agents, s.id, 'grill')).toBeNull()
    expect(squadPrompt(services.ctx.kv, services.agents, s.id, 'grill')).toContain('## Squad: Core')

    const folder = services.ctx.dataDir
    const chat = services.chat.create({ workspace: folder })
    await services.chat.startWorkflow(chat.id, 'Add invoices', s.id).catch(() => undefined)
    expect(services.chat.get(chat.id).workflow).toMatchObject({ stage: 'grill', squadId: s.id })
  })
})
