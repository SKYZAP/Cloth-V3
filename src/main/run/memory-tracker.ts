import { freemem, totalmem } from 'node:os'
import type { LoadedMemoryBreakdown, ModelMeta, Runner, SystemUsage } from '@shared/types'
import { estimateRunnerMemory, MIB } from '@shared/run-memory'
import { absent } from '@shared/failures'
import { parseMacVmStat } from './hardware'

interface BucketMiB {
  weights: number
  kv: number
  compute: number
}

export interface LlamaMemoryTracker {
  phase: 'main' | 'vision'
  breakdown: {
    hasGpu: boolean
    hasHost: boolean
    gpu: { self: number; weights: number; kv: number; compute: number }
    host: { total: number; weights: number; kv: number; compute: number }
  }
  buffers: {
    hasAny: boolean
    mainKvSeen: boolean
    mainGpu: BucketMiB
    mainHost: BucketMiB
    visionGpu: BucketMiB
    visionHost: BucketMiB
  }
}

export function createMemoryTracker(): LlamaMemoryTracker {
  return {
    phase: 'main',
    breakdown: {
      hasGpu: false,
      hasHost: false,
      gpu: { self: 0, weights: 0, kv: 0, compute: 0 },
      host: { total: 0, weights: 0, kv: 0, compute: 0 }
    },
    buffers: {
      hasAny: false,
      mainKvSeen: false,
      mainGpu: { weights: 0, kv: 0, compute: 0 },
      mainHost: { weights: 0, kv: 0, compute: 0 },
      visionGpu: { weights: 0, kv: 0, compute: 0 },
      visionHost: { weights: 0, kv: 0, compute: 0 }
    }
  }
}

const isHostDevice = (dev: string) => /^(?:CPU(?:_.*)?|Host)$/i.test(dev.trim())

export function feedMemoryLine(tracker: LlamaMemoryTracker, line: string): void {
  if (/memory breakdown \[MiB\]/i.test(line)) {
    tracker.breakdown = {
      hasGpu: false,
      hasHost: false,
      gpu: { self: 0, weights: 0, kv: 0, compute: 0 },
      host: { total: 0, weights: 0, kv: 0, compute: 0 }
    }
    return
  }

  const gpuRow = /\|\s*-\s*(?!Host\b)([^|]+?)\s*\|\s*\d+\s*=\s*-?\d+\s*\+\s*\(\s*(\d+)\s*=\s*(\d+)\s*\+\s*(\d+)\s*\+\s*(\d+)\s*\)/i.exec(line)
  if (gpuRow) {
    tracker.breakdown.hasGpu = true
    tracker.breakdown.gpu.self += Number(gpuRow[2])
    tracker.breakdown.gpu.weights += Number(gpuRow[3])
    tracker.breakdown.gpu.kv += Number(gpuRow[4])
    tracker.breakdown.gpu.compute += Number(gpuRow[5])
    return
  }

  const hostRow = /\|\s*-\s*Host\s*\|\s*(\d+)\s*=\s*(\d+)\s*\+\s*(\d+)\s*\+\s*(\d+)\s*\|/i.exec(line)
  if (hostRow) {
    tracker.breakdown.hasHost = true
    tracker.breakdown.host.total = Number(hostRow[1])
    tracker.breakdown.host.weights = Number(hostRow[2])
    tracker.breakdown.host.kv = Number(hostRow[3])
    tracker.breakdown.host.compute = Number(hostRow[4])
    return
  }

  if (/\b(?:clip_model_load|clip_ctx|mtmd_init|loading multimodal|mmproj)\b/i.test(line)) {
    tracker.phase = 'vision'
  } else if (/\bload_tensors:/i.test(line) && (tracker.breakdown.hasGpu || tracker.buffers.mainKvSeen)) {
    tracker.phase = 'vision'
  }

  const buf = /\b([A-Za-z0-9_]+)\s+(model|KV|recurrent|compute)\s+buffer\s+size\s*=\s*([\d.]+)\s*MiB/i.exec(line)
  if (!buf) return
  const dev = buf[1]
  const kind = buf[2].toLowerCase()
  const mib = Number(buf[3])
  if (!Number.isFinite(mib) || mib <= 0) return

  tracker.buffers.hasAny = true
  const host = isHostDevice(dev)
  const target =
    tracker.phase === 'vision'
      ? host
        ? tracker.buffers.visionHost
        : tracker.buffers.visionGpu
      : host
        ? tracker.buffers.mainHost
        : tracker.buffers.mainGpu
  if (kind === 'model') target.weights += mib
  else if (kind === 'kv' || kind === 'recurrent') {
    target.kv += mib
    if (tracker.phase === 'main') tracker.buffers.mainKvSeen = true
  } else target.compute += mib
}

