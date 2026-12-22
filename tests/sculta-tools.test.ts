import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ScultaManager } from '../src/main/agent/sculta'
import { BUILTIN_NAMES, describeBuiltins } from '../src/main/agent/tools'
import { BUILTIN_SKILLS } from '../src/main/skills/builtin'

describe('Sculta native 3D modeling tools', () => {
  const manager = new ScultaManager()
  let workspace = ''

  beforeAll(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'cloth-sculta-test-'))
  })

  afterAll(async () => {
    manager.releaseAll()
    if (workspace) await rm(workspace, { recursive: true, force: true })
  })

  it('registers all 3D toolkit tools under the modeling group and ships the 3d-modeling and 3d-game-toolkit skills', () => {
    const builtins = describeBuiltins()
    const modeling = builtins.filter((t) => t.group === 'modeling').map((t) => t.name)
    expect(modeling).toEqual([
      'sculta_eval',
      'sculta_inspect',
      'sculta_tx',
      'sculta_export',
      'terrain_generate',
      'pbr_bake',
      'audio_synth',
      'polyhaven_search',
      'polyhaven_download',
      'gltf_inspect',
      'gltf_optimize',
      'gen3d_from_image',
      'gen_audio_ai',
      'texture_generate',
      'level_layout',
      'decal_place',
      'light_bake',
      'reflection_capture'
    ])
    for (const name of modeling) expect(BUILTIN_NAMES).toContain(name)

    const skill = BUILTIN_SKILLS.find((s) => s.name === '3d-modeling')
    expect(skill).toBeDefined()
    expect(skill!.body).toContain('sculta_eval')
    expect(skill!.body).toContain('sculta_export')

    const gameSkill = BUILTIN_SKILLS.find((s) => s.name === '3d-game-toolkit')
    expect(gameSkill).toBeDefined()
    expect(gameSkill!.body).toContain('terrain_generate')
    expect(gameSkill!.body).toContain('gltf_optimize')
    expect(gameSkill!.body).toContain('audio_synth')
  })

  it('evaluates watertight geometry, persists state across calls, and exports GLB/STEP/SVG/PNG with inline vision image', async () => {
    const written: string[] = []
    const io = {
      workspace,
      writable: true,
      includeImages: true,
      onFile: (abs: string) => written.push(abs)
    }

    const r1 = await manager.eval(
      'chat-1',
      {
        code: `
units("mm")
w = 40
d = 20
h = 4
flange = box(w, d, h, z0=0)
  | bevel(vertical, 2, segs=3)
  | cut(cyl(5, 10))
  | cut(cyl(2.2, 10), at=[(-14,-5,0), (-14,5,0), (14,-5,0), (14,5,0)])
  | mat("brushed_steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
`,
        out: ['out/flange.png', 'out/flange.glb', 'out/flange.step', 'out/flange.svg']
      },
      io
    )

    expect(r1.text).toContain('WT=ok')
    expect(r1.text).toContain('NM=0')
    expect(r1.images).toHaveLength(1)
    expect(r1.images[0].mimeType).toBe('image/png')
    expect(r1.images[0].data.startsWith('iVBORw0KGgo')).toBe(true)
    expect(written).toHaveLength(4)

    for (const rel of ['out/flange.png', 'out/flange.glb', 'out/flange.step', 'out/flange.svg']) {
      const s = await stat(join(workspace, rel))
      expect(s.size).toBeGreaterThan(100)
    }
    const svg = await readFile(join(workspace, 'out/flange.svg'), 'utf8')
    expect(svg).toContain('<svg')

    const r2 = await manager.eval(
      'chat-1',
      {
        code: `cap = box(w, 20, 2, z0=4.2) | mat("dark", color=(0.2, 0.2, 0.25))`
      },
      io
    )
    expect(r2.text).toContain('cap')

    const partInfo = await manager.inspect('chat-1', { part: 'flange' })
    expect(partInfo.text).toContain('flange')
    const lintInfo = await manager.inspect('chat-1', { lint: true })
    expect(lintInfo.text.length).toBeGreaterThan(0)

    const exp = await manager.export(
      'chat-1',
      { paths: ['out/assembly.glb', 'out/assembly.png'], scene: true, view: 'iso', size: 256 },
      { ...io, includeImages: false }
    )
    expect(exp.text).toContain('parts=2')
    expect(exp.images).toHaveLength(0)

    const ck = await manager.tx('chat-1', { action: 'checkpoint', tag: 'v1' })
    expect(ck.text).toContain('v1')
    await manager.eval('chat-1', { code: `extra = sphere(5, at=(30, 0, 5))` }, io)
    const rb = await manager.tx('chat-1', { action: 'rollback', tag: 'v1' })
    expect(rb.text.toLowerCase()).toContain('rolled back')
    const afterRb = await manager.inspect('chat-1', {})
    expect(afterRb.text).not.toContain('extra')
  })

  it('fetches core spec and topic docs, blocks path traversal, and allows in-memory PNG preview in read-only mode', async () => {
    const coreSpec = await manager.inspect('chat-ro', { spec: true })
    expect(coreSpec.text).toContain('box(')

    const deformSpec = await manager.inspect('chat-ro', { topic: 'deform' })
    expect(deformSpec.text).toContain('solidify')

    const roIo = { workspace, writable: false, includeImages: true }
    const preview = await manager.eval('chat-ro', { code: `cube = box(2, 2, 2)`, out: ['preview.png'] }, roIo)
    expect(preview.text).toContain('in-memory preview')
    expect(preview.images).toHaveLength(1)

    await expect(manager.export('chat-ro', { path: 'cube.glb' }, roIo)).rejects.toThrow(/read-only/i)
    await expect(manager.export('chat-ro', { path: '../escape.glb' }, { workspace, writable: true, includeImages: false })).rejects.toThrow()
  })

  it('validates every starter recipe embedded in the built-in 3d-modeling skill', async () => {
    const skill = BUILTIN_SKILLS.find((s) => s.name === '3d-modeling')!
    const blocks = [...skill.body.matchAll(/```sculta\r?\n([\s\S]*?)```/g)].map((m) => m[1])
    expect(blocks.length).toBeGreaterThanOrEqual(3)

    for (let i = 0; i < blocks.length; i++) {
      const key = `recipe-${i}`
      const res = await manager.eval(key, { code: blocks[i], strict: true }, { workspace, writable: true, includeImages: false })
      expect(res.text).toContain('WT=ok')
      expect(res.text).toContain('NM=0')
      manager.release(key)
    }
  })
})
