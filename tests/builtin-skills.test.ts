import { describe, expect, it } from 'vitest'
import { BUILTIN_NAMES } from '../src/main/agent/tools'
import { BUILTIN_SKILLS, seedBuiltinSkills } from '../src/main/skills/builtin'

function fakes(existing: string[] = [], seeded: string[] = []) {
  const store = new Map<string, unknown>([['builtin.skillsSeeded', seeded]])
  const created: string[] = []
  const files = new Map<string, string[]>()
  const skills = {
    list: async () => [...existing, ...created].map((name) => ({ name })) as any,
    create: async (s: { name: string }, opts: { files?: { path: string }[] } = {}) => {
      created.push(s.name)
      files.set(s.name, (opts.files ?? []).map((f) => f.path))
      return { name: s.name } as any
    }
  }
  const kv = { get: <T,>(k: string, f: T) => (store.has(k) ? (store.get(k) as T) : f), set: (k: string, v: unknown) => void store.set(k, v) }
  return { skills, kv, created, files, seeded: () => store.get('builtin.skillsSeeded') }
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

  it('ships the proof and verification skills the workflow loads, with their licence', () => {
    const skill = (name: string) => BUILTIN_SKILLS.find((s) => s.name === name)!
    expect(skill('principle-prove-it-works').body).toContain('checking the real thing directly')
    for (const part of ['Launch', 'Doctor', 'Drive', 'Evidence', 'Cleanup', 'Gotchas', 'features/README.md']) expect(skill('create-verification-skill').body).toContain(part)
    for (const name of ['principle-prove-it-works', 'create-verification-skill']) {
      expect(skill(name).files?.find((f) => f.path === 'LICENSE')?.content).toContain('Lauren Tan')
      expect(skill(name).frontmatter).not.toHaveProperty('disable-model-invocation')
    }
  })

  it('ships a 3d-modeling expert skill wired to the Sculta built-in tools', () => {
    const modeling = BUILTIN_SKILLS.find((s) => s.name === '3d-modeling')!
    for (const part of ['sculta_eval', 'sculta_inspect', 'sculta_tx', 'sculta_export', 'Sculta-Pipe']) expect(modeling.body).toContain(part)
  })

  it('ships a threejs-environments photorealism skill wired to look_at_swatch', () => {
    const env = BUILTIN_SKILLS.find((s) => s.name === 'threejs-environments')!
    expect(env).toBeDefined()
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

  describe('3d-webgl-environments', () => {
    const webgl = BUILTIN_SKILLS.find((s) => s.name === '3d-webgl-environments')!
    const file = (path: string) => webgl.files!.find((f) => f.path === path)!.content
    const code = (path: string) => [...file(path).matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1])
    const withDungeon = () => {
      const [setup, , ...rest] = code('grid.md')
      return [setup, ...code('dungeon.md'), ...rest]
    }
    const run = (blocks: string[], names: string, search: string) => new Function('document', 'location', `${blocks.join('\n')}\nreturn { ${names} }`)({}, { search })
    const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    const flood = (N: number, from: number, open: (i: number) => boolean) => {
      const seen = new Set([from])
      for (const i of seen) for (const [dx, dz] of STEPS) {
        const next = ((Math.floor(i / N) + dz + N) % N) * N + (((i % N) + dx + N) % N)
        if (open(next)) seen.add(next)
      }
      return seen
    }

    it('is a short guide that bundles one starting page per kind of world', async () => {
      const paths = webgl.files!.map((f) => f.path)
      expect(paths).toEqual(['grid.md', 'dungeon.md', 'open-world.md', 'freeform.md'])
      expect([...new Set([...webgl.body.matchAll(/`([\w-]+\.md)`/g)].map((m) => m[1]))].sort()).toEqual([...paths].sort())
      expect(webgl.body.length).toBeLessThan(14_000)
      expect(webgl.description.length).toBeLessThan(1024)
      const f = fakes()
      await seedBuiltinSkills(f.skills, f.kv)
      expect(f.files.get(webgl.name)).toEqual(paths)
    })

    it('has pages whose code parses as one script', () => {
      for (const { content } of webgl.files!) expect(content).not.toMatch(/\{\{\w+\}\}/)
      for (const blocks of [code('grid.md'), withDungeon(), code('open-world.md'), code('freeform.md')]) expect(() => new Function(blocks.join('\n'))).not.toThrow()
    })

    it('carves floor plans that reach every room', () => {
      const plan = (search: string) => run(code('grid.md').slice(0, 3), 'map, lamp, passable, placed, ROOMS, N', search) as { map: Uint8Array; lamp: Uint8Array; passable: (i: number) => boolean; placed: { k: number }[]; ROOMS: unknown[]; N: number }
      const dealt = new Set<number>()
      for (const seed of [1, 2, 3, 7, 42, 99, 90417, 123456]) {
        const { map, lamp, passable, placed, N } = plan(`?seed=${seed}`)
        const walkable = [...map.keys()].filter(passable)
        expect(flood(N, walkable[0], passable).size).toBe(walkable.length)
        expect(walkable.length / map.length).toBeLessThan(0.75)
        expect([...lamp.keys()].filter((i) => lamp[i] && map[i])).toEqual([])
        expect(new Set(placed.map((r) => r.k)).size).toBe(placed.length)
        for (const r of placed) dealt.add(r.k)
      }
      expect(dealt.size).toBeGreaterThan(12)
      plan('').ROOMS.forEach((_, k) => expect(plan(`?room=${k}`).placed.some((r) => r.k === k)).toBe(true))
    })

    it('floods the floor plan only when asked, and never next to a wall', () => {
      const at = (search: string) => run(code('grid.md').slice(0, 3), 'map, pool, N', search) as { map: Uint8Array; pool: Uint8Array; N: number }
      expect(at('?seed=7').pool.some(Boolean)).toBe(false)
      for (const seed of [1, 7, 42, 90417]) {
        const { map, pool, N } = at(`?seed=${seed}&water=0.3`)
        expect(map).toEqual(at(`?seed=${seed}`).map)
        expect(pool.some(Boolean)).toBe(true)
        const walls = [...pool.keys()].filter((i) => pool[i]).flatMap((i) => [-1, 0, 1].flatMap((dz) => [-1, 0, 1].map((dx) => map[((Math.floor(i / N) + dz + N) % N) * N + (((i % N) + dx + N) % N)])))
        expect(walls.every((cell) => cell === 0)).toBe(true)
      }
    })

    it('plans dungeons whose key is always in reach and whose goal is locked until then', () => {
      type Room = { x: number; z: number; w: number; d: number }
      type Dungeon = { rooms: Room[]; start: number; goal: number; key: number; doors: Set<number> }
      for (let seed = 1; seed <= 20; seed++) {
        const { map, lamp, passable, dungeon, begin, N } = run(withDungeon().slice(0, 3), 'map, lamp, passable, dungeon, begin, N', `?seed=${seed}`) as { map: Uint8Array; lamp: Uint8Array; passable: (i: number) => boolean; dungeon: Dungeon; begin: { x: number; z: number }; N: number }
        const from = Math.floor(begin.z / 0.3) * N + Math.floor(begin.x / 0.3)
        const cells = (r: Room) => Array.from({ length: r.w * r.d }, (_, i) => (r.z + Math.floor(i / r.w)) * N + r.x + (i % r.w))
        const { rooms, start, goal, key, doors } = dungeon
        const all = flood(N, from, passable)
        const locked = flood(N, from, (i) => passable(i) && !doors.has(i))
        expect(all.size).toBe([...map.keys()].filter(passable).length)
        expect(new Set([start, goal, key]).size).toBe(3)
        expect(cells(rooms[goal]).some((i) => all.has(i))).toBe(true)
        expect(cells(rooms[goal]).some((i) => locked.has(i))).toBe(false)
        expect(cells(rooms[key]).some((i) => locked.has(i))).toBe(true)
        expect(rooms.every((r) => cells(r).some((i) => lamp[i] === 1))).toBe(true)
      }
    })

    it('joins the sites of an open world with paths that are dry and never too steep', () => {
      type Site = { x: number; z: number }
      type Land = { height: (x: number, z: number) => number; trail: (x: number, z: number) => { path: number }; site: (i: number, j: number) => Site; noise: (x: number, z: number, k: number) => number; L: { sea: number }; SLOPE: number }
      const land = (search: string) => run(code('open-world.md').slice(0, 2), 'height, trail, site, noise, L, SLOPE', search) as Land
      expect(land('?seed=5').height(1234.5, -987.25)).toBe(land('?seed=5').height(1234.5, -987.25))
      expect(land('?seed=5').height(1234.5, -987.25)).not.toBe(land('?seed=6').height(1234.5, -987.25))
      for (const world of ['meadow', 'desert', 'snow', 'islands']) for (const seed of [1, 2, 7, 42]) {
        const { height, trail, site, noise, L, SLOPE } = land(`?world=${world}&seed=${seed}`)
        const worst = { path: 1, dry: 99, slope: 0 }
        for (let i = -3; i < 3; i++) for (let j = -3; j < 3; j++) for (const [di, dj] of [[1, 0], [0, 1]]) {
          const a = site(i, j)
          const b = site(i + di, j + dj)
          const length = Math.hypot(b.x - a.x, b.z - a.z)
          let before: number[] | null = null
          for (let d = 0; d < length; d++) {
            const [px, pz] = [a.x + ((b.x - a.x) * d) / length, a.z + ((b.z - a.z) * d) / length]
            let [x, z] = [px, pz]
            for (let k = 0; k < 6; k++) [x, z] = [px - 9 * noise(x / 46, z / 46, 70), pz - 9 * noise(x / 46, z / 46, 71)]
            const y = height(x, z)
            worst.path = Math.min(worst.path, trail(x, z).path)
            worst.dry = Math.min(worst.dry, y - L.sea)
            if (before) worst.slope = Math.max(worst.slope, Math.abs(y - before[1]) / Math.max(0.3, Math.hypot(x - before[0], z - before[2])))
            before = [x, y, z]
          }
        }
        expect(worst.path).toBeGreaterThan(0.95)
        expect(worst.dry).toBeGreaterThan(0.3)
        expect(worst.slope).toBeLessThan(SLOPE)
      }
    })

    it('moves a player who steps down beside a wall clear of it', () => {
      type Box = { x: number; y: number; z: number; w: number; h: number; d: number }
      const { builds, blocked, pushed } = run(code('open-world.md').slice(0, 2), 'builds, blocked, pushed', '?world=city&seed=3') as { builds: (i: number, j: number) => Box[]; blocked: (x: number, z: number, y: number) => boolean; pushed: (x: number, z: number, y: number) => [number, number] }
      const house = builds(0, 0).find((b) => b.h > 5)!
      const [x, z] = [house.x + house.w + 0.1, house.z]
      expect(blocked(x, z, 0.15)).toBe(true)
      expect(blocked(...pushed(x, z, 0.15), 0.15)).toBe(false)
    })

    it('leaves room to walk along every tunnel and bridge of a freeform world', () => {
      type Link = { a: { x: number; y: number; z: number }; l: number; dx: number; dz: number; bow: number }
      type Shape = { field: (x: number, y: number, z: number) => number; link: (i: number, j: number) => Link[]; onLink: (k: Link, x: number, z: number) => { y: number } }
      for (const world of ['caves', 'islands']) for (const seed of [1, 2, 7]) {
        const { field, link, onLink } = run(code('freeform.md').slice(0, 2), 'field, link, onLink', `?world=${world}&seed=${seed}`) as Shape
        for (let i = -3; i < 3; i++) for (let j = -3; j < 3; j++) {
          const links = link(i, j)
          expect(links.length).toBeGreaterThan(0)
          for (const k of links) for (let t = 0; t <= 1; t += 0.05) {
            const side = k.bow * Math.sin(Math.PI * t) ** 2
            const [x, z] = [k.a.x + k.dx * k.l * t - k.dz * side, k.a.z + k.dz * k.l * t + k.dx * side]
            const { y } = onLink(k, x, z)
            expect(field(x, y + 0.9, z)).toBeGreaterThan(0.3)
            expect(field(x, y + 1.45, z)).toBeGreaterThan(0.2)
            expect(field(x, y - 0.6, z)).toBeLessThan(0)
          }
        }
      }
    })

    it('has live ray tracing presets that the address can override', () => {
      const block = code('grid.md').find((b) => b.includes('const LIVE ='))!
      const settings = new Function('Q', `${block.slice(0, block.indexOf('const SCENE_V'))}\nreturn LIVE`)
      const live = (query: string) => settings(new URLSearchParams(query))
      expect(live('')).toBeUndefined()
      expect(live('rays=low').steps).toBe(0)
      expect(live('rays=high').bounces).toBeGreaterThan(live('rays=low').bounces)
      expect(live('rays=medium&keep=12&fog=0')).toEqual({ ...live('rays=medium'), keep: 12, fog: 0 })
      expect(live('rays=medium&bounces=0').bounces).toBe(1)
    })
  })
})
