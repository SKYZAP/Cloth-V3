import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EngineFlavour, FeaturedLocalModel, Runner, RunnerBuiltin, RunnerReasoning, RunnerSampling } from '@shared/types'
import { buildLemonadeLlamaArgs } from '@shared/lemonade'

export type RunnerConfig = Omit<Runner, 'id' | 'name' | 'builtin' | 'createdAt' | 'updatedAt'>

export interface BuiltinSpec {
  id: RunnerBuiltin
  name: string
  presetFile: string
  engine: EngineFlavour
  repo: string
  quant: string
  port: number
  /** Primary downloadable model shard(s) inside `repo` (relative HF paths, first shard is passed to `-m`). */
  modelFiles: string[]
  /** Candidate local filenames to auto-detect on disk (preferred first). */
  detectModelFiles: string[]
  /** Optional vision projector file inside `repo`. */
  mmprojFile: string | null
  /** Candidate vision projector filenames to auto-detect on disk (preferred first). */
  detectMmprojFiles: string[]
  /** Whether the preset uses `--spec-type draft-mtp` only when the loaded GGUF contains MTP tensors. */
  mtpFilePattern?: RegExp
  /** Short note shown to users explaining why this preset is optimal. */
  note: string
}

export const BUILTIN_SPECS: Record<RunnerBuiltin, BuiltinSpec> = {
  'bonsai-2-27b': {
    id: 'bonsai-2-27b',
    name: 'Bonsai 2 27B',
    presetFile: 'bonsai-2-27b.ini',
    engine: 'prism',
    repo: 'prism-ml/Ternary-Bonsai-2-27B-gguf',
    quant: 'PTQ1_0',
    port: 8090,
    modelFiles: ['Ternary-Bonsai-2-27B-PTQ1_0.gguf'],
    detectModelFiles: ['Ternary-Bonsai-2-27B-PTQ1_0.gguf', 'Ternary-Bonsai-2-27B-PQ2_0.gguf', 'Ternary-Bonsai-2-27B-Q2_0.gguf'],
    mmprojFile: 'Ternary-Bonsai-2-27B-mmproj-Q8_0.gguf',
    detectMmprojFiles: ['Ternary-Bonsai-2-27B-mmproj-Q8_0.gguf', 'Ternary-Bonsai-2-27B-mmproj-BF16.gguf'],
    note: 'Dense ternary PTQ1_0 (5.95 GB) + Q8_0 KV cache + single slot (-np 1) + min-p 0 for max tok/s and ~98.2% FP16 accuracy.'
  },
  'bonsai-2.5-27b': {
    id: 'bonsai-2.5-27b',
    name: 'Bonsai 2.5 27B',
    presetFile: 'bonsai-2.5-27b.ini',
    engine: 'prism',
    repo: 'prism-ml/Ternary-Bonsai-2.5-27B-GGUF',
    quant: 'PTQ1_0-MTP',
    port: 8091,
    modelFiles: ['Ternary-Bonsai-2.5-27B-PTQ1_0-mtp.gguf'],
    detectModelFiles: [
      'Ternary-Bonsai-2.5-27B-PTQ1_0-mtp.gguf',
      'Ternary-Bonsai-2.5-27B-PQ2_0-mtp.gguf',
      'Ternary-Bonsai-2.5-27B-PTQ1_0.gguf',
      'Ternary-Bonsai-2.5-27B-PQ2_0.gguf',
      'Ternary-Bonsai-2.5-27B-Q2_0-mtp.gguf',
      'Ternary-Bonsai-2.5-27B-Q2_0.gguf'
    ],
    mmprojFile: 'Ternary-Bonsai-2.5-27B-mmproj-Q8_0.gguf',
    detectMmprojFiles: ['Ternary-Bonsai-2.5-27B-mmproj-Q8_0.gguf', 'Ternary-Bonsai-2.5-27B-mmproj-BF16.gguf'],
    mtpFilePattern: /-mtp\.gguf$/i,
    note: 'Agentic ternary PTQ1_0-mtp (6.23 GB) with lossless probabilistic MTP drafting (1.5–1.8× faster tok/s) + FP16-level tool calling.'
  },
  'qwen4-35b-a3b': {
    id: 'qwen4-35b-a3b',
    name: 'Qwen 4 35B',
    presetFile: 'qwen4-35b-a3b.ini',
    engine: 'official',
    repo: 'unsloth/Qwen4-35B-A3B-GGUF',
    quant: 'UD-Q4_K_XL',
    port: 8092,
    modelFiles: ['UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf', 'UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf'],
    detectModelFiles: [
      'UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf',
      'UD-Q4_K_M/Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf',
      'Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf',
      'Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf'
    ],
    mmprojFile: 'mmproj-BF16.gguf',
    detectMmprojFiles: ['mmproj-BF16.gguf', 'mmproj-F16.gguf', 'mmproj-Qwen4-35B-A3B-Q8_0.gguf'],
    note: 'Unsloth Dynamic UD-Q4_K_XL MoE (3B active/token) with mmap + lazy engram CPU offload + embedded MTP drafting for max tok/s.'
  }
}

