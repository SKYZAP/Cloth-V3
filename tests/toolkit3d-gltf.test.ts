import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ScultaManager } from '../src/main/agent/sculta'
import { gltfInspect, gltfOptimize } from '../src/main/toolkit3d/gltf'

describe('toolkit3d glTF inspect and optimize', () => {
  const manager = new ScultaManager()
  let workspace = ''

  beforeAll(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'cloth-gltf-test-'))
    await manager.eval(
      'gltf-test',
      {
        code: `
a = box(2, 1, 1, at=(-1.5, 0, 0.5)) | bevel(vertical, 0.15, segs=3) | mat("steel", color=(0.7, 0.72, 0.75), metallic=0.85, roughness=0.3)
b = cyl(0.5, 1.2, segs=32, at=(1.5, 0, 0.6)) | mat("brass", color=(0.8, 0.65, 0.25), metallic=0.9, roughness=0.25)
`,
        out: ['raw.glb'],
        scene: true
      },
      { workspace, writable: true, includeImages: false }
    )
  })

  afterAll(async () => {
    manager.releaseAll()
    if (workspace) await rm(workspace, { recursive: true, force: true })
  })

  it('inspects geometry stats and optimizes a Sculta-exported GLB', async () => {
    const info = await gltfInspect('raw.glb', workspace)
    expect(info.text).toContain('meshes=2')
    expect(info.text).toContain('triangles=')
    expect(info.text).toContain('steel')
    expect(info.text).toContain('brass')

    const opt = await gltfOptimize(
      { path: 'raw.glb', outPath: 'opt.glb', maxTextureSize: 512, quantize: true, weld: true },
      { workspace, writable: true, includeImages: false }
    )
    expect(opt.text).toContain('OK optimized')
    const outStat = await stat(join(workspace, 'opt.glb'))
    expect(outStat.size).toBeGreaterThan(100)
    const buf = await readFile(join(workspace, 'opt.glb'))
    expect(buf.readUInt32LE(0)).toBe(0x46546c67)

    const optInfo = await gltfInspect('opt.glb', workspace)
    expect(optInfo.text).toContain('meshes=2')
    expect(optInfo.text).not.toContain('32767')
    const rawSize = /size=\(([-\d.]+), ([-\d.]+), ([-\d.]+)\) m/.exec(info.text)
    const optSize = /size=\(([-\d.]+), ([-\d.]+), ([-\d.]+)\) m/.exec(optInfo.text)
    expect(rawSize).not.toBeNull()
    expect(optSize).not.toBeNull()
    for (let i = 1; i <= 3; i++) {
      expect(Number(optSize![i])).toBeCloseTo(Number(rawSize![i]), 1)
    }
  })
})
