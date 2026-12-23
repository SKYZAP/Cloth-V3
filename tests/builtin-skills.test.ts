import { describe, expect, it } from 'vitest'
import { BUILTIN_NAMES } from '../src/main/agent/tools'
import { BUILTIN_SKILLS, seedBuiltinSkills } from '../src/main/skills/builtin'

function fakes(existing: string[] = [], seeded: string[] = []) {
  const store = new Map<string, unknown>([['builtin.skillsSeeded', seeded]])
  const created: string[] = []
  const skills = {
    list: async () => [...existing, ...created].map((name) => ({ name })) as any,
    create: async (s: { name: string }) => {
      created.push(s.name)
      return { name: s.name } as any
    }
  }
  const kv = { get: <T,>(k: string, f: T) => (store.has(k) ? (store.get(k) as T) : f), set: (k: string, v: unknown) => void store.set(k, v) }
  return { skills, kv, created, seeded: () => store.get('builtin.skillsSeeded') }
}

describe('built-in skills', () => {
  const names = BUILTIN_SKILLS.map((s) => s.name)

  it('adds each one once, and not again after the user deletes it', async () => {
    const f = fakes()
    expect(await seedBuiltinSkills(f.skills, f.kv)).toEqual(names)
    expect(f.seeded()).toEqual(names)
    const again = fakes([], names)
    expect(await seedBuiltinSkills(again.skills, again.kv)).toEqual([])
  })

  it('leaves a skill of the same name the user already has', async () => {
    const f = fakes(names)
    expect(await seedBuiltinSkills(f.skills, f.kv)).toEqual([])
    expect(f.created).toEqual([])
    expect(f.seeded()).toEqual(names)
  })

  it('adds a skill shipped later to an install that already has the earlier ones', async () => {
    const f = fakes(['older'], ['older'])
    expect(await seedBuiltinSkills(f.skills, f.kv)).toEqual(names)
  })

  it('ships a verification guide skill with the sections the workflow relies on', () => {
    const guide = BUILTIN_SKILLS.find((s) => s.name === 'verify-guide')!
    expect(guide.description).toContain('docs/verify/README.md')
    for (const part of ['Launch', 'Doctor', 'Drive', 'Evidence', 'Cleanup', 'Gotchas', 'Prove it']) expect(guide.body).toContain(part)
  })

  it('ships a 3d-modeling expert skill wired to the Sculta built-in tools', () => {
    const modeling = BUILTIN_SKILLS.find((s) => s.name === '3d-modeling')!
    expect(modeling.description).toContain('sculta_eval')
    for (const part of ['sculta_eval', 'sculta_inspect', 'sculta_tx', 'sculta_export', 'Sculta-Pipe']) expect(modeling.body).toContain(part)
  })

  it('ships a threejs-environments photorealism skill wired to look_at_swatch', () => {
    const env = BUILTIN_SKILLS.find((s) => s.name === 'threejs-environments')!
    expect(env).toBeDefined()
    expect(env.description).toContain('look_at_swatch')
    for (const part of ['look_at_swatch', 'GTAOPass', 'heightToNormalCanvas', 'createWorldUVBox', 'applyMacroRealism']) {
      expect(env.body).toContain(part)
    }
  })

  it('names only tools Cloth has in the interior pipeline', () => {
    for (const name of ['threejs-environments', '3d-game-toolkit']) {
      const body = BUILTIN_SKILLS.find((s) => s.name === name)!.body
      for (const tool of ['texture_generate', 'level_layout', 'decal_place', 'light_bake', 'reflection_capture', 'walk_test']) {
        expect(BUILTIN_NAMES).toContain(tool)
        expect(body).toContain(tool)
      }
    }
  })

  it('ships a light-baking recipe whose code survives the skill text intact', () => {
    const env = BUILTIN_SKILLS.find((s) => s.name === 'threejs-environments')!
    const blocks = [...env.body.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1])
    const recipe = blocks.find((b) => b.includes('function createLightBake('))!
    const createLightBake = new Function('THREE', `${recipe}\nreturn createLightBake`)({})
    expect(createLightBake).toBeTypeOf('function')
    const tooSmall = { capabilities: { maxTextureSize: 16 } }
    const boxes = [{ min: [0, 0, 0], max: [9, 1, 9], albedo: [0.5, 0.5, 0.5] }]
    expect(() => createLightBake(tooSmall, { boxes, lights: [] })).toThrow('raise texel')
  })

  it('ships a raw WebGL workflow whose code parses and whose floor plan reaches every room', () => {
    const webgl = BUILTIN_SKILLS.find((s) => s.name === '3d-webgl-environments')!
    const blocks = [...webgl.body.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1])
    expect(() => new Function(blocks.join('\n'))).not.toThrow()
    const plan = new Function('document', 'location', `${blocks[0]}\nreturn { map, N }`)
    for (const seed of [1, 7, 42, 90417, 123456]) {
      const { map, N } = plan({}, { search: `?seed=${seed}` }) as { map: Uint8Array; N: number }
      const walkable = (i: number): boolean => map[i] === 0 || map[i] === 2
      const start = map.indexOf(0)
      const seen = new Set([start])
      const queue = [start]
      for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
        const [x, z] = [i % N, Math.floor(i / N)]
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const next = ((z + dz + N) % N) * N + ((x + dx + N) % N)
          if (walkable(next) && !seen.has(next)) queue.push(next), seen.add(next)
        }
      }
      expect(seen.size).toBe([...map.keys()].filter(walkable).length)
      expect(map.includes(1)).toBe(true)
    }
  })

  it('floods the WebGL floor plan only when asked, and never next to a wall', () => {
    const webgl = BUILTIN_SKILLS.find((s) => s.name === '3d-webgl-environments')!
    const block = webgl.body.match(/```js\n([\s\S]*?)```/)![1]
    const plan = new Function('document', 'location', `${block}\nreturn { map, pool, N }`)
    const at = (search: string) => plan({}, { search }) as { map: Uint8Array; pool: Uint8Array; N: number }
    expect(at('?seed=7').pool.some(Boolean)).toBe(false)
    for (const seed of [1, 7, 42, 90417]) {
      const { map, pool, N } = at(`?seed=${seed}&water=0.3`)
      expect(map).toEqual(at(`?seed=${seed}`).map)
      expect(pool.some(Boolean)).toBe(true)
      const walls = [...pool.keys()].filter((i) => pool[i]).flatMap((i) => [-1, 0, 1].flatMap((dz) => [-1, 0, 1].map((dx) => map[((Math.floor(i / N) + dz + N) % N) * N + (((i % N) + dx + N) % N)])))
      expect(walls.every((cell) => cell === 0)).toBe(true)
    }
  })

  it('gives the WebGL workflow live ray tracing presets that the address can override', () => {
    const webgl = BUILTIN_SKILLS.find((s) => s.name === '3d-webgl-environments')!
    const block = [...webgl.body.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]).find((b) => b.includes('const LIVE ='))!
    const settings = new Function('Q', `${block.slice(0, block.indexOf('const SCENE_V'))}\nreturn LIVE`)
    const live = (query: string) => settings(new URLSearchParams(query))
    expect(live('')).toBeUndefined()
    expect(live('rays=low').steps).toBe(0)
    expect(live('rays=high').bounces).toBeGreaterThan(live('rays=low').bounces)
    expect(live('rays=medium&keep=12&fog=0')).toEqual({ ...live('rays=medium'), keep: 12, fog: 0 })
    expect(live('rays=medium&bounces=0').bounces).toBe(1)
  })
})
