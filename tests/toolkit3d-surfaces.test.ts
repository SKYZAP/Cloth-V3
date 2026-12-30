import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { audioSynth } from '../src/main/toolkit3d/audio'
import { readScene } from '../src/main/toolkit3d/bake-scene'
import { decalPlace } from '../src/main/toolkit3d/decals'
import { createIo } from '../src/main/toolkit3d/gltf'
import { levelLayout } from '../src/main/toolkit3d/level'
import { alreadyTiles, pbrBake } from '../src/main/toolkit3d/pbr'
import { decodePngRgba, encodePngRgba } from '../src/main/toolkit3d/png'
import { readDescription, TEXTURE_KINDS, textureGenerate } from '../src/main/toolkit3d/texture-gen'

describe('generated surfaces, decals and image input', () => {
  let workspace = ''
  const io = (more = {}) => ({ workspace, writable: true, includeImages: true, ...more })
  const image = async (path: string) => decodePngRgba(await readFile(join(workspace, path)))
  const solid = (size: number, at: (x: number, y: number) => number[]): Buffer => {
    const px = new Uint8Array(size * size * 4)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) px.set([...at(x, y), 255].slice(0, 4), (y * size + x) * 4)
    return encodePngRgba(size, size, px)
  }

  beforeAll(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'cloth-surfaces-test-'))
  })

  afterAll(async () => {
    if (workspace) await rm(workspace, { recursive: true, force: true })
  })

  it('reads kind, motif, colors and wear from a description', () => {
    expect(readDescription('Worn celadon wallpaper with a fan motif')).toEqual({ kind: 'wallpaper', motif: 'fan', colors: ['celadon'], wear: 0.7 })
    expect(readDescription('stained acoustic ceiling tiles').kind).toBe('ceiling_tile')
    expect(readDescription('something nice').kind).toBeUndefined()
    expect(readDescription('worn steel wall panels').kind).toBe('metal_panel')
    expect(readDescription('diamond plate floor').kind).toBe('floor_plate')
    expect(readDescription('rusty steel beam').kind).toBe('metal_beam')
    expect(readDescription('side of a shipping container').kind).toBe('corrugated_metal')
    expect(readDescription('ceiling tiles in a metal grid').kind).toBe('ceiling_tile')
  })

  it('makes every kind tile without a seam and gives it relief', async () => {
    for (const kind of TEXTURE_KINDS) {
      const res = await textureGenerate({ outDir: `t/${kind}`, kind, size: 128 }, io())
      expect(res.images).toHaveLength(1)
      const albedo = await image(`t/${kind}/albedo.png`)
      expect(alreadyTiles(albedo.data, 128, 128), kind).toBe(true)
      const height = await image(`t/${kind}/height.png`)
      expect(new Set(height.data.filter((_, i) => i % 4 === 0)).size, kind).toBeGreaterThan(10)
      expect(JSON.parse(await readFile(join(workspace, `t/${kind}/texture.json`), 'utf8')).metres).toBeGreaterThan(0)
    }
    await expect(textureGenerate({ outDir: 't/x', description: 'something nice' }, io())).rejects.toThrow('wallpaper')
  })

  it('marks bare metal in the ORM map for metal kinds only', async () => {
    const metalness = async (kind: (typeof TEXTURE_KINDS)[number], wear: number) => {
      await textureGenerate({ outDir: `m/${kind}`, kind, size: 128, wear }, io())
      return Math.max(...(await image(`m/${kind}/orm.png`)).data.filter((_, i) => i % 4 === 2))
    }
    for (const kind of ['metal_panel', 'floor_plate', 'metal_beam', 'corrugated_metal'] as const) expect(await metalness(kind, 0.8), kind).toBeGreaterThan(60)
    expect(await metalness('metal_panel', 0)).toBe(0)
    expect(await metalness('concrete', 0.8)).toBe(0)
  })

  it('pbr_bake takes relief from a separate height image and leaves tiling images alone', async () => {
    await writeFile(join(workspace, 'flat.png'), solid(64, () => [120, 90, 60]))
    await writeFile(join(workspace, 'bump.png'), solid(64, (x) => Array<number>(3).fill(Math.round(127 + 120 * Math.sin((x / 64) * Math.PI * 4)))))
    const plain = await pbrBake({ source: 'flat.png', outDir: 'plain' }, io())
    expect(plain.text).toContain('already tiles')
    const steep = async (dir: string) => (await image(`${dir}/normal.png`)).data.filter((v, i) => i % 4 === 0 && Math.abs(v - 128) > 10).length
    expect(await steep('plain')).toBe(0)
    await pbrBake({ source: 'flat.png', height: 'bump.png', outDir: 'bumped' }, io())
    expect(await steep('bumped')).toBeGreaterThan(1000)
    await writeFile(join(workspace, 'ramp.png'), solid(64, (x) => [x * 4, x * 4, x * 4]))
    expect((await pbrBake({ source: 'ramp.png', outDir: 'ramp' }, io())).text).toContain('seamless=true')
  })

  it('normal maps point up on the upper side of a bump, as glTF and Three.js expect', async () => {
    await writeFile(join(workspace, 'dome.png'), solid(64, (x, y) => Array<number>(3).fill(Math.round(255 * Math.max(0, 1 - Math.hypot(x - 32, y - 32) / 30)))))
    await pbrBake({ source: 'dome.png', height: 'dome.png', outDir: 'dome', seamless: false }, io())
    const normal = await image('dome/normal.png')
    const at = (x: number, y: number, c: number) => normal.data[(y * 64 + x) * 4 + c]
    expect(at(32, 16, 1)).toBeGreaterThan(140)
    expect(at(32, 48, 1)).toBeLessThan(116)
    expect(at(48, 32, 0)).toBeGreaterThan(140)
    expect(at(16, 32, 0)).toBeLessThan(116)
  })

  it('pbr_bake draws SVG at the asked size, and explains when it cannot', async () => {
    await writeFile(join(workspace, 'a.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>')
    const asked: number[] = []
    const rasterizeSvg = async (_svg: string, size: number) => {
      asked.push(size)
      return solid(size, () => [200, 40, 40])
    }
    await pbrBake({ source: 'a.svg', outDir: 'svg', size: 128 }, io({ rasterizeSvg }))
    expect(asked).toEqual([128])
    expect((await image('svg/albedo.png')).width).toBe(128)
    await expect(pbrBake({ source: 'a.svg', outDir: 'svg2' }, io())).rejects.toThrow('inside the Cloth app')
  })

  it('places decals on the surface nearest to a point and scatters the rest', async () => {
    await levelLayout({ outDir: 'room', rooms: [{ x: 0, z: 0, width: 4, depth: 4 }], baseboard: 0 }, io())
    const res = await decalPlace(
      { path: 'room/level.glb', outPath: 'room/marked.glb', decals: [{ kind: 'stain', at: [2, 1.5, 0.3], size: [0.5, 0.5] }, { kind: 'grime', count: 5 }, { kind: 'image', image: 'bump.png', at: [0.1, 0.02, 2], size: [0.4, 0.4] }] },
      io()
    )
    expect(res.text).toContain('stain on the wall, at 2.00, 1.50, 0.10')
    expect(res.text).toContain('5 × grime on the floor')
    const tri = readScene(await createIo().readBinary(new Uint8Array(await readFile(join(workspace, 'room/marked.glb')))))
    const marks = tri.parts.filter((p) => p.prim.getMaterial()?.getName().startsWith('decal-'))
    expect(marks.length).toBeGreaterThanOrEqual(3)
    expect(marks.every((p) => !p.blocks)).toBe(true)
    const stain = marks[0]
    for (let i = stain.first * 9; i < (stain.first + stain.count) * 9; i += 3) {
      expect(tri.position[i]).toBeGreaterThan(1.74)
      expect(tri.position[i]).toBeLessThan(2.26)
      expect(tri.position[i + 2]).toBeCloseTo(0.102, 2)
    }
    await decalPlace({ path: 'room/level.glb', outPath: 'room/wet.glb', decals: [{ kind: 'puddle', at: [2, 0, 2] }] }, io())
    const wet = await createIo().readBinary(new Uint8Array(await readFile(join(workspace, 'room/wet.glb'))))
    expect(wet.getRoot().listMaterials().find((m) => m.getName().includes('puddle'))?.getRoughnessFactor()).toBeLessThan(0.2)
    await expect(decalPlace({ path: 'room/level.glb', outPath: 'x.glb', decals: [{ kind: 'stain', at: [2, 1.3, 30] }] }, io())).rejects.toThrow('from the nearest surface')
    await expect(decalPlace({ path: 'room/level.glb', outPath: 'x.glb', decals: [{ kind: 'sign' }] }, io())).rejects.toThrow('needs text')
  })

  it('synthesizes a fluorescent buzz with mains harmonics that the plain hum lacks', async () => {
    const power = async (preset: 'fluorescent' | 'hum', hz: number): Promise<number> => {
      await audioSynth({ outPath: `${preset}.wav`, preset, duration: 1, reverb: 0 }, io())
      const wav = await readFile(join(workspace, `${preset}.wav`))
      const n = Math.min(44100, (wav.length - 44) / 2)
      let [re, im, all] = [0, 0, 0]
      for (let i = 0; i < n; i++) {
        const v = wav.readInt16LE(44 + i * 2) / 32768
        re += v * Math.cos((2 * Math.PI * hz * i) / 44100)
        im += v * Math.sin((2 * Math.PI * hz * i) / 44100)
        all += v * v
      }
      return (re * re + im * im) / (n * all)
    }
    expect(await power('fluorescent', 840)).toBeGreaterThan(20 * (await power('hum', 840)))
  })
})
