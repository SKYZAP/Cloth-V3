import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveWriteTarget, type ToolkitIoOpts, type ToolkitToolOutput } from './io'
import { encodePngGray16, encodePngRgba, resizeRgba } from './png'

export const TERRAIN_PRESETS = ['alpine', 'canyon', 'island', 'dunes', 'hills', 'volcanic'] as const
export type TerrainPreset = (typeof TERRAIN_PRESETS)[number]

export interface TerrainGenerateArgs {
  outDir: string
  preset?: TerrainPreset
  size?: number
  seed?: number
  erosionSteps?: number
  worldSize?: number
  heightScale?: number
}

export interface TerrainMetadata {
  size: number
  worldSize: number
  heightScale: number
  minHeight: number
  maxHeight: number
  preset: TerrainPreset
  seed: number
  erosionSteps: number
  files: {
    heightmap: string
    heights: string
    normal: string
    splatmap: string
    preview: string
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)
  n = (n ^ (n >>> 13)) >>> 0
  n = Math.imul(n, 1274126177) >>> 0
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t)
}

function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = smooth(x - ix)
  const fy = smooth(y - iy)
  const a = hash2(ix, iy, seed)
  const b = hash2(ix + 1, iy, seed)
  const c = hash2(ix, iy + 1, seed)
  const d = hash2(ix + 1, iy + 1, seed)
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
}

function fbm(x: number, y: number, seed: number, octaves: number, lacunarity = 2.02, gain = 0.5): number {
  let sum = 0
  let amp = 0.5
  let norm = 0
  let freq = 1
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(x * freq, y * freq, seed + o * 101) * amp
    norm += amp
    freq *= lacunarity
    amp *= gain
  }
  return sum / norm
}

function ridged(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0
  let amp = 0.5
  let norm = 0
  let freq = 1
  for (let o = 0; o < octaves; o++) {
    const n = 1 - Math.abs(valueNoise(x * freq, y * freq, seed + o * 131) * 2 - 1)
    sum += n * n * amp
    norm += amp
    freq *= 2.08
    amp *= 0.5
  }
  return sum / norm
}

function samplePreset(u: number, v: number, preset: TerrainPreset, seed: number): number {
  const wx = fbm(u * 2.5, v * 2.5, seed + 17, 3) - 0.5
  const wy = fbm(u * 2.5 + 4.3, v * 2.5 + 1.9, seed + 53, 3) - 0.5
  const dx = u - 0.5
  const dy = v - 0.5
  const r = Math.hypot(dx, dy) * 2

  if (preset === 'alpine') {
    const base = fbm((u + wx * 0.25) * 3.2, (v + wy * 0.25) * 3.2, seed, 5)
    const ridge = ridged((u + wx * 0.18) * 4.0, (v + wy * 0.18) * 4.0, seed + 307, 5)
    return base * 0.35 + ridge * 0.65
  }
  if (preset === 'canyon') {
    const raw = fbm((u + wx * 0.35) * 3.0, (v + wy * 0.35) * 3.0, seed, 5)
    const steps = 6
    const scaled = raw * steps
    const terrace = Math.floor(scaled) + smooth(Math.min(1, (scaled - Math.floor(scaled)) * 2.4))
    const river = Math.abs(u - 0.5 + Math.sin(v * Math.PI * 2 + wx * 3.2) * 0.18)
    const carve = Math.max(0, 1 - river / 0.14)
    return Math.max(0, (terrace / steps) * 0.9 - carve * carve * 0.55)
  }
  if (preset === 'island') {
    const mask = Math.max(0, 1 - Math.pow(r * (0.95 + wx * 0.4), 2.1))
    const hills = fbm((u + wx * 0.2) * 4.0, (v + wy * 0.2) * 4.0, seed, 5) * 0.55 + ridged(u * 5.0, v * 5.0, seed + 89, 4) * 0.45
    return Math.pow(mask, 0.85) * (0.2 + 0.8 * hills)
  }
  if (preset === 'dunes') {
    const warp = fbm(u * 2.2, v * 2.2, seed + 41, 3) * 1.4
    const primary = 1 - Math.abs(Math.sin((u * 3.5 + v * 1.2 + warp) * Math.PI))
    const secondary = 1 - Math.abs(Math.sin((u * 7.0 - v * 2.5 + warp * 0.6) * Math.PI))
    const detail = fbm(u * 10, v * 10, seed + 211, 3) * 0.08
    return primary * 0.68 + secondary * 0.24 + detail
  }
  if (preset === 'volcanic') {
    const cr = Math.hypot(dx + wx * 0.08, dy + wy * 0.08) * 2
    const cone = Math.max(0, 1 - Math.pow(cr * 1.05, 1.35))
    const crater = cr < 0.24 ? (1 - cr / 0.24) * 0.48 : 0
    const ridges = ridged((u + wx * 0.2) * 5.0, (v + wy * 0.2) * 5.0, seed + 401, 4) * 0.25 * cone
    return Math.max(0, cone * 0.92 + ridges - crater)
  }
  return fbm((u + wx * 0.22) * 3.4, (v + wy * 0.22) * 3.4, seed, 5) * 0.85 + fbm(u * 8.0, v * 8.0, seed + 197, 3) * 0.15
}

