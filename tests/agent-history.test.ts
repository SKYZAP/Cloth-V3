import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeServices } from './helpers'

describe('agent history', () => {
  it('records each change with who made it and what it changed, and skips edits that change nothing', () => {
    const { services } = makeServices()
    const a = services.agents.create({ name: 'Tester', purpose: 'Tests things.', instructions: 'Be thorough.' })
    services.agents.update(a.id, { purpose: 'Tests the app.', webEnabled: true })
    services.agents.update(a.id, { purpose: 'Tests the app.' })
    const h = services.agents.history(a.id)
    expect(h.map((v) => [v.version, v.action, v.source, v.changes])).toEqual([
      [2, 'edited', 'app', ['purpose', 'webEnabled']],
      [1, 'created', 'app', []]
    ])
    expect(h[0].snapshot).toMatchObject({ name: 'Tester', purpose: 'Tests the app.', webEnabled: true })
  })

  it('starts the history of an agent made before it was kept, and records hand edits of its file', () => {
    const { services } = makeServices()
    const reviewer = services.agents.builtin('reviewer')
    // Built-ins were seeded without history: the first look starts it.
    expect(services.agents.history(reviewer.id).map((v) => v.action)).toEqual(['saved'])
    const a = services.agents.create({ name: 'Hand edited', instructions: 'One.' })
    const file = join(services.agents.folder(), readdirSync(services.agents.folder()).find((f) => readFileSync(join(services.agents.folder(), f), 'utf8').includes(a.id))!)
    writeFileSync(file, readFileSync(file, 'utf8').replace('One.', 'Two.'))
    services.agents.reload()
    const h = services.agents.history(a.id)
    expect(h[0]).toMatchObject({ version: 2, action: 'edited', source: 'file', changes: ['instructions'] })
  })

  it('rolls back as a new version, keeps a built-in’s name and access, and restores a deleted agent', () => {
    const { services } = makeServices()
    const r = services.agents.builtin('reviewer')
    services.agents.update(r.id, { instructions: 'Short.' })
    const back = services.agents.rollback(r.id, 1)
    expect(back.instructions).toBe(r.instructions)
    expect(back.name).toBe(r.name)
    expect(services.agents.history(r.id).map((v) => v.action)).toEqual(['rolled back', 'edited', 'saved'])
    expect(() => services.agents.rollback(r.id, 9)).toThrow(/no version 9/)

    const gone = services.agents.create({ name: 'Gone' })
    services.agents.remove(gone.id)
    expect(services.agents.find(gone.id)).toBeNull()
    expect(services.agents.deleted().map((v) => v.agentId)).toContain(gone.id)
    // Its name was taken meanwhile: it comes back under another.
    services.agents.create({ name: 'Gone' })
    const again = services.agents.rollback(gone.id, 1)
    expect(again.id).toBe(gone.id)
    expect(again.name).toBe('Gone 2')
    expect(services.agents.deleted().map((v) => v.agentId)).not.toContain(gone.id)
  })
})

