import { describe, expect, it } from 'vitest'
import { agentLook, cleanLook, lookFromNumber, lookTheme } from '../src/shared/agent-look'
import { THEME_PATTERNS } from '../src/shared/chat-themes'
import { makeServices } from './helpers'

describe('agent looks', () => {
  it('gives an agent saved without a look the same one every time, from its id', () => {
    expect(agentLook({ id: 'agt_1' })).toEqual(agentLook({ id: 'agt_1' }))
    expect(agentLook({ id: 'agt_1', look: null })).toEqual(agentLook({ id: 'agt_1' }))
    expect(agentLook({ id: 'agt_1', look: { pattern: 'waves', hue: 200, seed: 3 } })).toEqual({ pattern: 'waves', hue: 200, seed: 3 })
  })

  it('uses every pattern and keeps clear of Cloth’s crimson', () => {
    const looks = Array.from({ length: 400 }, (_, i) => lookFromNumber(i * 7919))
    expect(new Set(looks.map((l) => l.pattern))).toEqual(new Set(THEME_PATTERNS))
    for (const l of looks) expect(l.hue >= 20 && l.hue < 320).toBe(true)
    const t = lookTheme(looks[0])
    expect(t.colors).toHaveLength(4)
    for (const c of t.colors) expect(c).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('reads only real looks from a hand-edited file', () => {
    expect(cleanLook({ pattern: 'stripes', hue: 1, seed: 1 })).toBeNull()
    expect(cleanLook('flow')).toBeNull()
    expect(cleanLook({ pattern: 'mesh', hue: 400, seed: -2.4 })).toEqual({ pattern: 'mesh', hue: 40, seed: 2 })
  })

  it('gives each new agent its own look and keeps it in the agent file', () => {
    const { services } = makeServices()
    const a = services.agents.create({ name: 'Docs writer', purpose: 'Writes docs.' })
    expect(a.look).not.toBeNull()
    expect(services.agents.get(a.id).look).toEqual(a.look)
    const chosen = { pattern: 'halftone' as const, hue: 120, seed: 5 }
    expect(services.agents.update(a.id, { look: chosen }).look).toEqual(chosen)
    // A duplicate looks like the agent it came from.
    expect(services.agents.duplicate(a.id).look).toEqual(chosen)
  })
})
