import type { Hardware, LemonadeModel, ModelMeta, SystemUsage } from './types'
import { parseLemonadeLlamaArgs } from './lemonade'

export const MIB = 1024 ** 2
export const GIB = 1024 ** 3

export type KvQuant = 'f16' | 'q8_0' | 'q4_0'

export const KV_QUANT_SCALE: Record<KvQuant, number> = {
  f16: 1,
  q8_0: 34 / 64,
  q4_0: 18 / 64
}

export function formatGiB(mib: number): string {
  return (mib / 1024).toFixed(1)
}

export function estimateComputeMiB(contextSize: number, parallel = 1): number {
  const ctx = Math.min(Math.max(0, contextSize), 262144)
  const slots = Math.max(0, parallel - 1)
  return Math.round((0.35 + (ctx / 131072) * 0.2 + slots * 0.08) * 1024)
}

export interface RunnerMemoryEstimateInput {
  fileBytes?: number | null
  projectorBytes?: number | null
  kvBytesPerToken?: number | null
  contextSize: number
  kvQuant?: KvQuant
  parallel?: number
  gpuLayers?: number
  hasVision?: boolean
  fallbackWeightsGB?: number
  fallbackVisionGB?: number
  fallbackKvPer32K_f16?: number
}

export interface RunnerMemoryEstimate {
  weightsMiB: number
  visionMiB: number
  kvMiB: number
  computeMiB: number
  totalMiB: number
  onGpu: boolean
}

export function estimateRunnerMemory(input: RunnerMemoryEstimateInput): RunnerMemoryEstimate {
  const weightsMiB = input.fileBytes ? Math.round(input.fileBytes / MIB) : Math.round((input.fallbackWeightsGB ?? 0) * 1024)
  const visionMiB =
    input.hasVision === false
      ? 0
      : input.projectorBytes
        ? Math.round(input.projectorBytes / MIB)
        : input.hasVision
          ? Math.round((input.fallbackVisionGB ?? 0.65) * 1024)
          : 0
  const kvScale = KV_QUANT_SCALE[input.kvQuant ?? 'f16']
  const kvMiB =
    input.kvBytesPerToken && input.kvBytesPerToken > 0
      ? Math.round((input.kvBytesPerToken * input.contextSize * kvScale) / MIB)
      : input.fallbackKvPer32K_f16
        ? Math.round(input.fallbackKvPer32K_f16 * 1024 * (input.contextSize / 32768) * kvScale)
        : 0
  const computeMiB = weightsMiB > 0 ? estimateComputeMiB(input.contextSize, input.parallel ?? 1) : 0
  const totalMiB = weightsMiB + visionMiB + kvMiB + computeMiB
  const onGpu = input.gpuLayers === undefined || !Number.isFinite(input.gpuLayers) || input.gpuLayers > 0
  return { weightsMiB, visionMiB, kvMiB, computeMiB, totalMiB, onGpu }
}

export interface LemonadeMemoryEstimate {
  weightsMiB: number
  kvMiB: number
  computeMiB: number
  totalMiB: number
  kvQuant: KvQuant
  ctxSize: number
  isLlamaCpp: boolean
}

export function estimateLemonadeMemory(
  model: Pick<LemonadeModel, 'recipe' | 'sizeGB' | 'contextWindow' | 'recipeOptions'>,
  opts?: Record<string, unknown>,
  fallbackCtx = 32768
): LemonadeMemoryEstimate {
  const isLlamaCpp = !model.recipe || model.recipe === 'llamacpp'
  const rawOpts = opts ?? model.recipeOptions ?? {}
  const ctxSize =
    typeof rawOpts.ctx_size === 'number' && rawOpts.ctx_size > 0
      ? rawOpts.ctx_size
      : model.contextWindow && model.contextWindow > 0
        ? model.contextWindow
        : fallbackCtx
  const argsStr = typeof rawOpts.llamacpp_args === 'string' ? rawOpts.llamacpp_args : ''
  const kvQuant = parseLemonadeLlamaArgs(argsStr).kvQuant
  const sizeGB = model.sizeGB ?? 0
  const weightsMiB = Math.round(sizeGB * 1024)
  if (!isLlamaCpp || weightsMiB <= 0) {
    return { weightsMiB, kvMiB: 0, computeMiB: 0, totalMiB: weightsMiB, kvQuant, ctxSize, isLlamaCpp }
  }
  const kvBase32K = Math.min(Math.max(sizeGB * 0.22, 0.5), 4.0)
  const kvMiB = Math.round(kvBase32K * 1024 * (ctxSize / 32768) * KV_QUANT_SCALE[kvQuant])
  const computeMiB = estimateComputeMiB(ctxSize, 1)
  const totalMiB = weightsMiB + kvMiB + computeMiB
  return { weightsMiB, kvMiB, computeMiB, totalMiB, kvQuant, ctxSize, isLlamaCpp }
}