function sampleHeightAndGrad(heights: Float32Array, size: number, x: number, y: number): { h: number; gx: number; gy: number } {
  const xi = Math.max(0, Math.min(size - 2, Math.floor(x)))
  const yi = Math.max(0, Math.min(size - 2, Math.floor(y)))
  const u = Math.max(0, Math.min(1, x - xi))
  const v = Math.max(0, Math.min(1, y - yi))
  const idx = yi * size + xi
  const h00 = heights[idx]
  const h10 = heights[idx + 1]
  const h01 = heights[idx + size]
  const h11 = heights[idx + size + 1]
  const gx = (h10 - h00) * (1 - v) + (h11 - h01) * v
  const gy = (h01 - h00) * (1 - u) + (h11 - h10) * u
  const h = h00 * (1 - u) * (1 - v) + h10 * u * (1 - v) + h01 * (1 - u) * v + h11 * u * v
  return { h, gx, gy }
}

function applyHydraulicErosion(heights: Float32Array, flow: Float32Array, size: number, steps: number, seed: number): void {
  if (steps <= 0) return
  const rand = mulberry32(seed ^ 0x9e3779b9)
  const inertia = 0.15
  const capacityFactor = 4.0
  const minCapacity = 0.008
  const erodeSpeed = 0.3
  const depositSpeed = 0.3
  const evaporateSpeed = 0.02
  const gravity = 4.0
  const maxLifetime = 36

  for (let i = 0; i < steps; i++) {
    let x = rand() * (size - 2)
    let y = rand() * (size - 2)
    let dirX = 0
    let dirY = 0
    let speed = 1
    let water = 1
    let sediment = 0

    for (let step = 0; step < maxLifetime; step++) {
      const xi = Math.floor(x)
      const yi = Math.floor(y)
      if (xi < 1 || yi < 1 || xi >= size - 2 || yi >= size - 2) break
      const u = x - xi
      const v = y - yi
      const idx = yi * size + xi

      const grad = sampleHeightAndGrad(heights, size, x, y)
      dirX = dirX * inertia - grad.gx * (1 - inertia)
      dirY = dirY * inertia - grad.gy * (1 - inertia)
      const len = Math.hypot(dirX, dirY)
      if (len < 1e-6) {
        const angle = rand() * Math.PI * 2
        dirX = Math.cos(angle)
        dirY = Math.sin(angle)
      } else {
        dirX /= len
        dirY /= len
      }

      const nextX = x + dirX
      const nextY = y + dirY
      if (nextX < 1 || nextY < 1 || nextX >= size - 2 || nextY >= size - 2) break

      flow[idx] += water * 0.2
      const nextH = sampleHeightAndGrad(heights, size, nextX, nextY).h
      const deltaH = nextH - grad.h
      const capacity = Math.max(-deltaH * speed * water * capacityFactor, minCapacity)

      if (sediment > capacity || deltaH > 0) {
        const deposit = deltaH > 0 ? Math.min(deltaH, sediment) : (sediment - capacity) * depositSpeed
        sediment -= deposit
        heights[idx] += deposit * (1 - u) * (1 - v)
        heights[idx + 1] += deposit * u * (1 - v)
        heights[idx + size] += deposit * (1 - u) * v
        heights[idx + size + 1] += deposit * u * v
      } else {
        const erode = Math.min((capacity - sediment) * erodeSpeed, -deltaH)
        const w00 = (1 - u) * (1 - v)
        const w10 = u * (1 - v)
        const w01 = (1 - u) * v
        const w11 = u * v
        heights[idx] -= erode * w00
        heights[idx + 1] -= erode * w10
        heights[idx + size] -= erode * w01
        heights[idx + size + 1] -= erode * w11
        sediment += erode
      }

      speed = Math.sqrt(Math.max(0.01, speed * speed + Math.max(-deltaH, 0) * gravity))
      water *= 1 - evaporateSpeed
      x = nextX
      y = nextY
    }
  }
}

