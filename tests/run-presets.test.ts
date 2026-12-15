import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createServices } from '../src/main/services'
import { buildCommand, RunService } from '../src/main/run/run'
import { BUILTIN_ORDER, BUILTIN_SPECS, loadBuiltinPreset, parseLlamaPresetIni, PINNED_BUILTINS, presetFilePath } from '../src/main/run/presets'

const cleanup: (() => void)[] = []
afterEach(() => {
  while (cleanup.length) cleanup.pop()!()
})

function tmp(prefix = 'cloth-presets-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function makeRuns(overrides: Partial<ConstructorParameters<typeof RunService>[2]> = {}) {
  const dataDir = tmp()
  const home = tmp('cloth-home-')
  const s = createServices({
    dataDir,
    secrets: { encrypt: (v) => Buffer.from(v), decrypt: (b) => b.toString() },
    emit: () => {},
    watchConfig: false
  })
  cleanup.push(() => s.ctx.db.close())
  const runs = new RunService(s.ctx, s.providers, { home, env: {}, ...overrides })
  return { runs, s, dataDir, home }
}

describe('Packaged llama.cpp presets (Bonsai 2 27B, Bonsai 2.5 27B, Qwen 4 35B)', () => {
  it('packages all 4 .ini files under resources/llama-presets and parses them cleanly', () => {
    for (const id of BUILTIN_ORDER) {
      const spec = BUILTIN_SPECS[id]
      const file = presetFilePath(spec.presetFile)
      expect(file, `missing preset file ${spec.presetFile}`).toBeTruthy()
      expect(existsSync(file!)).toBe(true)
      const loaded = loadBuiltinPreset(id)
      expect(loaded.iniPath).toBe(file)
      expect(loaded.config.modelPath).toBeNull()
      expect(loaded.config.parallel).toBe(1)
      expect(loaded.config.kvQuant).toBe('q8_0')
      expect(loaded.config.cacheReuse).toBe(256)
      expect(loaded.config.sampling.minP).toBe(0)
      expect(loaded.config.sampling.temp).toBe(1)
      expect(loaded.config.sampling.topP).toBe(0.95)
      expect(loaded.config.sampling.topK).toBe(20)
    }

    const combined = presetFilePath('cloth-defaults.ini')
    expect(combined).toBeTruthy()
    const sections = parseLlamaPresetIni(readFileSync(combined!, 'utf8'))
    expect(Object.keys(sections)).toEqual(expect.arrayContaining(['bonsai-2-27b', 'bonsai-2.5-27b', 'qwen4-35b-a3b']))
    expect(sections['bonsai-2.5-27b']['spec-type']).toBe('draft-mtp')
    expect(sections['qwen4-35b-a3b']['lazy-mode']).toBe('on')
    expect(sections['qwen4-35b-a3b']['override-tensor']).toBe('per_layer_token_embd=CPU')
  })

  it('pins PrismML Bonsai 2 & Bonsai 2.5 in runs.list() and exposes Qwen 4 35B as a Featured Lemonade model', () => {
    const { runs } = makeRuns()
    const all = runs.list()
    expect(all.map((r) => r.builtin)).toEqual(expect.arrayContaining(PINNED_BUILTINS))
    expect(all.some((r) => r.builtin === 'qwen4-35b-a3b')).toBe(false)
    // Models are downloadable only (not packaged on disk)
    for (const r of all) expect(r.modelPath).toBeNull()

    const b2 = all.find((r) => r.builtin === 'bonsai-2-27b')!
    const b2Cmd = buildCommand({ ...b2, modelPath: '/m/Ternary-Bonsai-2-27B-PTQ1_0.gguf' }, '/bin/llama-server')
    expect(b2Cmd.args.join(' ')).toContain('-np 1 -ctk q8_0 -ctv q8_0 --cache-reuse 256')
    expect(b2Cmd.args.join(' ')).toContain('--min-p 0')
    expect(b2Cmd.args).toContain('--reasoning-preserve')

    const b25 = all.find((r) => r.builtin === 'bonsai-2.5-27b')!
    const b25Mtp = buildCommand({ ...b25, modelPath: '/m/Ternary-Bonsai-2.5-27B-PTQ1_0-mtp.gguf' }, '/bin/llama-server')
    expect(b25Mtp.args.join(' ')).toContain('--spec-type draft-mtp')
    expect(b25Mtp.args.join(' ')).toContain('--spec-draft-sampling probabilistic')

    // If an older non-MTP Bonsai 2.5 file is loaded, MTP flags are stripped cleanly so llama-server won't crash.
    const b25Plain = buildCommand({ ...b25, modelPath: '/m/Ternary-Bonsai-2.5-27B-PQ2_0.gguf' }, '/bin/llama-server')
    expect(b25Plain.args).not.toContain('--spec-type')
    expect(b25Plain.args).not.toContain('draft-mtp')

    // Featured list exposes Bonsai 2.5 & Bonsai 2 (prism, pinned) + Qwen 4 35B (lemonade, featured with tuned args).
    const featured = runs.featuredModels()
    expect(featured.map((f) => [f.id, f.backend, f.pinned])).toEqual([
      ['bonsai-2.5-27b', 'prism', true],
      ['bonsai-2-27b', 'prism', true],
      ['qwen4-35b-a3b', 'lemonade', false]
    ])
    const q4 = featured.find((f) => f.id === 'qwen4-35b-a3b')!
    expect(q4.llamacppArgs).toContain('--load-mode mmap')
    expect(q4.llamacppArgs).toContain('--lazy-mode on')
    expect(q4.llamacppArgs).toContain('-ot per_layer_token_embd=CPU')
    expect(q4.llamacppArgs).toContain('-ctk q8_0 -ctv q8_0')
    expect(q4.llamacppArgs).toContain('--spec-type draft-mtp')
  })

  it('self-heals stale missing modelPath (Bonsai 2 deleted HF cache) and detects models inside repo subfolders', () => {
    const { runs, s, dataDir } = makeRuns()
    const b2 = runs.list().find((r) => r.builtin === 'bonsai-2-27b')!
    // Simulate local Cloth-dev DB pointing at an emptied Hugging Face snapshot folder
    s.ctx.db
      .prepare('UPDATE runners SET config = ? WHERE id = ?')
      .run(JSON.stringify({ ...b2, modelPath: join(dataDir, 'gone', 'Ternary-Bonsai-2-27B-PQ2_0.gguf') }), b2.id)

    // autofill() clears the dead path so UI offers "Download now" instead of "Model file not found"
    const healed = runs.list().find((r) => r.builtin === 'bonsai-2-27b')!
    expect(healed.modelPath).toBeNull()

    // Placing a downloaded Bonsai 2.5 file inside <dataDir>/models/<owner>__<repo>/ is auto-detected
    const b25Dir = join(dataDir, 'models', 'prism-ml__Ternary-Bonsai-2.5-27B-GGUF')
    mkdirSync(b25Dir, { recursive: true })
    const b25Model = join(b25Dir, 'Ternary-Bonsai-2.5-27B-PQ2_0.gguf')
    const b25Mm = join(b25Dir, 'Ternary-Bonsai-2.5-27B-mmproj-Q8_0.gguf')
    writeFileSync(b25Model, 'GGUF')
    writeFileSync(b25Mm, 'GGUF')

    const b25 = runs.list().find((r) => r.builtin === 'bonsai-2.5-27b')!
    expect(b25.modelPath).toBe(b25Model)
    expect(b25.mmprojPath).toBe(b25Mm)
  })

  it('applyPreset updates old unoptimized builtin settings while preserving paths, device and port', () => {
    const { runs } = makeRuns()
    const b2 = runs.list().find((r) => r.builtin === 'bonsai-2-27b')!
    runs.update(b2.id, {
      device: 'ROCm0',
      port: 8099,
      sampling: { temp: 1, topP: 0.95, topK: 20, minP: 0.05 },
      kvQuant: 'f16',
      parallel: 4,
      extraArgs: '--jinja'
    })
    const upgraded = runs.applyPreset(b2.id)
    expect(upgraded.device).toBe('ROCm0')
    expect(upgraded.port).toBe(8099)
    expect(upgraded.sampling.minP).toBe(0)
    expect(upgraded.kvQuant).toBe('q8_0')
    expect(upgraded.parallel).toBe(1)
    expect(upgraded.cacheReuse).toBe(256)
    expect(upgraded.extraArgs).toContain('--reasoning-preserve')
  })

  it('auto-migrates existing downloaded standard llama.cpp runners into Lemonade while leaving PrismML Bonsai pinned', async () => {
    const { runs, dataDir } = makeRuns()
    const stdModel = join(dataDir, 'Qwen3-8B-Q4_K_M.gguf')
    const bonsaiModel = join(dataDir, 'Ternary-Bonsai-2-27B-PTQ1_0.gguf')
    writeFileSync(stdModel, 'GGUF')
    writeFileSync(bonsaiModel, 'GGUF')

    const b2 = runs.list().find((r) => r.builtin === 'bonsai-2-27b')!
    runs.update(b2.id, { modelPath: bonsaiModel })
    const custom = runs.create({ name: 'Qwen3 8B', modelPath: stdModel, contextSize: 40960, kvQuant: 'q8_0', flashAttention: true, sampling: { temp: 0.7 } })

    const registered: { path: string; name?: string; recipeOptions?: Record<string, string | number> }[] = []
    runs.localGgufRegistrar = async (def) => {
      registered.push({ path: def.path, name: def.name, recipeOptions: def.recipeOptions })
      return 'user.Qwen3-8B'
    }

    const res = await runs.migrateStandardRunnersToLemonade()
    expect(res.migrated).toEqual([{ runnerName: 'Qwen3 8B', lemonadeName: 'user.Qwen3-8B' }])
    expect(registered).toHaveLength(1)
    expect(registered[0].path).toBe(stdModel)
    expect(registered[0].recipeOptions?.ctx_size).toBe(40960)
    expect(String(registered[0].recipeOptions?.llamacpp_args)).toContain('-fa on -ctk q8_0 -ctv q8_0')
    expect(String(registered[0].recipeOptions?.llamacpp_args)).toContain('--temp 0.7')

    // Legacy standard runner removed; PrismML Bonsai 2 & 2.5 remain pinned.
    const remaining = runs.list()
    expect(remaining.some((r) => r.id === custom.id)).toBe(false)
    expect(remaining.some((r) => r.builtin === 'bonsai-2-27b')).toBe(true)
    expect(remaining.some((r) => r.builtin === 'bonsai-2.5-27b')).toBe(true)
    expect(runs.migratedNotice()).toEqual([{ runnerName: 'Qwen3 8B', lemonadeName: 'user.Qwen3-8B' }])
    runs.dismissMigratedNotice()
    expect(runs.migratedNotice()).toEqual([])
  })

  it('auto-routes addLocalFile() to Lemonade for standard GGUFs and PrismML for ternary GGUFs', async () => {
    const { runs, dataDir } = makeRuns()
    const stdPath = join(dataDir, 'gemma-3-12b-Q4_K_M.gguf')
    const ternaryPath = join(dataDir, 'Ternary-Bonsai-2.5-27B-PTQ1_0-mtp.gguf')
    writeFileSync(stdPath, 'GGUF')
    writeFileSync(ternaryPath, 'GGUF')

    runs.localGgufRegistrar = async (def) => `user.${(def.name ?? 'model').replace(/\s+/g, '-')}`

    const stdRes = await runs.addLocalFile({ path: stdPath })
    expect(stdRes).toEqual({ backend: 'lemonade', name: 'user.gemma-3-12b-Q4-K-M' })

    const prismRes = await runs.addLocalFile({ path: ternaryPath })
    expect(prismRes.backend).toBe('prism')
    if (prismRes.backend === 'prism') expect(prismRes.runner.modelPath).toBe(ternaryPath)
  })
})
