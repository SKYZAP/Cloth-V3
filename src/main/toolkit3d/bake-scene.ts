import type { Document, Material, Node, Primitive } from '@gltf-transform/core'
import type { EmissiveStrength } from '@gltf-transform/extensions'
import { srgbToLinear } from './color'
import type { Vec3 } from './level-plan'
import { decodeImageRgba } from './pbr'

export interface Part {
  node: Node
  prim: Primitive
  first: number
  count: number
  blocks: boolean
}

export interface SceneTriangles {
  parts: Part[]
  count: number
  position: Float32Array
  normal: Float32Array
  uv1: Float32Array | null
  albedo: Float32Array
  emissive: Float32Array
  sided: Uint8Array
  blocks: Uint8Array
  group: string[]
}

const MAX_TRIANGLES = 400_000

function averageColor(material: Material | null, cache: Map<unknown, Vec3>): Vec3 {
  const factor = material?.getBaseColorFactor() ?? [1, 1, 1, 1]
  const texture = material?.getBaseColorTexture()
  const image = texture?.getImage()
  let average: Vec3 = [1, 1, 1]
  if (texture && image) {
    const known = cache.get(texture)
    if (known) average = known
    else {
      const img = decodeImageRgba(Buffer.from(image))
      const sum = [0, 0, 0]
      let weight = 0
      const step = Math.max(1, Math.floor((img.width * img.height) / 16384))
      for (let i = 0; i < img.width * img.height; i += step) {
        const a = img.data[i * 4 + 3] / 255
        for (let c = 0; c < 3; c++) sum[c] += srgbToLinear(img.data[i * 4 + c] / 255) * a
        weight += a
      }
      average = sum.map((s) => s / Math.max(1e-6, weight)) as Vec3
      cache.set(texture, average)
    }
  }
  const metal = material && !material.getMetallicRoughnessTexture() ? material.getMetallicFactor() : 0
  return average.map((a, i) => Math.min(0.95, a * factor[i]) * (1 - metal * 0.4)) as Vec3
}

export function readScene(doc: Document): SceneTriangles {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]
  if (!scene) throw new Error('The .glb has no scene')
  const parts: Part[] = []
  let count = 0
  scene.traverse((node) => {
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const pos = prim.getAttribute('POSITION')
      if (!pos || prim.getMode() !== 4) continue
      const n = Math.floor((prim.getIndices()?.getCount() ?? pos.getCount()) / 3)
      const material = prim.getMaterial()
      parts.push({ node, prim, first: count, count: n, blocks: !material || material.getAlphaMode() !== 'BLEND' })
      count += n
    }
  })
  if (!count) throw new Error('The .glb has no triangles')
  if (count > MAX_TRIANGLES) throw new Error(`The scene has ${count} triangles; the limit is ${MAX_TRIANGLES}. Use fewer or simpler props.`)
  const out: SceneTriangles = {
    parts,
    count,
    position: new Float32Array(count * 9),
    normal: new Float32Array(count * 9),
    uv1: parts.every((p) => p.prim.getAttribute('TEXCOORD_1')) ? new Float32Array(count * 6) : null,
    albedo: new Float32Array(count * 3),
    emissive: new Float32Array(count * 3),
    sided: new Uint8Array(count),
    blocks: new Uint8Array(count),
    group: new Array<string>(count).fill('')
  }
  const colors = new Map<unknown, Vec3>()
  for (const part of parts) {
    const { prim } = part
    const m = part.node.getWorldMatrix()
    const pos = prim.getAttribute('POSITION')!
    const nor = prim.getAttribute('NORMAL')
    const uv = out.uv1 && prim.getAttribute('TEXCOORD_1')
    const idx = prim.getIndices()
    const material = prim.getMaterial()
    const color = averageColor(material, colors)
    const strength = material?.getExtension<EmissiveStrength>('KHR_materials_emissive_strength')?.getEmissiveStrength() ?? 1
    const glow = material?.getEmissiveTexture() ? [0, 0, 0] : (material?.getEmissiveFactor() ?? [0, 0, 0]).map((e) => e * strength)
    const extra = material?.getExtras().lightGroup
    const cof = [m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8], m[2] * m[9] - m[1] * m[10], m[0] * m[10] - m[2] * m[8], m[1] * m[8] - m[0] * m[9], m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4]]
    const flip = m[0] * cof[0] + m[1] * cof[1] + m[2] * cof[2] < 0
    const el = [0, 0, 0]
    for (let t = 0; t < part.count; t++) {
      const at = part.first + t
      for (let k = 0; k < 3; k++) {
        const v = idx ? idx.getScalar(t * 3 + k) : t * 3 + k
        const slot = flip && k ? 3 - k : k
        const o = at * 9 + slot * 3
        pos.getElement(v, el)
        for (let c = 0; c < 3; c++) out.position[o + c] = m[c] * el[0] + m[4 + c] * el[1] + m[8 + c] * el[2] + m[12 + c]
        if (nor) {
          nor.getElement(v, el)
          const n = [0, 1, 2].map((c) => cof[c] * el[0] + cof[3 + c] * el[1] + cof[6 + c] * el[2])
          const len = (Math.hypot(n[0], n[1], n[2]) || 1) * (flip ? -1 : 1)
          for (let c = 0; c < 3; c++) out.normal[o + c] = n[c] / len
        }
        if (uv && out.uv1) {
          uv.getElement(v, el)
          out.uv1[at * 6 + slot * 2] = el[0]
          out.uv1[at * 6 + slot * 2 + 1] = el[1]
        }
      }
      const g = faceNormal(out.position, at)
      for (let k = 0; k < 3; k++) {
        const o = at * 9 + k * 3
        const facing = out.normal[o] * g[0] + out.normal[o + 1] * g[1] + out.normal[o + 2] * g[2]
        if (!nor || facing < 0.2) out.normal.set(g, o)
      }
      out.albedo.set(color, at * 3)
      out.emissive.set(glow, at * 3)
      out.sided[at] = material?.getDoubleSided() ? 1 : 0
      out.blocks[at] = part.blocks ? 1 : 0
      if (glow.some((e) => e > 0)) out.group[at] = typeof extra === 'string' && extra ? extra : 'steady'
    }
  }
  return out
}