export const BUILTIN_ORDER: RunnerBuiltin[] = ['bonsai-2.5-27b', 'bonsai-2-27b', 'qwen4-35b-a3b']

/** Built-in PrismML ternary models kept pinned directly in Models › Local. */
export const PINNED_BUILTINS: RunnerBuiltin[] = ['bonsai-2.5-27b', 'bonsai-2-27b']

export function builtinRequiresPrism(builtin: RunnerBuiltin | null | undefined): boolean {
  return builtin ? BUILTIN_SPECS[builtin]?.engine === 'prism' : false
}

const FEATURED_SIZES: Record<RunnerBuiltin, { weightsGB: number; visionGB: number; kvPer32K: number; estSpeed: string }> = {
  'bonsai-2.5-27b': { weightsGB: 6.23, visionGB: 0.63, kvPer32K: 2.2, estSpeed: '~55–95 tok/s with MTP' },
  'bonsai-2-27b': { weightsGB: 5.95, visionGB: 0.63, kvPer32K: 2.2, estSpeed: '~55–62 tok/s' },
  'qwen4-35b-a3b': { weightsGB: 24.72, visionGB: 0.9, kvPer32K: 1.4, estSpeed: 'MoE 3B active + lazy Engram' }
}

/** Curated local models shown in Add local model › Featured (Bonsai 2/2.5 on PrismML, Qwen 4 on Lemonade). */
export function featuredLocalModels(): FeaturedLocalModel[] {
  return BUILTIN_ORDER.map((id) => {
    const { spec, config } = loadBuiltinPreset(id)
    const sz = FEATURED_SIZES[id]
    const isPrism = spec.engine === 'prism'
    const llamacppArgs = isPrism
      ? undefined
      : buildLemonadeLlamaArgs({
          flashAttention: config.flashAttention,
          kvQuant: config.kvQuant ?? 'q8_0',
          cacheReuse: config.cacheReuse,
          temp: config.sampling.temp,
          topP: config.sampling.topP,
          topK: config.sampling.topK,
          minP: config.sampling.minP,
          reasoningPreserve: /--reasoning-preserve\b/i.test(config.extraArgs),
          extra: config.extraArgs
        })
    return {
      id,
      name: spec.name,
      backend: isPrism ? 'prism' : 'lemonade',
      pinned: isPrism,
      repo: spec.repo,
      quant: spec.quant,
      modelFile: spec.modelFiles[0],
      mmprojFile: spec.mmprojFile,
      weightsGB: sz.weightsGB,
      visionGB: sz.visionGB,
      kvPer32K: sz.kvPer32K,
      contextSize: config.contextSize,
      estSpeed: sz.estSpeed,
      note: spec.note,
      ...(llamacppArgs ? { llamacppArgs } : {})
    }
  })
}

const __dirname = dirname(fileURLToPath(import.meta.url))

/** Locate the packaged `resources/llama-presets` directory in dev, tests, or packaged Electron builds. */
export function presetsDir(): string | null {
  const candidates = [
    process.resourcesPath ? join(process.resourcesPath, 'llama-presets') : '',
    resolve(__dirname, '../../../resources/llama-presets'),
    resolve(__dirname, '../../resources/llama-presets'),
    resolve(process.cwd(), 'resources/llama-presets')
  ].filter(Boolean)
  for (const dir of candidates) {
    if (existsSync(dir)) return dir
  }
  return null
}

