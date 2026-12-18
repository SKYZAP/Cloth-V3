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
  contextWindow?: number
  maxContextWindow?: number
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
  checkpoints?: Record<string, string>
  source?: 'local_path'
  labels?: string[]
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
  steps?: number
  cfgScale?: number
  samplingMethod?: string
  flowShift?: number
  width?: number
  height?: number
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

export interface FeaturedLocalModel {
  id: RunnerBuiltin
  name: string
  backend: 'prism' | 'lemonade'
  pinned: boolean
  repo: string
  quant: string
  modelFile: string
  mmprojFile: string | null
  weightsGB: number
  visionGB: number
  kvPer32K: number
  contextSize: number
  estSpeed: string
  note: string
  llamacppArgs?: string
}

export interface LemonadeMigrationResult {
  migrated: { runnerName: string; lemonadeName: string }[]
  skipped: number
}

export type LocalImportResult =
  | { backend: 'lemonade'; name: string }
  | { backend: 'prism'; runner: Runner }