export function snapshotMemory(
  tracker: LlamaMemoryTracker,
  fallbackProjectorMiB = 0
): { totalMiB: number; onGpu: boolean; breakdown: LoadedMemoryBreakdown } | null {
  const { breakdown: bd, buffers: bf } = tracker
  if (bd.hasGpu || bd.hasHost) {
    const visionGpuWeights = bf.visionGpu.weights > 0 ? Math.round(bf.visionGpu.weights) : bd.hasGpu ? fallbackProjectorMiB : 0
    const visionGpuExtra = Math.round(bf.visionGpu.kv + bf.visionGpu.compute)
    const weightsMiB = bd.gpu.weights
    const visionMiB = visionGpuWeights
    const kvMiB = bd.gpu.kv
    const computeMiB = bd.gpu.compute + visionGpuExtra
    const gpuTotal = (bd.gpu.self > 0 ? bd.gpu.self : weightsMiB + kvMiB + bd.gpu.compute) + visionGpuWeights + visionGpuExtra
    const hostMiB = bd.host.total + Math.round(bf.visionHost.weights + bf.visionHost.kv + bf.visionHost.compute)
    const onGpu = gpuTotal > 0
    return {
      totalMiB: onGpu ? gpuTotal : hostMiB,
      onGpu,
      breakdown: onGpu
        ? { weightsMiB, visionMiB, kvMiB, computeMiB, hostMiB }
        : {
            weightsMiB: bd.host.weights + Math.round(bf.visionHost.weights),
            visionMiB: Math.round(bf.visionHost.weights),
            kvMiB: bd.host.kv,
            computeMiB: bd.host.compute + Math.round(bf.visionHost.compute),
            hostMiB
          }
    }
  }
  if (!bf.hasAny) return null
  const gpuWeights = Math.round(bf.mainGpu.weights)
  const visionWeights = Math.round(bf.visionGpu.weights)
  const gpuKv = Math.round(bf.mainGpu.kv + bf.visionGpu.kv)
  const gpuCompute = Math.round(bf.mainGpu.compute + bf.visionGpu.compute)
  const gpuTotal = gpuWeights + visionWeights + gpuKv + gpuCompute
  const hostMiB = Math.round(bf.mainHost.weights + bf.mainHost.kv + bf.mainHost.compute + bf.visionHost.weights + bf.visionHost.kv + bf.visionHost.compute)
  const onGpu = gpuTotal > 0
  return {
    totalMiB: onGpu ? gpuTotal : hostMiB,
    onGpu,
    breakdown: onGpu
      ? { weightsMiB: gpuWeights, visionMiB: visionWeights, kvMiB: gpuKv, computeMiB: gpuCompute, hostMiB }
      : {
          weightsMiB: Math.round(bf.mainHost.weights),
          visionMiB: Math.round(bf.visionHost.weights),
          kvMiB: Math.round(bf.mainHost.kv + bf.visionHost.kv),
          computeMiB: Math.round(bf.mainHost.compute + bf.visionHost.compute),
          hostMiB
        }
  }
}

export function runnerUsageEntry(
  r: Runner,
  meta: ModelMeta | null,
  tracker: LlamaMemoryTracker
): SystemUsage['loaded'][number] {
  const projectorMiB = r.mmprojPath && meta?.projectorBytes ? Math.round(meta.projectorBytes / MIB) : 0
  const measured = snapshotMemory(tracker, projectorMiB)
  if (measured) {
    return { id: r.id, name: r.name, aboutMiB: measured.totalMiB, onGpu: measured.onGpu, measured: true, breakdown: measured.breakdown }
  }
  const est = estimateRunnerMemory({
    fileBytes: meta?.fileBytes,
    projectorBytes: meta?.projectorBytes,
    kvBytesPerToken: meta?.kvBytesPerToken,
    contextSize: r.contextSize,
    kvQuant: r.kvQuant ?? 'f16',
    parallel: r.parallel ?? 1,
    gpuLayers: r.gpuLayers,
    hasVision: !!r.mmprojPath
  })
  return {
    id: r.id,
    name: r.name,
    aboutMiB: est.totalMiB,
    onGpu: est.onGpu,
    measured: false,
    breakdown: {
      weightsMiB: est.weightsMiB,
      visionMiB: est.visionMiB,
      kvMiB: est.kvMiB,
      computeMiB: est.computeMiB,
      hostMiB: est.onGpu ? 0 : est.totalMiB
    }
  }
}

export async function readSystemRamUsage(
  platform: NodeJS.Platform,
  home: string,
  exec: (file: string, args: string[], cwd: string) => Promise<{ stdout: string; stderr: string; code: number }>
): Promise<{ ramUsedMiB: number; ramTotalMiB: number }> {
  const ramTotalMiB = Math.round(totalmem() / 1024 / 1024)
  let ramUsedMiB = Math.round((totalmem() - freemem()) / 1024 / 1024)
  if (platform === 'darwin') {
    const vm = await exec('vm_stat', [], home).catch(absent(null, 'reading macOS memory'))
    const parsed = vm ? parseMacVmStat(vm.stdout) : null
    if (parsed) ramUsedMiB = Math.max(0, Math.min(ramTotalMiB, parsed.usedMiB))
  }
  return { ramUsedMiB, ramTotalMiB }
}
