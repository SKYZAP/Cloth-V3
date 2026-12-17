export type RunnerBuiltin = 'bonsai-2-27b' | 'bonsai-2.5-27b' | 'qwen4-35b-a3b'

export interface RunnerSampling {
  temp?: number
  topP?: number
  topK?: number
  minP?: number
}

export interface Runner {
  id: string
  name: string
  builtin: RunnerBuiltin | null
  /** llama-server(.exe), or the folder holding it. */
  serverPath: string | null
  /** The .gguf model file. */
  modelPath: string | null
  /** Vision projector (.gguf), if any. */
  mmprojPath: string | null
  /** e.g. 'ROCm0', 'Vulkan0'; null = llama.cpp's default. */
  device: string | null
  gpuLayers: number
  contextSize: number
  port: number
  flashAttention: boolean
  sampling: RunnerSampling
  /** More llama-server arguments; quotes group words ("a b" or 'a b'). */
  extraArgs: string
  /** The model id the server answers to (and chats use). */
  alias: string
  /** Offer it in the chat model picker while it runs. */
  useInChats: boolean
  /**
   * How much the model thinks before answering, for models whose template allows it: 'default' leaves
   * it to the model; 'off'/'on' for models that can turn thinking off; 'low'/'medium'/'high'/'xhigh' for
   * those with a reasoning effort.
   */
  reasoning: RunnerReasoning
  /** Runner role: 'chat' (default), 'embedding' (--embedding), or 'reranking' (--reranking). */
  mode?: 'chat' | 'embedding' | 'reranking'
  /** Concurrent request slots (--parallel) and continuous batching. */
  parallel?: number
  /** KV cache quantization (-ctk / -ctv), e.g. 'q8_0' or 'q4_0'. */
  kvQuant?: 'f16' | 'q8_0' | 'q4_0'
  /** Prompt cache reuse minimum chunk size (--cache-reuse). */
  cacheReuse?: number
  /** Optional smaller draft GGUF model for speculative decoding (-md). */
  draftModelPath?: string | null
  /** Max draft tokens per step for speculative decoding (--draft-max). */
  draftMax?: number
  /** Automatically stop this runner after N idle minutes to reclaim GPU VRAM (0 = never). */
  idleMinutes?: number
  /** Automatically start this runner on demand when selected by a chat or workflow. */
  autoStart?: boolean
  /** CPU threads for layers not on the GPU (-t); unset lets llama.cpp decide. */
  threads?: number
  /** Logical batch size (-b); unset keeps llama.cpp's default. */
  batchSize?: number
  /** Most tokens spent thinking per reply (--reasoning-budget); unset or -1 is unlimited. Ignored when reasoning is off. */
  reasoningBudget?: number
  /** Where the model came from, when added from Hugging Face. */
  source: { repo: string; quant: string } | null
  createdAt: number
  updatedAt: number
}

export type RunnerReasoning = 'default' | 'off' | 'on' | 'low' | 'medium' | 'high' | 'xhigh'

/**
 * Built-in models that accept only some reasoning levels, in order: the runner offers just these, starts on
 * the last, and chats that use the model pick from the same ones. Bonsai 2 takes low, medium and xhigh.
 */
export const RUNNER_LEVELS: Partial<Record<RunnerBuiltin, ('low' | 'medium' | 'xhigh')[]>> = {
  'bonsai-2-27b': ['low', 'medium', 'xhigh'],
  'bonsai-2.5-27b': ['low', 'medium', 'xhigh']
}
/** What a model's chat template allows: an effort level, thinking on/off, or nothing to set. */
export type ReasoningKind = 'levels' | 'toggle' | null
/** An effort level a chat template can take, lowest first. */
export type ReasoningLevel = 'low' | 'medium' | 'high' | 'xhigh'
export const REASONING_LEVELS: readonly ReasoningLevel[] = ['low', 'medium', 'high', 'xhigh']

export type RunnerInput = Partial<Omit<Runner, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>> & { name: string }
export type RunnerPatch = Partial<Omit<Runner, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>>

export interface RunnerStatus {
  id: string
  state: 'stopped' | 'starting' | 'running' | 'error'
  pid?: number
  /** http://127.0.0.1:<port> while starting or running. */
  url?: string
  error?: string
  startedAt?: number
  lastTokensPerSecond?: number
}

/** A device from `llama-server --list-devices`. */
export interface RunDevice {
  /** What --device takes, e.g. 'ROCm0'. */
  id: string
  description: string
  totalMiB: number
  freeMiB: number
}

export interface RunDetection {
  runtime: { found: boolean; path: string | null; version?: string }
  model: { found: boolean; path: string | null; mmprojPath: string | null }
}

export type RuntimeBackend = 'hip-radeon' | 'vulkan' | 'cuda-12.4' | 'cpu'

export interface RuntimeOptions {
  /** Release tag, e.g. 'b6500'. */
  tag: string
  /** Where the files come from (the release page). */
  source: string
  assets: { backend: RuntimeBackend; name: string; size: number; url: string }[]
}