export function faceNormal(p: Float32Array, t: number): Vec3 {
  const o = t * 9
  const [ax, ay, az] = [p[o + 3] - p[o], p[o + 4] - p[o + 1], p[o + 5] - p[o + 2]]
  const [bx, by, bz] = [p[o + 6] - p[o], p[o + 7] - p[o + 1], p[o + 8] - p[o + 2]]
  const n: Vec3 = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]
  const len = Math.hypot(...n) || 1
  return [n[0] / len, n[1] / len, n[2] / len]
}

export function buildBvh(tri: SceneTriangles): { nodes: Float32Array; links: Int32Array; order: Int32Array } {
  const list: number[] = []
  for (let t = 0; t < tri.count; t++) if (tri.blocks[t]) list.push(t)
  if (!list.length) throw new Error('The scene has no solid surfaces')
  const order = Int32Array.from(list)
  const center = new Float32Array(tri.count * 3)
  for (const t of list) for (let c = 0; c < 3; c++) center[t * 3 + c] = (tri.position[t * 9 + c] + tri.position[t * 9 + 3 + c] + tri.position[t * 9 + 6 + c]) / 3
  const nodes: number[] = []
  const links: number[] = []
  const push = (): number => {
    nodes.push(0, 0, 0, 0, 0, 0)
    links.push(0, 0, 0)
    return links.length / 3 - 1
  }
  const work: [number, number, number][] = [[push(), 0, order.length]]
  while (work.length) {
    const [n, from, to] = work.pop()!
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    const cl = [Infinity, Infinity, Infinity]
    const ch = [-Infinity, -Infinity, -Infinity]
    for (let i = from; i < to; i++) {
      const t = order[i]
      for (let c = 0; c < 3; c++) {
        for (let k = 0; k < 3; k++) {
          const v = tri.position[t * 9 + k * 3 + c]
          if (v < lo[c]) lo[c] = v
          if (v > hi[c]) hi[c] = v
        }
        cl[c] = Math.min(cl[c], center[t * 3 + c])
        ch[c] = Math.max(ch[c], center[t * 3 + c])
      }
    }
    for (let c = 0; c < 3; c++) {
      nodes[n * 6 + c] = lo[c] - 1e-5
      nodes[n * 6 + 3 + c] = hi[c] + 1e-5
    }
    const span = [0, 1, 2].map((c) => ch[c] - cl[c])
    const axis = span.indexOf(Math.max(...span))
    if (to - from <= 3 || span[axis] < 1e-6) {
      links[n * 3] = from
      links[n * 3 + 1] = to - from
      continue
    }
    const bins = 12
    const boxes = Array.from({ length: bins }, () => ({ n: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }))
    const binOf = (t: number): number => Math.min(bins - 1, Math.floor(((center[t * 3 + axis] - cl[axis]) / span[axis]) * bins))
    const grow = (b: { lo: number[]; hi: number[] }, l: ArrayLike<number>, h: ArrayLike<number>): void => {
      for (let c = 0; c < 3; c++) {
        b.lo[c] = Math.min(b.lo[c], l[c])
        b.hi[c] = Math.max(b.hi[c], h[c])
      }
    }
    for (let i = from; i < to; i++) {
      const t = order[i]
      const b = boxes[binOf(t)]
      b.n++
      for (let k = 0; k < 3; k++) {
        const v = tri.position.subarray(t * 9 + k * 3, t * 9 + k * 3 + 3)
        grow(b, v, v)
      }
    }
    const area = (b: { lo: number[]; hi: number[] }): number => {
      const [x, y, z] = [0, 1, 2].map((c) => Math.max(0, b.hi[c] - b.lo[c]))
      return x * y + y * z + z * x
    }
    let bestCost = Infinity
    let split = 0
    for (let k = 1; k < bins; k++) {
      const l = { n: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }
      const r = { n: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }
      boxes.forEach((b, i) => {
        if (!b.n) return
        const side = i < k ? l : r
        side.n += b.n
        grow(side, b.lo, b.hi)
      })
      if (!l.n || !r.n) continue
      const cost = l.n * area(l) + r.n * area(r)
      if (cost < bestCost) {
        bestCost = cost
        split = k
      }
    }
    let mid = from
    for (let i = from; i < to; i++) {
      if (binOf(order[i]) >= split) continue
      const t = order[i]
      order[i] = order[mid]
      order[mid++] = t
    }
    const left = push()
    const right = push()
    links[n * 3] = left
    links[n * 3 + 2] = axis
    work.push([left, from, mid], [right, mid, to])
  }
  return { nodes: Float32Array.from(nodes), links: Int32Array.from(links), order }
}
