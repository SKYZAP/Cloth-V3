import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lightBake, reflectionCapture, type BakeInfo } from '../src/main/toolkit3d/bake'
import { createIo, gltfInspect } from '../src/main/toolkit3d/gltf'
import { decodeHdr, encodeHdr } from '../src/main/toolkit3d/hdr'
import { levelLayout, type LevelInfo } from '../src/main/toolkit3d/level'
import { buildPlan, planBoxes } from '../src/main/toolkit3d/level-plan'

const json = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, 'utf8')) as T

describe('level layout and light baking', () => {
  let workspace = ''
  const io = () => ({ workspace, writable: true, includeImages: true })

  beforeAll(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'cloth-level-test-'))
  })

  afterAll(async () => {
    if (workspace) await rm(workspace, { recursive: true, force: true })
  })

  it('cuts doorways and windows out of walls and leaves a low wall without a lintel', () => {
    const plan = buildPlan({
      rooms: [{ x: 0, z: 0, width: 4, depth: 4 }, { x: 4, z: 0, width: 4, depth: 4 }],
      walls: [{ from: [2, 0], to: [2, 4], height: 1 }],
      openings: [{ at: [4, 2], width: 1, height: 2.1 }, { at: [2, 2], width: 1 }, { at: [8, 2], width: 1, sill: 0.9, height: 2 }]
    })
    const blocked = (x: number, y: number, z: number): boolean => planBoxes(plan).some((b) => [x, y, z].every((v, i) => v > b.min[i] && v < b.max[i]))
    expect(blocked(4, 1, 2)).toBe(false)
    expect(blocked(4, 2.4, 2)).toBe(true)
    expect(blocked(4, 1, 0.8)).toBe(true)
    expect(blocked(2, 0.5, 2)).toBe(false)
    expect(blocked(2, 2.4, 2)).toBe(false)
    expect(blocked(2, 0.5, 0.8)).toBe(true)
    expect(blocked(8, 0.5, 2)).toBe(true)
    expect(blocked(8, 1.5, 2)).toBe(false)
  })

  it('refuses diagonal walls and openings with no wall', () => {
    const rooms = [{ x: 0, z: 0, width: 4, depth: 4 }]
    expect(() => buildPlan({ rooms, walls: [{ from: [0, 0], to: [3, 3] }] })).toThrow('diagonal')
    expect(() => buildPlan({ rooms, openings: [{ at: [2, 2] }] })).toThrow('No wall')
  })

  it('generates floors where every open spot can be reached', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const p = buildPlan({ generate: { width: 15, depth: 15, seed, openness: 0.2 } })
      const walkable = (i: number): boolean => p.spans[p.codes[i]].every(([a]) => a >= 2)
      const start = p.codes.findIndex((_, i) => walkable(i))
      const seen = new Set([start])
      const queue = [start]
      while (queue.length) {
        const i = queue.pop()!
        for (const o of [i - 1, i + 1, i - p.nx, i + p.nx]) {
          if (o < 0 || o >= p.codes.length || seen.has(o) || !walkable(o)) continue
          seen.add(o)
          queue.push(o)
        }
      }
      expect(seen.size, `seed ${seed}`).toBe([...p.codes].filter((_, i) => walkable(i)).length)
    }
  })

  it('keeps HDR colours through encoding', () => {
    const rgb = Float32Array.from({ length: 40 * 3 * 3 }, (_, i) => (i % 7) * 0.31 * 10 ** ((i % 5) - 2))
    const back = decodeHdr(encodeHdr(40, 3, rgb))
    expect([back.width, back.height]).toEqual([40, 3])
    for (let i = 0; i < rgb.length; i += 3) {
      const top = Math.max(rgb[i], rgb[i + 1], rgb[i + 2])
      for (let c = 0; c < 3; c++) expect(Math.abs(back.rgb[i + c] - rgb[i + c])).toBeLessThanOrEqual(top / 100)
    }
  })

  it('bakes light that walls block, doorways pass and closed rooms conserve', async () => {
    const lit = { width: 4, depth: 4 }
    const res = await levelLayout(
      {
        outDir: 'rooms',
        rooms: [{ x: 0, z: 0, ...lit }, { x: 4, z: 0, ...lit }, { x: 8, z: 0, ...lit }],
        openings: [{ at: [4, 2], width: 1, height: 2.1 }],
        colors: { wall: '#bcbcbc', floor: '#bcbcbc', ceiling: '#bcbcbc' },
        baseboard: 0,
        lights: { at: [[2, 2]], size: [1, 1], strength: 10, color: '#ffffff' },
        spawn: [1, 1]
      },
      io()
    )
    expect(res.text).toContain('1 light')
    const level = await json<LevelInfo>(join(workspace, 'rooms/level.json'))
    expect(level.lights).toHaveLength(1)

    const baked = await lightBake({ path: 'rooms/level.glb', outDir: 'baked', texel: 0.2, quality: 'normal' }, io())
    expect(baked.images).toHaveLength(1)
    const info = await json<BakeInfo>(join(workspace, 'baked/bake.json'))
    const map = decodeHdr(await readFile(join(workspace, 'baked/lightmap.hdr')))
    expect([map.width, map.height]).toEqual(info.size)

    const { createIo } = await import('../src/main/toolkit3d/gltf')
    const { readScene, faceNormal } = await import('../src/main/toolkit3d/bake-scene')
    const tri = readScene(await createIo().readBinary(new Uint8Array(await readFile(join(workspace, 'baked/scene.glb')))))
    const uv = tri.uv1!
    const room = [0, 0, 0].map(() => ({ light: 0, area: 0, floor: 0, floorArea: 0 }))
    for (let t = 0; t < tri.count; t++) {
      if (tri.group[t]) continue
      const p = [0, 1, 2].map((k) => [0, 1, 2].map((c) => tri.position[t * 9 + k * 3 + c]))
      const [e, f] = [p[1].map((v, i) => v - p[0][i]), p[2].map((v, i) => v - p[0][i])]
      const area = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2
      const n = faceNormal(tri.position, t)
      const steps = 12
      for (let i = 0; i < steps; i++) {
        for (let j = 0; j < steps - i; j++) {
          const [a, b] = [(i + 1 / 3) / steps, (j + 1 / 3) / steps]
          const at = (k: number): number => uv[t * 6 + k] * (1 - a - b) + uv[t * 6 + 2 + k] * a + uv[t * 6 + 4 + k] * b
          const x = p[0][0] + e[0] * a + f[0] * b + n[0] * 0.15
          const px = Math.min(map.height - 1, Math.floor(at(1) * map.height)) * map.width + Math.min(map.width - 1, Math.floor(at(0) * map.width))
          const weight = area / ((steps * (steps + 1)) / 2)
          const r = room[x < 4 ? 0 : x < 8 ? 1 : 2]
          r.light += map.rgb[px * 3] * weight
          r.area += weight
          if (n[1] > 0.9) {
            r.floor += map.rgb[px * 3] * weight
            r.floorArea += weight
          }
        }
      }
    }
    expect(room[2].light / room[2].area).toBeLessThan(1e-4)
    expect(room[1].light / room[1].area).toBeGreaterThan(0.02)
    expect(room[0].floor / room[0].floorArea).toBeGreaterThan(5 * (room[1].floor / room[1].floorArea))
    const albedo = tri.albedo[0]
    const emitted = 10 * Math.PI
    const absorbed = (room[0].light + room[1].light) * (1 - albedo)
    expect(absorbed / emitted).toBeGreaterThan(0.93)
    expect(absorbed / emitted).toBeLessThan(1.07)

    const probes = await reflectionCapture({ dir: 'baked', count: 3, size: 32 }, io())
    expect(probes.text).toContain('reflection probe')
    const after = await json<BakeInfo>(join(workspace, 'baked/bake.json'))
    expect(after.probes.length).toBeGreaterThan(1)
    const inLit = after.probes.findIndex((p) => p.at[0] < 4)
    const view = decodeHdr(await readFile(join(workspace, 'baked', after.probes[inLit].file)))
    const brightest = view.rgb.indexOf(view.rgb.reduce((a, b) => Math.max(a, b)))
    expect(view.rgb[brightest]).toBeGreaterThan(8)
    expect(Math.floor(brightest / 3 / view.width)).toBeLessThan(view.height / 2)
  }, 60_000)

  it('places props against the surface they belong to and bakes flicker lights apart', async () => {
    const res = await levelLayout({ outDir: 'office', generate: { width: 9, depth: 9, seed: 3 }, lights: { flicker: 0.5 }, props: [{ path: 'rooms/level.glb', on: 'corner', max: 1 }] }, io())
    expect(res.text).toContain("in group 'flicker'")
    expect((await gltfInspect('office/level.glb', workspace)).text).toContain('panel-flicker')
    const baked = await lightBake({ path: 'office/level.glb', outDir: 'office-baked', texel: 0.4, quality: 'draft' }, io())
    expect(baked.text).toContain("lightmap-flicker.hdr")
    expect(baked.text).toContain("level.setGroup('flicker'")
  }, 60_000)

  it('puts lamps and props exactly where asked and merges repeated props in the bake', async () => {
    const rooms = [{ x: 0, z: 0, width: 9, depth: 6 }]
    await levelLayout({ outDir: 'crate', rooms: [{ x: 0, z: 0, width: 2, depth: 2 }], height: 0.5, lights: { at: [] } }, io())
    await levelLayout({ outDir: 'exact', rooms, lights: { at: [[2, 2]], flickerAt: [[6, 4]] }, props: [{ path: 'crate/level.glb', on: 'floor', at: [[2, 4], [4, 4], [7, 2]] }] }, io())
    const level = await json<LevelInfo>(join(workspace, 'exact/level.json'))
    expect(level.lights.map((l) => [l.center[0], l.center[2], l.group])).toEqual([[2, 2, 'steady'], [6, 4, 'flicker']])
    await expect(levelLayout({ outDir: 'bad', rooms, lights: { flickerAt: [[20, 4]] } }, io())).rejects.toThrow('does not fit')
    await lightBake({ path: 'exact/level.glb', outDir: 'exact-baked', texel: 0.4, quality: 'draft' }, io())
    const draws = async (path: string): Promise<number> => (await createIo().readBinary(new Uint8Array(await readFile(join(workspace, path))))).getRoot().listNodes().filter((n) => n.getMesh()).length
    expect(await draws('exact-baked/scene.glb')).toBeLessThan(await draws('exact/level.glb'))
  }, 60_000)

  it('explains a scene without lamps and stops when cancelled', async () => {
    await levelLayout({ outDir: 'dark', rooms: [{ x: 0, z: 0, width: 3, depth: 3 }], lights: { at: [] } }, io())
    await expect(lightBake({ path: 'dark/level.glb', outDir: 'x' }, io())).rejects.toThrow('gives off light')
    await expect(lightBake({ path: 'office/level.glb', outDir: 'x', quality: 'high' }, { ...io(), signal: AbortSignal.abort() })).rejects.toThrow('aborted')
  })
})
