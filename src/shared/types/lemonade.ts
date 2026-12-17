import type { RunnerBuiltin, Runner } from './run'

export type LemonadeState = 'stopped' | 'starting' | 'running' | 'external' | 'error'

export interface LemonadeLoadedModel {
  model_name: string
  checkpoint?: string
  type?: string
  device?: string
  backend_url?: string
  last_use?: number
  recipe?: string
  recipe_options?: Record<string, unknown>
}

export interface LemonadeStatus {
  state: LemonadeState
  installed: boolean
  binaryPath: string | null
  version: string | null
  port: number
  url: string
  managed: boolean
  pid?: number
  error?: string
  loadedModels: LemonadeLoadedModel[]
  maxLoadedModels?: Record<string, number>
}

export interface LemonadeModel {
  id: string
  checkpoint?: string
  recipe?: string
  sizeGB?: number
  downloaded: boolean
  loaded: boolean
  suggested?: boolean
  labels: string[]
  mmproj?: string
  /** The context it runs with: its saved ctx_size, else Lemonade's default. */
  contextWindow?: number
  /** The most context the model takes (its trained length). */
  maxContextWindow?: number
  /** The options Lemonade loads it with: what was saved for it, else what it was registered with. */
  recipeOptions?: Record<string, unknown>
}

export interface LemonadeSystemInfo {
  osVersion?: string
  processor?: string
  physicalMemory?: string
  devices?: Record<string, unknown>
  recipes?: Record<string, unknown>
  raw?: Record<string, unknown>
}

export interface LemonadePullInput {
  modelName: string
  checkpoint?: string
  /** Every checkpoint by role (`main`, `text_encoder`, `vae`, ...), for a `user.*` model of several files. */
  checkpoints?: Record<string, string>
  /** `local_path` when the checkpoints are absolute paths of files already on disk. */
  source?: 'local_path'
  labels?: string[]
  /** The model's own recipe options, such as an image model's steps and CFG scale. */
  recipeOptions?: Record<string, string | number>
  recipe?: string
  mmproj?: string
  reasoning?: boolean
  vision?: boolean
  embedding?: boolean
  reranking?: boolean
}

export interface LemonadeLoadInput {
  modelName: string
  ctxSize?: number
  llamacppBackend?: string
  llamacppArgs?: string
  /** An image (sd-cpp) model's settings: denoising steps, guidance, sampler, flow shift and default size. */
  steps?: number
  cfgScale?: number
  samplingMethod?: string
  flowShift?: number
  width?: number
  height?: number
  /** Extra stable-diffusion.cpp arguments. */
  sdcppArgs?: string
  saveOptions?: boolean
}

export interface LemonadeConfig {
  port: number
  binaryPath: string | null
  autoStart: boolean
  ctxSize?: number
  maxLoadedModels?: number
}

export type LemonadeEvent =
  | { type: 'status'; status: LemonadeStatus }
  | { type: 'log'; lines: string[] }
  | {
      type: 'progress'
      kind: 'install' | 'pull'
      id: string
      file?: string
      received: number
      total: number
      percent?: number
      state: 'downloading' | 'extracting' | 'done' | 'cancelled' | 'error'
      error?: string
    }

/** Curated local model preset offered in Add local model › Featured (and pinned in Local when PrismML). */
export interface FeaturedLocalModel {
  id: RunnerBuiltin
  name: string
  /** 'prism' runs on Cloth's managed PrismML llama.cpp backend; 'lemonade' pulls directly into Lemonade Server. */
  backend: 'prism' | 'lemonade'
  /** Pinned directly in Models › Local even before its weights are downloaded. */
  pinned: boolean
  repo: string
  quant: string
  /** Relative filename inside the HF repo (first shard for split GGUFs), used for Lemonade pulls. */
  modelFile: string
  /** Optional relative vision projector filename inside the HF repo. */
  mmprojFile: string | null
  weightsGB: number
  visionGB: number
  kvPer32K: number
  contextSize: number
  estSpeed: string
  note: string
  /** Tuned Lemonade llamacpp_args when `backend === 'lemonade'`. */
  llamacppArgs?: string
}

/** Result of automatically registering legacy non-PrismML llama.cpp runners into Lemonade on upgrade. */
export interface LemonadeMigrationResult {
  migrated: { runnerName: string; lemonadeName: string }[]
  skipped: number
}

/** Result of importing a local `.gguf` file from disk (auto-routed to Lemonade or PrismML). */
export type LocalImportResult =
  | { backend: 'lemonade'; name: string }
  | { backend: 'prism'; runner: Runner }
