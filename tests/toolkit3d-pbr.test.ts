import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pbrBake } from '../src/main/toolkit3d/pbr'
import { decodePngRgba, encodePngRgba } from '../src/main/toolkit3d/png'

describe('toolkit3d pbr_bake', () => {
  let workspace = ''

  beforeAll(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'cloth-pbr-test-'))
    const size = 64
    const rgba = new Uint8Array(size * size * 4)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const o = (y * size + x) * 4
        const v = Math.floor(((x + y) / (size * 2)) * 220 + 20)
        rgba[o] = v
        rgba[o + 1] = Math.min(255, v + 12)
        rgba[o + 2] = Math.max(0, v - 18)
        rgba[o + 3] = 255
      }
    }
    await writeFile(join(workspace, 'source.png'), encodePngRgba(size, size, rgba))
  })

  afterAll(async () => {
    if (workspace) await rm(workspace, { recursive: true, force: true })
  })

  it('bakes seamless albedo, unit-length normals, ORM channels, and contact-sheet preview', async () => {
    const res = await pbrBake(
      { source: 'source.png', outDir: 'mat', seamless: true, normalStrength: 3, roughnessMin: 0.2, roughnessMax: 0.8, metallic: 0.5 },
      { workspace, writable: true, includeImages: true }
    )
    expect(res.text).toContain('orm.png')
    expect(res.images).toHaveLength(1)

    const albedo = decodePngRgba(await readFile(join(workspace, 'mat/albedo.png')))
    let edgeDiff = 0
    for (let y = 0; y < albedo.height; y++) {
      const l = (y * albedo.width) * 4
      const r = (y * albedo.width + albedo.width - 1) * 4
      edgeDiff += Math.abs(albedo.data[l] - albedo.data[r])
    }
    expect(edgeDiff / albedo.height).toBeLessThan(12)

    const normal = decodePngRgba(await readFile(join(workspace, 'mat/normal.png')))
    for (let i = 0; i < normal.width * normal.height; i += 17) {
      const o = i * 4
      const nx = (normal.data[o] / 255) * 2 - 1
      const ny = (normal.data[o + 1] / 255) * 2 - 1
      const nz = (normal.data[o + 2] / 255) * 2 - 1
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 1)
    }

    const ao = decodePngRgba(await readFile(join(workspace, 'mat/ao.png')))
    const rough = decodePngRgba(await readFile(join(workspace, 'mat/roughness.png')))
    const orm = decodePngRgba(await readFile(join(workspace, 'mat/orm.png')))
    for (let i = 0; i < orm.width * orm.height; i += 13) {
      const o = i * 4
      expect(orm.data[o]).toBe(ao.data[o])
      expect(orm.data[o + 1]).toBe(rough.data[o])
      expect(orm.data[o + 2]).toBe(128)
    }
  })
})
