import { faceNormal, type SceneTriangles } from './bake-scene'
import type { Vec3 } from './level-plan'

export interface Atlas {
  width: number
  height: number
  uv1: Float32Array
  chartOf: Int32Array
  charts: number
  texelAt: Int32Array
  position: Float32Array
  normal: Float32Array
  chart: Int32Array
  texels: number
}

const MAX_SIDE = 4096
const PAD = 2

class Groups {
  private readonly parent: Int32Array

  constructor(n: number) {
    this.parent = Int32Array.from({ length: n }, (_, i) => i)
  }

  root(i: number): number {
    while (this.parent[i] !== i) i = this.parent[i] = this.parent[this.parent[i]]
    return i
  }

  join(a: number, b: number): void {
    this.parent[this.root(a)] = this.root(b)
  }
}

function findCharts(tri: SceneTriangles): { chartOf: Int32Array; normals: Vec3[] } {
  const p = tri.position
  const face = Array.from({ length: tri.count }, (_, t) => faceNormal(p, t))
  const flat = new Groups(tri.count)
  const partOf = new Int32Array(tri.count)
  tri.parts.forEach((part, i) => partOf.fill(i, part.first, part.first + part.count))
  const lines = new Map<string, { t: number; a: number; b: number }[]>()
  const shared = new Map<string, number[]>()
  const q = (v: number): number => Math.round(v * 2000) + 0
  for (let t = 0; t < tri.count; t++) {
    const n = face[t]
    for (let k = 0; k < 3; k++) {
      const a = t * 9 + k * 3
      const b = t * 9 + ((k + 1) % 3) * 3
      const d = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]]
      const len = Math.hypot(d[0], d[1], d[2])
      if (len < 1e-7) continue
      const lead = d.findIndex((v) => Math.abs(v) > len * 1e-3)
      const s = (d[lead] < 0 ? -1 : 1) / len
      const u = d.map((v) => v * s)
      const along = p[a] * u[0] + p[a + 1] * u[1] + p[a + 2] * u[2]
      const foot = [0, 1, 2].map((c) => p[a + c] - u[c] * along)
      const end = p[b] * u[0] + p[b + 1] * u[1] + p[b + 2] * u[2]
      const line = `${partOf[t]}|${n.map((v) => Math.round(v * 200) + 0)}|${u.map((v) => Math.round(v * 500) + 0)}|${foot.map((v) => Math.round(v * 500) + 0)}`
      const onLine = lines.get(line)
      const entry = { t, a: Math.min(along, end), b: Math.max(along, end) }
      if (onLine) onLine.push(entry)
      else lines.set(line, [entry])
      const ka = `${q(p[a])},${q(p[a + 1])},${q(p[a + 2])}`
      const kb = `${q(p[b])},${q(p[b + 1])},${q(p[b + 2])}`
      const key = `${partOf[t]}|${ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`}`
      const both = shared.get(key)
      if (both) both.push(t)
      else shared.set(key, [t])
    }
  }
  for (const edges of lines.values()) {
    edges.sort((x, y) => x.a - y.a)
    let reach = edges[0]
    for (const e of edges.slice(1)) {
      if (e.a < reach.b - 1e-4) flat.join(e.t, reach.t)
      if (e.b > reach.b) reach = e
    }
  }
  const members = new Map<number, number[]>()
  for (let t = 0; t < tri.count; t++) {
    const r = flat.root(t)
    const list = members.get(r)
    if (list) list.push(t)
    else members.set(r, [t])
  }
  const near = new Map<number, Set<number>>()
  for (const ts of shared.values()) {
    if (ts.length !== 2) continue
    const [a, b] = [flat.root(ts[0]), flat.root(ts[1])]
    if (a === b) continue
    for (const [x, y] of [[a, b], [b, a]]) {
      const set = near.get(x)
      if (set) set.add(y)
      else near.set(x, new Set([y]))
    }
  }
  const chartOf = new Int32Array(tri.count).fill(-1)
  const normals: Vec3[] = []
  const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  for (const r of [...members.keys()].sort((a, b) => members.get(b)!.length - members.get(a)!.length)) {
    if (chartOf[members.get(r)![0]] >= 0) continue
    const id = normals.push(face[r]) - 1
    const queue = [r]
    members.get(r)!.forEach((t) => (chartOf[t] = id))
    while (queue.length) {
      const c = queue.pop()!
      for (const o of near.get(c) ?? []) {
        if (chartOf[members.get(o)![0]] >= 0 || dot(face[o], face[r]) < 0.77 || dot(face[o], face[c]) < 0.77) continue
        members.get(o)!.forEach((t) => (chartOf[t] = id))
        queue.push(o)
      }
    }
  }
  return { chartOf, normals }
}

export function buildAtlas(tri: SceneTriangles, texel: number): Atlas {
  const { chartOf, normals } = findCharts(tri)
  const p = tri.position
  const box = normals.map((n) => {
    const side = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [n[2], 0, -n[0]]
    const l = Math.hypot(side[0], side[1], side[2])
    const u = side.map((v) => v / l)
    const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]]
    return { u, v, u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity, x: 0, y: 0, w: 0, h: 0 }
  })
  const flat = new Float32Array(tri.count * 6)
  for (let t = 0; t < tri.count; t++) {
    const b = box[chartOf[t]]
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3
      const a = p[o] * b.u[0] + p[o + 1] * b.u[1] + p[o + 2] * b.u[2]
      const c = p[o] * b.v[0] + p[o + 1] * b.v[1] + p[o + 2] * b.v[2]
      flat[t * 6 + k * 2] = a
      flat[t * 6 + k * 2 + 1] = c
      b.u0 = Math.min(b.u0, a)
      b.u1 = Math.max(b.u1, a)
      b.v0 = Math.min(b.v0, c)
      b.v1 = Math.max(b.v1, c)
    }
  }
  for (const b of box) {
    b.w = Math.max(1, Math.ceil((b.u1 - b.u0) / texel - 1e-3))
    b.h = Math.max(1, Math.ceil((b.v1 - b.v0) / texel - 1e-3))
  }
  const order = [...box].sort((a, b) => b.h - a.h || b.w - a.w)
  const area = order.reduce((n, b) => n + (b.w + PAD) * (b.h + PAD), 0)
  const width = Math.max(Math.max(...order.map((b) => b.w + PAD)), Math.ceil(Math.sqrt(area) * 1.05))
  let [x, y, row] = [0, 0, 0]
  for (const b of order) {
    if (x + b.w + PAD > width) [x, y, row] = [0, y + row, 0]
    b.x = x + PAD / 2
    b.y = y + PAD / 2
    x += b.w + PAD
    row = Math.max(row, b.h + PAD)
  }
  const height = y + row
  if (Math.max(width, height) > MAX_SIDE) throw new Error(`At ${texel} m per texel the lightmap would be ${width} × ${height}; the limit is ${MAX_SIDE}. Raise texel.`)

  const uv1 = new Float32Array(tri.count * 6)
  const owner = new Int32Array(width * height).fill(-1)
  const miss = new Float32Array(width * height).fill(Infinity)
  const weights = new Float32Array(width * height * 3)
  for (let t = 0; t < tri.count; t++) {
    const b = box[chartOf[t]]
    const px = [0, 0, 0]
    const py = [0, 0, 0]
    for (let k = 0; k < 3; k++) {
      px[k] = b.x + ((flat[t * 6 + k * 2] - b.u0) / Math.max(1e-9, b.u1 - b.u0)) * b.w
      py[k] = b.y + ((flat[t * 6 + k * 2 + 1] - b.v0) / Math.max(1e-9, b.v1 - b.v0)) * b.h
      uv1[t * 6 + k * 2] = px[k] / width
      uv1[t * 6 + k * 2 + 1] = py[k] / height
    }
    const det = (py[1] - py[2]) * (px[0] - px[2]) + (px[2] - px[1]) * (py[0] - py[2])
    if (Math.abs(det) < 1e-9) continue
    const [x0, x1] = [Math.max(b.x, Math.floor(Math.min(...px) - 0.5)), Math.min(b.x + b.w - 1, Math.ceil(Math.max(...px)))]
    const [y0, y1] = [Math.max(b.y, Math.floor(Math.min(...py) - 0.5)), Math.min(b.y + b.h - 1, Math.ceil(Math.max(...py)))]
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const at = j * width + i
        if (miss[at] === 0) continue
        const cx = i + 0.5
        const cy = j + 0.5
        const w0 = ((py[1] - py[2]) * (cx - px[2]) + (px[2] - px[1]) * (cy - py[2])) / det
        const w1 = ((py[2] - py[0]) * (cx - px[2]) + (px[0] - px[2]) * (cy - py[2])) / det
        let w = [w0, w1, 1 - w0 - w1]
        let far = 0
        if (Math.min(...w) < -1e-5) {
          far = Infinity
          for (let k = 0; k < 3; k++) {
            const n = (k + 1) % 3
            const [ex, ey] = [px[n] - px[k], py[n] - py[k]]
            const f = Math.max(0, Math.min(1, ((cx - px[k]) * ex + (cy - py[k]) * ey) / Math.max(1e-12, ex * ex + ey * ey)))
            const d = Math.hypot(cx - px[k] - ex * f, cy - py[k] - ey * f)
            if (d >= far) continue
            far = d
            w = [0, 0, 0]
            w[k] = 1 - f
            w[n] = f
          }
          if (far > 0.75) continue
        }
        if (far >= miss[at]) continue
        miss[at] = far
        owner[at] = t
        weights.set(w, at * 3)
      }
    }
  }
  const texelAt = new Int32Array(width * height).fill(-1)
  let texels = 0
  for (let i = 0; i < owner.length; i++) if (owner[i] >= 0) texelAt[i] = texels++
  const position = new Float32Array(texels * 3)
  const normal = new Float32Array(texels * 3)
  const chart = new Int32Array(texels)
  for (let i = 0; i < owner.length; i++) {
    const n = texelAt[i]
    if (n < 0) continue
    const o = owner[i] * 9
    const w = weights.subarray(i * 3, i * 3 + 3)
    const nor = [0, 0, 0]
    for (let c = 0; c < 3; c++) {
      position[n * 3 + c] = p[o + c] * w[0] + p[o + 3 + c] * w[1] + p[o + 6 + c] * w[2]
      nor[c] = tri.normal[o + c] * w[0] + tri.normal[o + 3 + c] * w[1] + tri.normal[o + 6 + c] * w[2]
    }
    const l = Math.hypot(nor[0], nor[1], nor[2]) || 1
    for (let c = 0; c < 3; c++) normal[n * 3 + c] = nor[c] / l
    chart[n] = chartOf[owner[i]]
  }
  return { width, height, uv1, chartOf, charts: normals.length, texelAt, position, normal, chart, texels }
}

export function smoothTexels(atlas: Atlas, values: Float32Array, size: number, radius: number, skip: Uint8Array): void {
  const { width, height, texelAt, chart } = atlas
  const source = values.slice()
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = texelAt[y * width + x]
      if (t < 0) continue
      let total = 0
      const sum = new Array<number>(size).fill(0)
      for (let j = Math.max(0, y - radius); j <= Math.min(height - 1, y + radius); j++) {
        for (let i = Math.max(0, x - radius); i <= Math.min(width - 1, x + radius); i++) {
          const o = texelAt[j * width + i]
          if (o < 0 || chart[o] !== chart[t] || skip[o]) continue
          const w = Math.exp((-((i - x) ** 2 + (j - y) ** 2) * 1.5) / (radius * radius))
          total += w
          for (let c = 0; c < size; c++) sum[c] += source[o * size + c] * w
        }
      }
      if (total) for (let c = 0; c < size; c++) values[t * size + c] = sum[c] / total
    }
  }
}

export function spreadImage(atlas: Atlas, values: Float32Array, size: number, skip: Uint8Array): Float32Array {
  const { width, height, texelAt } = atlas
  const out = new Float32Array(width * height * size)
  const known = new Uint8Array(width * height)
  for (let i = 0; i < texelAt.length; i++) {
    const t = texelAt[i]
    if (t < 0 || skip[t]) continue
    known[i] = 1
    for (let c = 0; c < size; c++) out[i * size + c] = values[t * size + c]
  }
  for (let round = 0; round < 4; round++) {
    const before = known.slice()
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = y * width + x
        if (before[at]) continue
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const [i, j] = [x + dx, y + dy]
          if (i < 0 || j < 0 || i >= width || j >= height || !before[j * width + i]) continue
          for (let c = 0; c < size; c++) out[at * size + c] = out[(j * width + i) * size + c]
          known[at] = 1
          break
        }
      }
    }
  }
  return out
}
