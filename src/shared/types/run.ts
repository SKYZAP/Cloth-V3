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
  serverPath: string | null
  modelPath: string | null
  mmprojPath: string | null
  device: string | null
  gpuLayers: number
  contextSize: number
  port: number
  flashAttention: boolean
  sampling: RunnerSampling
  extraArgs: string
  alias: string
  useInChats: boolean
  reasoning: RunnerReasoning
  mode?: 'chat' | 'embedding' | 'reranking'
  parallel?: number
  kvQuant?: 'f16' | 'q8_0' | 'q4_0'
  cacheReuse?: number
  draftModelPath?: string | null
  draftMax?: number
  idleMinutes?: number
  autoStart?: boolean
  threads?: number
  batchSize?: number
  reasoningBudget?: number
  source: { repo: string; quant: string } | null
  createdAt: number
  updatedAt: number
}

export type RunnerReasoning = 'default' | 'off' | 'on' | 'low' | 'medium' | 'high' | 'xhigh'

export const RUNNER_LEVELS: Partial<Record<RunnerBuiltin, ('low' | 'medium' | 'xhigh')[]>> = {
  'bonsai-2-27b': ['low', 'medium', 'xhigh'],
  'bonsai-2.5-27b': ['low', 'medium', 'xhigh']
}
export type ReasoningKind = 'levels' | 'toggle' | null
export type ReasoningLevel = 'low' | 'medium' | 'high' | 'xhigh'
export const REASONING_LEVELS: readonly ReasoningLevel[] = ['low', 'medium', 'high', 'xhigh']

export type RunnerInput = Partial<Omit<Runner, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>> & { name: string }
export type RunnerPatch = Partial<Omit<Runner, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>>

export interface RunnerStatus {
  id: string
  state: 'stopped' | 'starting' | 'running' | 'error'
  pid?: number
  url?: string
  error?: string
  startedAt?: number
  lastTokensPerSecond?: number
}

export interface RunDevice {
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
  tag: string
  source: string
  assets: { backend: RuntimeBackend; name: string; size: number; url: string }[]
}

export interface ModelDownloadInfo {
  dir: string
  source: string
  files: {
    name: string
    url: string
    size: number
    present: number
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
      file?: string
      received: number
      total: number
      state: 'downloading' | 'extracting' | 'done' | 'error' | 'cancelled'
      error?: string
    }


export type EngineFlavour = 'official' | 'prism'
export type EngineBackend = 'vulkan' | 'rocm' | 'cuda' | 'cpu' | 'metal'

export interface EngineBuild {
  flavour: EngineFlavour
  tag: string
  backend: EngineBackend
  path: string
  installedAt: number
}

export interface EngineRelease {
  flavour: EngineFlavour
  tag: string
  publishedAt: string
  url: string
  sizes: Partial<Record<EngineBackend, number>>
}

export interface EnginesState {
  installed: EngineBuild[]
  current: { flavour: EngineFlavour; backend: EngineBackend } | null
  latest: Partial<Record<EngineFlavour, EngineRelease>> | null
  checkedAt: number | null
  checkError?: string | null
  autoCheck: boolean
}

export interface LoadedMemoryBreakdown {
  weightsMiB: number
  visionMiB: number
  kvMiB: number
  computeMiB: number
  hostMiB: number
}

export interface SystemUsage {
  cpuPct: number
  cores: number
  ramUsedMiB: number
  ramTotalMiB: number
  gpu: { name: string; totalMiB: number; usedMiB: number } | null
  loaded: {
    id: string
    name: string
    aboutMiB: number
    onGpu?: boolean
    measured?: boolean
    breakdown?: LoadedMemoryBreakdown
  }[]
}

export interface LocalModelFile {
  path: string
  name: string
  size: number
  projector: boolean
}

export interface Hardware {
  gpus: { name: string; totalMiB: number; freeMiB: number | null; vendor: 'amd' | 'nvidia' | 'intel' | 'apple' | 'other' }[]
  ramMiB: number
  recommendedBackend: EngineBackend
  source: 'llama' | 'system' | 'none'
}

export interface HubModel {
  id: string
  author: string
  name: string
  downloads: number
  likes: number
  gated: boolean
  params: number | null
  architecture: string | null
  contextLength: number | null
  reasoning: ReasoningKind
  image?: boolean
}

export type HubFit = 'gpu' | 'ram' | 'too-big'

export interface HubFileGroup {
  quant: string
  files: { path: string; size: number }[]
  size: number
  fit: HubFit
  needGB: number
  recommended: boolean
}

export interface HubFiles {
  repo: string
  groups: HubFileGroup[]
  projectors: { path: string; size: number }[]
}

export interface ModelMeta {
  architecture: string | null
  name: string | null
  trainedContext: number | null
  kvBytesPerToken: number | null
  fileBytes: number
  projectorBytes: number
  reasoning: ReasoningKind
  reasoningLevels?: ReasoningLevel[]
  reasoningDefault?: ReasoningLevel
  thinkingOff?: boolean
}
