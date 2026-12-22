export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hash2(ix: number, iy: number, seed: number): number {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

const wrap = (v: number, period: number): number => ((v % period) + period) % period

export function tileNoise(u: number, v: number, periodX: number, periodY: number, seed: number): number {
  const x = u * periodX
  const y = v * periodY
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const x0 = wrap(ix, periodX)
  const x1 = wrap(ix + 1, periodX)
  const y0 = wrap(iy, periodY)
  const y1 = wrap(iy + 1, periodY)
  const top = hash2(x0, y0, seed) * (1 - sx) + hash2(x1, y0, seed) * sx
  const bottom = hash2(x0, y1, seed) * (1 - sx) + hash2(x1, y1, seed) * sx
  return top * (1 - sy) + bottom * sy
}

export function tileFbm(u: number, v: number, period: number, octaves: number, seed: number, stretchY = 1): number {
  let sum = 0
  let amp = 0.5
  let norm = 0
  let p = period
  for (let o = 0; o < octaves; o++) {
    sum += tileNoise(u, v, p, Math.max(1, Math.round(p * stretchY)), seed + o * 97) * amp
    norm += amp
    amp *= 0.5
    p *= 2
  }
  return sum / norm
}

export function tileCells(u: number, v: number, period: number, seed: number): { distance: number; id: number } {
  const x = u * period
  const y = v * period
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  let distance = 9
  let id = 0
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = wrap(ix + i, period)
      const cy = wrap(iy + j, period)
      const px = ix + i + 0.5 + (hash2(cx, cy, seed) - 0.5) * 0.7
      const py = iy + j + 0.5 + (hash2(cx, cy, seed + 1) - 0.5) * 0.7
      const d = Math.hypot(x - px, y - py)
      if (d < distance) {
        distance = d
        id = hash2(cx, cy, seed + 2)
      }
    }
  }
  return { distance, id }
}

export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v))

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