/** Full path to a packaged preset `.ini` file on disk, or null if not found. */
export function presetFilePath(file: string): string | null {
  const dir = presetsDir()
  if (!dir) return null
  const full = join(dir, file)
  return existsSync(full) ? full : null
}

/**
 * Parse a llama.cpp `--models-preset` INI file into sections of key-value pairs.
 * Supports `#` and `;` comments and merges global `[*]` defaults into named sections.
 */
export function parseLlamaPresetIni(text: string): Record<string, Record<string, string>> {
  const sections: Record<string, Record<string, string>> = {}
  let current = '*'
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    const sec = /^\[([^\]]+)\]$/.exec(line)
    if (sec) {
      current = sec[1].trim()
      sections[current] ??= {}
      continue
    }
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const k = line.slice(0, eq).trim().toLowerCase()
    const v = line.slice(eq + 1).trim()
    if (!k) continue
    sections[current] ??= {}
    sections[current][k] = v
  }
  const shared = sections['*'] ?? {}
  const out: Record<string, Record<string, string>> = {}
  for (const [name, kv] of Object.entries(sections)) {
    if (name === '*') continue
    out[name] = { ...shared, ...kv }
  }
  return out
}

const boolVal = (v: string | undefined): boolean => v === 'true' || v === '1' || v === 'on' || v === 'yes'
const numVal = (v: string | undefined): number | undefined => {
  if (v === undefined || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

/** Convert parsed INI entries for one llama.cpp preset section into Cloth's `RunnerConfig`. */
export function presetEntriesToConfig(spec: BuiltinSpec, kv: Record<string, string>): RunnerConfig {
  const sampling: RunnerSampling = {}
  const temp = numVal(kv['temp'])
  const topP = numVal(kv['top-p'])
  const topK = numVal(kv['top-k'])
  const minP = numVal(kv['min-p'])
  if (temp !== undefined) sampling.temp = temp
  if (topP !== undefined) sampling.topP = topP
  if (topK !== undefined) sampling.topK = topK
  if (minP !== undefined) sampling.minP = minP

  const kvQuantRaw = kv['cache-type-k']?.toLowerCase()
  const kvQuant: Runner['kvQuant'] = kvQuantRaw === 'q8_0' || kvQuantRaw === 'q4_0' || kvQuantRaw === 'f16' ? kvQuantRaw : 'f16'

  const reasoningEffort = kv['reasoning-effort'] as RunnerReasoning | undefined
  const reasoning: RunnerReasoning =
    reasoningEffort && ['default', 'off', 'on', 'low', 'medium', 'high', 'xhigh'].includes(reasoningEffort) ? reasoningEffort : 'default'

  // Remaining llama-server flags not represented by dedicated first-class Runner fields go into `extraArgs`.
  const extra: string[] = []
  if (boolVal(kv['jinja'])) extra.push('--jinja')
  if (kv['ubatch-size']) extra.push('-ub', kv['ubatch-size'])
  if (kv['load-mode']) extra.push('--load-mode', kv['load-mode'])
  if (kv['lazy-mode']) extra.push('--lazy-mode', kv['lazy-mode'])
  if (kv['override-tensor']) extra.push('-ot', kv['override-tensor'])
  if (kv['spec-type']) extra.push('--spec-type', kv['spec-type'])
  if (kv['spec-draft-n-min'] !== undefined) extra.push('--spec-draft-n-min', kv['spec-draft-n-min'])
  if (kv['spec-draft-n-max'] !== undefined) extra.push('--spec-draft-n-max', kv['spec-draft-n-max'])
  if (kv['spec-draft-p-min'] !== undefined) extra.push('--spec-draft-p-min', kv['spec-draft-p-min'])
  if (kv['spec-draft-sampling']) extra.push('--spec-draft-sampling', kv['spec-draft-sampling'])
  if (boolVal(kv['reasoning-preserve'])) extra.push('--reasoning-preserve')
  if (kv['reasoning-max-tokens-floor']) extra.push('--reasoning-max-tokens-floor', kv['reasoning-max-tokens-floor'])

  return {
    serverPath: null,
    modelPath: null,
    mmprojPath: null,
    device: null,
    gpuLayers: numVal(kv['n-gpu-layers']) ?? 99,
    contextSize: numVal(kv['ctx-size']) ?? 32768,
    port: spec.port,
    flashAttention: kv['flash-attn'] ? boolVal(kv['flash-attn']) : true,
    sampling,
    extraArgs: extra.join(' '),
    alias: kv['alias'] || spec.id,
    useInChats: true,
    reasoning,
    source: { repo: spec.repo, quant: spec.quant },
    parallel: numVal(kv['parallel']) ?? 1,
    kvQuant,
    cacheReuse: numVal(kv['cache-reuse']) ?? 256,
    batchSize: numVal(kv['batch-size']) ?? 2048
  }
}

/** Embedded fallback INI text used only if `resources/llama-presets/*.ini` cannot be resolved from disk. */
const FALLBACK_INI: Record<RunnerBuiltin, string> = {
  'bonsai-2-27b': `[bonsai-2-27b]\nalias = bonsai-2-27b\nn-gpu-layers = 99\nflash-attn = on\nctx-size = 32768\nparallel = 1\ncache-type-k = q8_0\ncache-type-v = q8_0\nbatch-size = 2048\nubatch-size = 512\ncache-reuse = 256\njinja = true\ntemp = 1.0\ntop-p = 0.95\ntop-k = 20\nmin-p = 0\nreasoning-preserve = true\nreasoning-max-tokens-floor = 8192\nreasoning-effort = xhigh\n`,
  'bonsai-2.5-27b': `[bonsai-2.5-27b]\nalias = bonsai-2.5-27b\nn-gpu-layers = 99\nflash-attn = on\nctx-size = 32768\nparallel = 1\ncache-type-k = q8_0\ncache-type-v = q8_0\nbatch-size = 2048\nubatch-size = 512\ncache-reuse = 256\njinja = true\nspec-type = draft-mtp\nspec-draft-n-min = 0\nspec-draft-n-max = 2\nspec-draft-p-min = 0.5\nspec-draft-sampling = probabilistic\ntemp = 1.0\ntop-p = 0.95\ntop-k = 20\nmin-p = 0\nreasoning-preserve = true\nreasoning-max-tokens-floor = 8192\nreasoning-effort = xhigh\n`,
  'qwen4-35b-a3b': `[qwen4-35b-a3b]\nalias = qwen4-35b-a3b\nn-gpu-layers = 999\nflash-attn = on\nctx-size = 32768\nparallel = 1\ncache-type-k = q8_0\ncache-type-v = q8_0\nbatch-size = 2048\nubatch-size = 512\ncache-reuse = 256\nload-mode = mmap\nlazy-mode = on\noverride-tensor = per_layer_token_embd=CPU\njinja = true\nspec-type = draft-mtp\nspec-draft-n-min = 0\nspec-draft-n-max = 2\nspec-draft-p-min = 0.5\nspec-draft-sampling = probabilistic\ntemp = 1.0\ntop-p = 0.95\ntop-k = 20\nmin-p = 0\nreasoning-preserve = true\nreasoning-max-tokens-floor = 8192\n`
}

/** Load the packaged `.ini` preset for a built-in runner and return its `RunnerConfig`. */
export function loadBuiltinPreset(builtin: RunnerBuiltin): { name: string; spec: BuiltinSpec; config: RunnerConfig; iniPath: string | null } {
  const spec = BUILTIN_SPECS[builtin]
  const iniPath = presetFilePath(spec.presetFile)
  const raw = iniPath ? readFileSync(iniPath, 'utf8') : FALLBACK_INI[builtin]
  const sections = parseLlamaPresetIni(raw)
  const kv = sections[builtin] ?? Object.values(sections)[0] ?? {}
  return { name: spec.name, spec, config: presetEntriesToConfig(spec, kv), iniPath }
}

/**
 * Strip `--spec-type draft-mtp` and its `--spec-draft-*` companion flags when a runner's loaded
 * GGUF doesn't carry an embedded MTP head (e.g. an existing non-MTP Bonsai 2.5 file on disk).
 */
export function stripMtpArgs(args: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--spec-type' && args[i + 1] === 'draft-mtp') {
      i++
      continue
    }
    if (/^--spec-draft-(?:n-min|n-max|p-min|sampling)$/.test(a)) {
      i++
      continue
    }
    out.push(a)
  }
  return out
}