function applyThermalErosion(heights: Float32Array, size: number, iterations: number): void {
  const talus = 1.6 / size
  const neighbors = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1]
  ]
  for (let it = 0; it < iterations; it++) {
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const idx = y * size + x
        const h = heights[idx]
        let maxDiff = 0
        let targetIdx = -1
        for (const [dx, dy] of neighbors) {
          const nIdx = (y + dy) * size + (x + dx)
          const diff = h - heights[nIdx]
          if (diff > maxDiff) {
            maxDiff = diff
            targetIdx = nIdx
          }
        }
        if (targetIdx >= 0 && maxDiff > talus) {
          const delta = (maxDiff - talus) * 0.35
          heights[idx] -= delta
          heights[targetIdx] += delta
        }
      }
    }
  }
}

function normalizeHeights(heights: Float32Array): { min: number; max: number } {
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < heights.length; i++) {
    if (heights[i] < min) min = heights[i]
    if (heights[i] > max) max = heights[i]
  }
  const span = Math.max(1e-6, max - min)
  for (let i = 0; i < heights.length; i++) heights[i] = (heights[i] - min) / span
  return { min, max }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function buildMaps(
  heights: Float32Array,
  flow: Float32Array,
  size: number,
  worldSize: number,
  heightScale: number
): { gray16: Uint16Array; worldHeights: Float32Array; normalRgba: Uint8Array; splatRgba: Uint8Array; previewRgba: Uint8Array } {
  const count = size * size
  const gray16 = new Uint16Array(count)
  const worldHeights = new Float32Array(count)
  const normalRgba = new Uint8Array(count * 4)
  const splatRgba = new Uint8Array(count * 4)
  const previewRgba = new Uint8Array(count * 4)

  let maxFlow = 0
  for (let i = 0; i < count; i++) if (flow[i] > maxFlow) maxFlow = flow[i]
  const flowScale = maxFlow > 1e-6 ? 1 / maxFlow : 0
  const cellSize = worldSize / Math.max(1, size - 1)
  const normalFactor = heightScale / (2 * cellSize)

  const sunX = -0.58
  const sunY = 0.64
  const sunZ = 0.50

  const at = (x: number, y: number): number => {
    const cx = Math.max(0, Math.min(size - 1, x))
    const cy = Math.max(0, Math.min(size - 1, y))
    return heights[cy * size + cx]
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const h = clamp01(heights[i])
      gray16[i] = Math.round(h * 65535)
      worldHeights[i] = h * heightScale

      const dx = (at(x + 1, y) - at(x - 1, y)) * normalFactor
      const dy = (at(x, y + 1) - at(x, y - 1)) * normalFactor
      const invLen = 1 / Math.hypot(dx, 1, dy)
      const nx = -dx * invLen
      const ny = invLen
      const nz = -dy * invLen

      const o = i * 4
      normalRgba[o] = Math.round((nx * 0.5 + 0.5) * 255)
      normalRgba[o + 1] = Math.round((-nz * 0.5 + 0.5) * 255)
      normalRgba[o + 2] = Math.round((ny * 0.5 + 0.5) * 255)
      normalRgba[o + 3] = 255

      const slope = 1 - ny
      const flowNorm = Math.pow(clamp01(flow[i] * flowScale * 3.0), 0.7)
      let wRock = clamp01((slope - 0.16) / 0.28)
      let wSnow = clamp01((h - 0.68) / 0.18) * (1 - wRock * 0.75)
      let wFlow = clamp01(flowNorm * (1 - wSnow * 0.8))
      let wGrass = Math.max(0.05, 1 - Math.max(wRock, wSnow, wFlow))
      const wSum = wGrass + wRock + wFlow + wSnow
      wGrass /= wSum
      wRock /= wSum
      wFlow /= wSum
      wSnow /= wSum

      const s0 = Math.round(wGrass * 255)
      const s1 = Math.round(wRock * 255)
      const s2 = Math.round(wFlow * 255)
      const s3 = Math.max(0, Math.min(255, 255 - s0 - s1 - s2))
      splatRgba[o] = s0
      splatRgba[o + 1] = s1
      splatRgba[o + 2] = s2
      splatRgba[o + 3] = s3

      const baseR = wGrass * 0.29 + wRock * 0.37 + wFlow * 0.22 + wSnow * 0.88
      const baseG = wGrass * 0.43 + wRock * 0.35 + wFlow * 0.31 + wSnow * 0.90
      const baseB = wGrass * 0.22 + wRock * 0.33 + wFlow * 0.24 + wSnow * 0.94
      const ndl = Math.max(0, nx * sunX + ny * sunY + nz * sunZ)
      const light = 0.24 + ndl * 0.86
      const contour = Math.abs(((h * 12) % 1) - 0.5) < 0.025 ? 0.92 : 1.0
      previewRgba[o] = Math.min(255, Math.round(baseR * light * contour * 255))
      previewRgba[o + 1] = Math.min(255, Math.round(baseG * light * contour * 255))
      previewRgba[o + 2] = Math.min(255, Math.round(baseB * light * contour * 255))
      previewRgba[o + 3] = 255
    }
  }
  return { gray16, worldHeights, normalRgba, splatRgba, previewRgba }
}

