import type { FeaturedLocalModel, Hardware, LemonadeModel, ModelRef, Runner } from './types'
import { lemonadeRole } from './lemonade'
import { estimateLemonadeMemory, estimateRunnerMemory } from './run-memory'

export const PLAN_CONTEXT = 32768
const RAM_SHARE = 0.5
const GPU_SHARE = 0.95
const MIN_AGENT_GB = 3

export type Place = 'gpu' | 'ram' | 'too-big'

export interface MemoryRoom {
  machine: string | null
  totalGB: number
  gpuGB: number
  ramGB: number
  shared: boolean
}

export interface LocalChoice {
  key: string
  source: 'lemonade' | 'runner' | 'hub'
  id: string
  name: string
  ref: ModelRef | null
  installed: boolean
  downloadGB: number | null
  needGB: number
  place: Place
  tools: boolean | null
  vision: boolean
  featured: FeaturedLocalModel | null
}

export interface LocalPlan {
  room: MemoryRoom
  choices: LocalChoice[]
  big: LocalChoice[]
  tooBig: number
  best: LocalChoice | null
}

export const plainModelName = (id: string) => id.replace(/^user\./, '').replace(/[-_.]GGUF$/i, '')

export function memoryRoom(hw: Hardware): MemoryRoom {
  const gpu = hw.gpus[0]
  const shared = gpu?.vendor === 'apple'
  const machine = gpu ? gpu.name.replace(/\s*GPU$/i, '') : null
  return {
    machine,
    totalGB: hw.ramMiB / 1024,
    gpuGB: gpu ? (gpu.totalMiB / 1024) * (shared ? 1 : GPU_SHARE) : 0,
    ramGB: shared ? 0 : (hw.ramMiB / 1024) * RAM_SHARE,
    shared
  }
}

export function placeFor(needGB: number, room: MemoryRoom): Place {
  if (needGB <= room.gpuGB) return 'gpu'
  return needGB <= room.ramGB ? 'ram' : 'too-big'
}

export const roomGB = (room: MemoryRoom) => Math.max(room.gpuGB, room.ramGB)

export function lemonadeNeedGB(m: LemonadeModel, ctx?: number): number {
  const own = m.recipeOptions?.ctx_size
  const size = ctx ?? (typeof own === 'number' && own > 0 ? own : Math.min(PLAN_CONTEXT, m.maxContextWindow ?? PLAN_CONTEXT))
  return estimateLemonadeMemory(m, { ...m.recipeOptions, ctx_size: size }).totalMiB / 1024
}

export function featuredNeedGB(f: FeaturedLocalModel, contextSize = f.contextSize): number {
  const est = estimateRunnerMemory({
    contextSize,
    kvQuant: 'q8_0',
    hasVision: f.visionGB > 0,
    fallbackWeightsGB: f.weightsGB,
    fallbackVisionGB: f.visionGB,
    fallbackKvPer32K_f16: f.kvPer32K
  })
  return est.totalMiB / 1024
}

const gpuFirst = (a: LocalChoice, b: LocalChoice) => Number(b.place === 'gpu') - Number(a.place === 'gpu')
const canAct = (c: LocalChoice) => c.tools !== false && c.needGB >= MIN_AGENT_GB
const bigger = (a: LocalChoice, b: LocalChoice) => b.needGB - a.needGB

export function localPlan(input: { hardware: Hardware; lemonade: LemonadeModel[]; runners: Runner[]; featured: FeaturedLocalModel[]; runnerSizes?: Record<string, number> }): LocalPlan {
  const room = memoryRoom(input.hardware)
  const all: LocalChoice[] = []
  for (const m of input.lemonade) {
    if (lemonadeRole(m) !== 'chat') continue
    const installed = m.downloaded || m.loaded
    if (!installed && !m.suggested) continue
    if (!m.sizeGB) {
      if (installed) all.push({ key: `lemonade:${m.id}`, source: 'lemonade', id: m.id, name: plainModelName(m.id), ref: { providerId: 'run-lemonade', modelId: m.id }, installed, downloadGB: null, needGB: 0, place: 'gpu', tools: hasTools(m), vision: m.labels.includes('vision'), featured: null })
      continue
    }
    const needGB = lemonadeNeedGB(m)
    all.push({
      key: `lemonade:${m.id}`,
      source: 'lemonade',
      id: m.id,
      name: plainModelName(m.id),
      ref: { providerId: 'run-lemonade', modelId: m.id },
      installed,
      downloadGB: installed ? null : m.sizeGB,
      needGB,
      place: placeFor(needGB, room),
      tools: hasTools(m),
      vision: m.labels.includes('vision'),
      featured: null
    })
  }
  for (const r of input.runners) {
    const f = input.featured.find((x) => x.id === r.builtin) ?? null
    if (r.modelPath ? (r.mode ?? 'chat') !== 'chat' || !r.useInChats : f?.backend !== 'prism') continue
    const bytes = input.runnerSizes?.[r.id]
    const needGB = f ? featuredNeedGB(f, r.contextSize) : bytes ? estimateRunnerMemory({ fileBytes: bytes, contextSize: r.contextSize, kvQuant: r.kvQuant }).totalMiB / 1024 : 0
    all.push({
      key: `runner:${r.id}`,
      source: 'runner',
      id: r.id,
      name: r.name,
      ref: { providerId: `run-${r.id}`, modelId: r.alias },
      installed: !!r.modelPath,
      downloadGB: r.modelPath || !f ? null : f.weightsGB + f.visionGB,
      needGB,
      place: placeFor(needGB, room),
      tools: f ? true : null,
      vision: !!r.mmprojPath || !!f?.visionGB,
      featured: f
    })
  }
  for (const f of input.featured) {
    if (f.backend !== 'lemonade' || input.lemonade.some((m) => (m.downloaded || m.loaded) && m.checkpoint?.includes(f.repo))) continue
    const needGB = featuredNeedGB(f)
    all.push({ key: `hub:${f.id}`, source: 'hub', id: f.id, name: f.name, ref: null, installed: false, downloadGB: f.weightsGB + f.visionGB, needGB, place: placeFor(needGB, room), tools: true, vision: f.visionGB > 0, featured: f })
  }
  const fitting = all.filter((c) => c.place !== 'too-big')
  const installed = fitting.filter((c) => c.installed).sort((a, b) => gpuFirst(a, b) || Number(canAct(b)) - Number(canAct(a)) || bigger(a, b))
  const others = fitting.filter((c) => !c.installed).sort((a, b) => gpuFirst(a, b) || Number(canAct(b)) - Number(canAct(a)) || Number(!!b.featured) - Number(!!a.featured) || bigger(a, b))
  const big = all.filter((c) => c.place === 'too-big').sort((a, b) => a.needGB - b.needGB)
  const best = installed.find(canAct) ?? others.find(canAct) ?? installed[0] ?? others[0] ?? null
  return { room, choices: [...installed, ...others], big, tooBig: big.length, best }
}

function hasTools(m: LemonadeModel): boolean | null {
  const labels = m.labels.map((l) => l.toLowerCase())
  return labels.some((l) => l === 'tool-calling' || l === 'tools') ? true : null
}