export interface ModelDownloadInfo {
  /** Folder the files go into. */
  dir: string
  source: string
  files: {
    name: string
    url: string
    /** Bytes; 0 when the server didn't say. */
    size: number
    /** Bytes already downloaded (a partial download resumes from here). */
    present: number
    /** The vision projector: downloaded when it exists. */
    optional: boolean
  }[]
}

export type RunEvent =
  | { type: 'status'; status: RunnerStatus }
  | { type: 'log'; id: string; lines: string[] }
  | {
      type: 'progress'
      kind: 'runtime' | 'model' | 'engine'
      id: string
      /** File being fetched or unpacked. */
      file?: string
      received: number
      total: number
      state: 'downloading' | 'extracting' | 'done' | 'error' | 'cancelled'
      error?: string
    }


/** Which llama.cpp: the official ggml-org builds or PrismML's fork (needed for ternary models like Bonsai). */
export type EngineFlavour = 'official' | 'prism'
/** The kind of build: what hardware it uses. */
export type EngineBackend = 'vulkan' | 'rocm' | 'cuda' | 'cpu' | 'metal'

export interface EngineBuild {
  flavour: EngineFlavour
  /** Release tag, e.g. 'b11755' or 'prism-b10787-73bfe6c'. */
  tag: string
  backend: EngineBackend
  /** llama-server(.exe). */
  path: string
  installedAt: number
}

export interface EngineRelease {
  flavour: EngineFlavour
  tag: string
  publishedAt: string
  /** The release page. */
  url: string
  /** Download size per backend this release has for this PC. */
  sizes: Partial<Record<EngineBackend, number>>
}

export interface EnginesState {
  installed: EngineBuild[]
  /** The build new models use. */
  current: { flavour: EngineFlavour; backend: EngineBackend } | null
  /** Latest releases, once checked (null when not checked or offline). */
  latest: Partial<Record<EngineFlavour, EngineRelease>> | null
  checkedAt: number | null
  /** Why the last check found no releases (GitHub's hourly limit, offline), if it failed. */
  checkError?: string | null
  autoCheck: boolean
}

/** What this PC is using right now: the Models page's meter. */
export interface SystemUsage {
  cpuPct: number
  cores: number
  ramUsedMiB: number
  ramTotalMiB: number
  /** The main GPU's memory: its total, and about how much Cloth's running local models take (from their files and context). */
  gpu: { name: string; totalMiB: number; usedMiB: number } | null
  /** Runners loaded now, with about how much memory each takes. */
  loaded: { id: string; name: string; aboutMiB: number }[]
}

/** A .gguf file in Cloth's models folder, for adding from disk. */
export interface LocalModelFile {
  path: string
  name: string
  size: number
  /** A vision projector (mmproj) rather than a model. */
  projector: boolean
}

export interface Hardware {
  gpus: { name: string; totalMiB: number; freeMiB: number | null; vendor: 'amd' | 'nvidia' | 'intel' | 'apple' | 'other' }[]
  ramMiB: number
  /** The build that suits the main GPU. */
  recommendedBackend: EngineBackend
  /** Where the GPU numbers came from: llama.cpp's own device list, or Windows. */
  source: 'llama' | 'system' | 'none'
}

export interface HubModel {
  /** e.g. 'unsloth/Qwen3-8B-GGUF'. */
  id: string
  author: string
  name: string
  downloads: number
  likes: number
  gated: boolean
  /** Parameter count, when known. */
  params: number | null
  architecture: string | null
  contextLength: number | null
  reasoning: ReasoningKind
  /** It makes pictures (a diffusion model): Lemonade runs it, not llama.cpp. */
  image?: boolean
}

export type HubFit = 'gpu' | 'ram' | 'too-big'

export interface HubFileGroup {
  /** e.g. 'Q4_K_M'. */
  quant: string
  /** One file, or the shards of a split model in order. */
  files: { path: string; size: number }[]
  size: number
  fit: HubFit
  /** GB of memory it needs with a 32K context (estimate). */
  needGB: number
  recommended: boolean
}

export interface HubFiles {
  repo: string
  groups: HubFileGroup[]
  /** Vision projectors in the repo (mmproj). */
  projectors: { path: string; size: number }[]
}

/** What a runner's model file says about itself (read from the GGUF header). */
export interface ModelMeta {
  architecture: string | null
  name: string | null
  /** The context it was trained for. */
  trainedContext: number | null
  /** Bytes the context cache needs per token (f16), when the header says enough to work it out. */
  kvBytesPerToken: number | null
  fileBytes: number
  projectorBytes: number
  reasoning: ReasoningKind
  /** The effort levels its chat template accepts (Bonsai 2.5: low, medium, xhigh); absent when it doesn't say. */
  reasoningLevels?: ReasoningLevel[]
  /** The level the template uses when none is set (Bonsai 2.5: xhigh). */
  reasoningDefault?: ReasoningLevel
  /** Its template can turn thinking off (`enable_thinking`). */
  thinkingOff?: boolean
}