export interface PrismVramView {
  weightsGB: number
  visionGB: number
  kvGB: number
  bufGB: number
  totalGB: number
  capGB: number
  capMiB: number
  onGpu: boolean
  fits: boolean
  spillGB: number
  measured: boolean
}

export function prismVramView(params: {
  liveEntry?: SystemUsage['loaded'][number]
  meta: ModelMeta | null
  hardware: Hardware | null
  usage: SystemUsage | null
  hasModelPath: boolean
  contextSize: number
  kvQuant: KvQuant
  parallel: number
  gpuLayers: string
  mmprojPath: string | null
  fallback?: { weightsGB: number; visionGB: number; kvPer32K_f16: number } | null
}): PrismVramView {
  const gpuTotalMiB = params.hardware?.gpus[0]?.totalMiB ?? params.usage?.gpu?.totalMiB ?? 0
  const ramTotalMiB = params.hardware?.ramMiB ?? params.usage?.ramTotalMiB ?? 0
  if (params.liveEntry?.measured && params.liveEntry.breakdown) {
    const b = params.liveEntry.breakdown
    const onGpu = params.liveEntry.onGpu !== false
    const capMiB = onGpu ? gpuTotalMiB : ramTotalMiB
    const totalGB = params.liveEntry.aboutMiB / 1024
    const capGB = capMiB / 1024
    return {
      weightsGB: b.weightsMiB / 1024,
      visionGB: b.visionMiB / 1024,
      kvGB: b.kvMiB / 1024,
      bufGB: b.computeMiB / 1024,
      totalGB,
      capGB,
      capMiB,
      onGpu,
      fits: capGB > 0 ? totalGB <= capGB * 0.95 : true,
      spillGB: capGB > 0 ? Math.max(0, totalGB - capGB) : 0,
      measured: true
    }
  }
  const gpuLayersNum = params.gpuLayers.trim() === '' ? 99 : Number(params.gpuLayers)
  const est = estimateRunnerMemory({
    fileBytes: params.meta?.fileBytes,
    projectorBytes: params.meta?.projectorBytes,
    kvBytesPerToken: params.meta?.kvBytesPerToken,
    contextSize: params.contextSize,
    kvQuant: params.kvQuant,
    parallel: params.parallel,
    gpuLayers: gpuLayersNum,
    hasVision: !!params.mmprojPath || (!params.hasModelPath && !!params.fallback),
    fallbackWeightsGB: params.fallback?.weightsGB,
    fallbackVisionGB: params.fallback?.visionGB,
    fallbackKvPer32K_f16: params.fallback?.kvPer32K_f16
  })
  const onGpu = gpuTotalMiB > 0 && est.onGpu
  const capMiB = onGpu ? gpuTotalMiB : ramTotalMiB
  const totalGB = est.totalMiB / 1024
  const capGB = capMiB / 1024
  return {
    weightsGB: est.weightsMiB / 1024,
    visionGB: est.visionMiB / 1024,
    kvGB: est.kvMiB / 1024,
    bufGB: est.computeMiB / 1024,
    totalGB,
    capGB,
    capMiB,
    onGpu,
    fits: capGB > 0 ? totalGB <= capGB * 0.95 : true,
    spillGB: capGB > 0 ? Math.max(0, totalGB - capGB) : 0,
    measured: false
  }
}
