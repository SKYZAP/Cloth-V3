import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { decodePngRgba } from '../src/main/toolkit3d/png'
import { terrainGenerate, type TerrainMetadata } from '../src/main/toolkit3d/terrain'

describe('toolkit3d terrain_generate', () => {
  let workspace = ''

  beforeAll(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'cloth-terrain-test-'))
  })

  afterAll(async () => {
    if (workspace) await rm(workspace, { recursive: true, force: true })
  })

  it('generates deterministic eroded heightmaps, matching f32 heights, normalized splatmap, and inline preview', async () => {
    const written: string[] = []
    const io = { workspace, writable: true, includeImages: true, onFile: (p: string) => written.push(p) }

    const r1 = await terrainGenerate({ outDir: 'terrain-a', preset: 'alpine', size: 64, seed: 123, erosionSteps: 400, worldSize: 128, heightScale: 40 }, io)
    await terrainGenerate({ outDir: 'terrain-b', preset: 'alpine', size: 64, seed: 123, erosionSteps: 400, worldSize: 128, heightScale: 40 }, io)

    expect(r1.text).toContain('alpine')
    expect(r1.images).toHaveLength(1)
    expect(r1.images[0].data.startsWith('iVBORw0KGgo')).toBe(true)
    expect(written.length).toBe(12)

    const h1 = await readFile(join(workspace, 'terrain-a/heights.f32'))
    const h2 = await readFile(join(workspace, 'terrain-b/heights.f32'))
    expect(h1.equals(h2)).toBe(true)
    expect(h1.byteLength).toBe(64 * 64 * 4)

    const floats = new Float32Array(h1.buffer, h1.byteOffset, h1.byteLength / 4)
    let min = Infinity
    let max = -Infinity
    for (const v of floats) {
      if (v < min) min = v
      if (v > max) max = v
    }
    expect(min).toBeCloseTo(0, 3)
    expect(max).toBeCloseTo(40, 3)

    const meta = JSON.parse(await readFile(join(workspace, 'terrain-a/terrain.json'), 'utf8')) as TerrainMetadata
    expect(meta.size).toBe(64)
    expect(meta.heightScale).toBe(40)

    const splat = decodePngRgba(await readFile(join(workspace, 'terrain-a/splatmap.png')))
    expect(splat.width).toBe(64)
    expect(splat.height).toBe(64)
    for (let i = 0; i < 64 * 64; i++) {
      const o = i * 4
      const sum = splat.data[o] + splat.data[o + 1] + splat.data[o + 2] + splat.data[o + 3]
      expect(sum).toBeGreaterThanOrEqual(253)
      expect(sum).toBeLessThanOrEqual(257)
    }

    const hm16 = await readFile(join(workspace, 'terrain-a/heightmap.png'))
    expect(hm16.readUInt8(24)).toBe(16)
    expect(hm16.readUInt8(25)).toBe(0)
  })

  it('rejects read-only writes and path traversal', async () => {
    await expect(terrainGenerate({ outDir: 'ro', size: 64 }, { workspace, writable: false, includeImages: false })).rejects.toThrow(/read-only/i)
    await expect(terrainGenerate({ outDir: '../escape', size: 64 }, { workspace, writable: true, includeImages: false })).rejects.toThrow()
  })
})