export async function terrainGenerate(args: TerrainGenerateArgs, io: ToolkitIoOpts): Promise<ToolkitToolOutput> {
  const preset: TerrainPreset = args.preset ?? 'alpine'
  const size = Math.max(64, Math.min(1024, Math.round(args.size ?? 256)))
  const seed = Math.round(args.seed ?? 42)
  const worldSize = Math.max(8, Math.min(8192, Number(args.worldSize ?? 256)))
  const heightScale = Math.max(1, Math.min(1000, Number(args.heightScale ?? 48)))
  const defaultErosion = Math.min(50_000, Math.round((size * size) / 2))
  const erosionSteps = Math.max(0, Math.min(200_000, Math.round(args.erosionSteps ?? defaultErosion)))

  const targetDir = await resolveWriteTarget(args.outDir, io)
  await mkdir(targetDir.absPath, { recursive: true })

  const heights = new Float32Array(size * size)
  const flow = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    const v = y / (size - 1)
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1)
      heights[y * size + x] = samplePreset(u, v, preset, seed)
    }
  }

  normalizeHeights(heights)
  applyHydraulicErosion(heights, flow, size, erosionSteps, seed)
  applyThermalErosion(heights, size, 2)
  normalizeHeights(heights)

  const maps = buildMaps(heights, flow, size, worldSize, heightScale)

  const heightmapPng = encodePngGray16(size, size, maps.gray16)
  const normalPng = encodePngRgba(size, size, maps.normalRgba)
  const splatPng = encodePngRgba(size, size, maps.splatRgba)
  const previewSide = Math.min(size, 512)
  const previewBytes =
    previewSide === size ? maps.previewRgba : resizeRgba(maps.previewRgba, size, size, previewSide, previewSide)
  const previewPng = encodePngRgba(previewSide, previewSide, previewBytes)
  const f32Buf = Buffer.from(maps.worldHeights.buffer, maps.worldHeights.byteOffset, maps.worldHeights.byteLength)

  const meta: TerrainMetadata = {
    size,
    worldSize,
    heightScale,
    minHeight: 0,
    maxHeight: heightScale,
    preset,
    seed,
    erosionSteps,
    files: {
      heightmap: 'heightmap.png',
      heights: 'heights.f32',
      normal: 'normal.png',
      splatmap: 'splatmap.png',
      preview: 'preview.png'
    }
  }

  const outputs: Array<[string, Buffer | string]> = [
    ['heightmap.png', heightmapPng],
    ['heights.f32', f32Buf],
    ['normal.png', normalPng],
    ['splatmap.png', splatPng],
    ['preview.png', previewPng],
    ['terrain.json', JSON.stringify(meta, null, 2)]
  ]
  const files: string[] = []
  for (const [name, data] of outputs) {
    const abs = join(targetDir.absPath, name)
    await writeFile(abs, data)
    if (targetDir.inWorkspace) io.onFile?.(abs)
    files.push(abs)
  }

  const text = [
    `OK generated ${preset} terrain ${size}x${size} in '${targetDir.displayPath}' (seed=${seed}, erosion=${erosionSteps}, world=${worldSize}m, height=${heightScale}m)`,
    `Files: heightmap.png (16-bit), heights.f32 (${maps.worldHeights.length} floats), normal.png, splatmap.png (R=grass G=rock B=flow A=snow), terrain.json, preview.png`
  ].join('\n')

  return {
    text,
    images: io.includeImages ? [{ data: previewPng.toString('base64'), mimeType: 'image/png' }] : [],
    files
  }
}
