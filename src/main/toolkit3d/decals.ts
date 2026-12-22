import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, extname } from 'node:path'
import type { Document } from '@gltf-transform/core'
import { faceNormal, readScene, type SceneTriangles } from './bake-scene'
import { parseColor, type Rgb } from './color'
import { createIo } from './gltf'
import { formatBytes, resolveReadTarget, resolveWriteTarget, type ToolkitIoOpts, type ToolkitToolOutput } from './io'
import type { Vec3 } from './level-plan'
import { clamp01, mulberry32, smoothstep, tileFbm, tileNoise } from './noise'
import { decodeImageRgba } from './pbr'
import { encodePngRgba } from './png'

export const DECAL_KINDS = ['stain', 'drip', 'scuff', 'crack', 'grime', 'mould', 'puddle', 'sign', 'image'] as const
export type DecalKind = (typeof DECAL_KINDS)[number]
export const DECAL_SURFACES = ['floor', 'wall', 'ceiling'] as const
export type DecalSurface = (typeof DECAL_SURFACES)[number]

export interface DecalSpec {
  kind: DecalKind
  at?: Vec3
  surface?: DecalSurface
  count?: number
  size?: [number, number]
  rotation?: number
  color?: string
  opacity?: number
  text?: string
  image?: string
}

export interface DecalArgs {
  path: string
  outPath: string
  decals: DecalSpec[]
  seed?: number
}

interface Placement {
  center: Vec3
  normal: Vec3
}

const PIXELS = 256
const VARIANTS = 3
const LOOK: Record<Exclude<DecalKind, 'sign' | 'image'>, { color: string; size: [number, number]; surface: DecalSurface; opacity: number }> = {
  stain: { color: '#7a5a34', size: [0.9, 0.9], surface: 'ceiling', opacity: 0.6 },
  drip: { color: '#4d4232', size: [0.5, 1.4], surface: 'wall', opacity: 0.5 },
  scuff: { color: '#25211e', size: [0.7, 0.35], surface: 'wall', opacity: 0.45 },
  crack: { color: '#1f1c1a', size: [0.8, 0.8], surface: 'wall', opacity: 0.7 },
  grime: { color: '#38301f', size: [1.4, 1], surface: 'floor', opacity: 0.45 },
  mould: { color: '#262c22', size: [0.8, 0.8], surface: 'wall', opacity: 0.65 },
  puddle: { color: '#120e0c', size: [1.6, 1.3], surface: 'floor', opacity: 0.6 }
}

function coverage(kind: keyof typeof LOOK, x: number, y: number, seed: number): number {
  const u = x * 2 - 1
  const v = y * 2 - 1
  const wobble = (tileFbm(x, y, 4, 4, seed) - 0.5) * 0.7
  const r = Math.hypot(u, v) + wobble
  const fade = smoothstep(1, 0.86, Math.max(Math.abs(u), Math.abs(v)))
  if (kind === 'stain') return fade * Math.max(smoothstep(0.75, 0.55, r) * (0.25 + 0.45 * tileFbm(x, y, 6, 3, seed + 4)), smoothstep(0.08, 0.01, Math.abs(r - 0.66)) * 0.95, smoothstep(0.05, 0.01, Math.abs(r - 0.42)) * 0.5)
  if (kind === 'drip') {
    const lane = tileFbm(x + (tileFbm(0.5, y, 3, 2, seed + 6) - 0.5) * 0.03, 0.5, 10, 4, seed)
    const streak = smoothstep(0.42, 0.66, lane) * (0.45 + 0.55 * tileFbm(x, y, 32, 2, seed + 2, 0.15))
    return smoothstep(1, 0.45, Math.abs(u)) * streak * smoothstep(1, 0.05, y / smoothstep(0.3, 0.75, lane)) * smoothstep(0, 0.06, y)
  }
  if (kind === 'scuff') return fade * smoothstep(0.62, 0.85, tileNoise(x + y * 0.4, y, 3, 26, seed)) * smoothstep(0.45, 0.62, tileFbm(x, y, 5, 3, seed + 3)) * smoothstep(1, 0.4, Math.hypot(u, v))
  if (kind === 'crack') {
    const main = Math.abs(v + (tileFbm(x, 0.5, 4, 6, seed) - 0.5) * 1.6)
    const branch = Math.abs(u - 0.1 + (tileFbm(0.5, y, 5, 5, seed + 9) - 0.5) * 1.4)
    return smoothstep(1, 0.75, Math.abs(u)) * Math.max(smoothstep(0.02, 0.006, main), v > 0 ? smoothstep(0.014, 0.004, branch) * smoothstep(0.8, 0.3, v) : 0)
  }
  if (kind === 'grime') return fade * smoothstep(1, 0.2, Math.hypot(u, v)) * smoothstep(0.35, 0.7, tileFbm(x, y, 5, 5, seed))
  if (kind === 'puddle') return fade * smoothstep(0.78, 0.55, r)
  return fade * smoothstep(0.95, 0.3, r) * smoothstep(0.52, 0.66, tileFbm(x, y, 18, 4, seed + 5))
}

function paintDecal(kind: keyof typeof LOOK, color: Rgb, opacity: number, seed: number): Uint8Array {
  const px = new Uint8Array(PIXELS * PIXELS * 4)
  for (let y = 0; y < PIXELS; y++) {
    for (let x = 0; x < PIXELS; x++) {
      const [u, v] = [(x + 0.5) / PIXELS, (y + 0.5) / PIXELS]
      const o = (y * PIXELS + x) * 4
      const tone = 0.8 + 0.4 * tileFbm(u, v, 8, 3, seed + 20)
      for (let c = 0; c < 3; c++) px[o + c] = Math.round(clamp01(color[c] * tone) * 255)
      px[o + 3] = Math.round(clamp01(coverage(kind, u, v, seed) * opacity) * 255)
    }
  }
  return encodePngRgba(PIXELS, PIXELS, px)
}

const surfaceOf = (n: Vec3): DecalSurface | null => (n[1] > 0.7 ? 'floor' : n[1] < -0.7 ? 'ceiling' : Math.abs(n[1]) < 0.3 ? 'wall' : null)
const sub = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const cornerOf = (tri: SceneTriangles, t: number, k: number): Vec3 => [tri.position[t * 9 + k * 3], tri.position[t * 9 + k * 3 + 1], tri.position[t * 9 + k * 3 + 2]]

function closest(tri: SceneTriangles, usable: number[], p: Vec3): Placement & { distance: number } {
  let best: (Placement & { distance: number }) | null = null
  for (const t of usable) {
    const [a, b, c] = [cornerOf(tri, t, 0), cornerOf(tri, t, 1), cornerOf(tri, t, 2)]
    const n = faceNormal(tri.position, t)
    const height = dot(sub(p, a), n)
    if (best && Math.abs(height) >= best.distance) continue
    let q: Vec3 = [p[0] - n[0] * height, p[1] - n[1] * height, p[2] - n[2] * height]
    const edges: [Vec3, Vec3][] = [[a, b], [b, c], [c, a]]
    if (edges.some(([s, e]) => dot(cross(sub(e, s), sub(q, s)), n) < 0)) {
      let near = Infinity
      const from = q
      for (const [s, e] of edges) {
        const d = sub(e, s)
        const f = clamp01(dot(sub(from, s), d) / Math.max(1e-12, dot(d, d)))
        const on: Vec3 = [s[0] + d[0] * f, s[1] + d[1] * f, s[2] + d[2] * f]
        const far = Math.hypot(...sub(from, on))
        if (far < near) [near, q] = [far, on]
      }
    }
    const distance = Math.hypot(...sub(p, q))
    if (!best || distance < best.distance) best = { center: q, normal: n, distance }
  }
  if (!best) throw new Error('The scene has no solid surface to put a decal on')
  return best
}

function scatter(tri: SceneTriangles, usable: number[], surface: DecalSurface, count: number, rand: () => number): Placement[] {
  const faces: { t: number; n: Vec3; until: number }[] = []
  let total = 0
  for (const t of usable) {
    const n = faceNormal(tri.position, t)
    if (surfaceOf(n) !== surface) continue
    const e = cross(sub(cornerOf(tri, t, 1), cornerOf(tri, t, 0)), sub(cornerOf(tri, t, 2), cornerOf(tri, t, 0)))
    const area = Math.hypot(...e) / 2
    if (area < 0.02) continue
    total += area
    faces.push({ t, n, until: total })
  }
  if (!faces.length) throw new Error(`The scene has no ${surface} to put decals on`)
  return Array.from({ length: count }, () => {
    const pick = rand() * total
    const f = faces.find((x) => x.until >= pick) ?? faces[faces.length - 1]
    let [u, v] = [rand(), rand()]
    if (u + v > 1) [u, v] = [1 - u, 1 - v]
    const [a, b, c] = [0, 1, 2].map((k) => cornerOf(tri, f.t, k))
    return { center: [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * u + (c[i] - a[i]) * v) as Vec3, normal: f.n }
  })
}

function clip(poly: Vec3[], axis: number, limit: number, keepBelow: boolean): Vec3[] {
  const out: Vec3[] = []
  const inside = (p: Vec3): boolean => (keepBelow ? p[axis] <= limit : p[axis] >= limit)
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]
    if (inside(p)) out.push(p)
    if (inside(p) === inside(q)) return
    const f = (limit - p[axis]) / (q[axis] - p[axis])
    out.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f])
  })
  return out
}

class DecalMesh {
  readonly position: number[] = []
  readonly normal: number[] = []
  readonly uv: number[] = []

  project(tri: SceneTriangles, usable: number[], at: Placement, size: [number, number], rotation: number, lift: number): void {
    const { center, normal: n } = at
    const flat = Math.abs(n[1]) > 0.7
    const up: Vec3 = flat ? [0, 0, n[1] > 0 ? -1 : 1] : [0, 1, 0]
    let side = cross(up, n)
    const l = Math.hypot(...side)
    side = [side[0] / l, side[1] / l, side[2] / l]
    const top = cross(n, side)
    const [c, s] = [Math.cos(rotation), Math.sin(rotation)]
    const u = [0, 1, 2].map((i) => side[i] * c + top[i] * s) as Vec3
    const v = [0, 1, 2].map((i) => top[i] * c - side[i] * s) as Vec3
    const reach = Math.hypot(size[0], size[1]) / 2 + 0.05
    for (const t of usable) {
      const p = tri.position
      const o = t * 9
      if ([0, 1, 2].some((k) => Math.min(p[o + k], p[o + 3 + k], p[o + 6 + k]) > center[k] + reach || Math.max(p[o + k], p[o + 3 + k], p[o + 6 + k]) < center[k] - reach)) continue
      const f = faceNormal(p, t)
      if (dot(f, n) < 0.5) continue
      let poly = [0, 1, 2].map((k): Vec3 => {
        const d = sub(cornerOf(tri, t, k), center)
        return [dot(d, u), dot(d, v), dot(d, n)]
      })
      for (const [axis, half] of [[0, size[0] / 2], [1, size[1] / 2], [2, 0.04]] as const) poly = clip(clip(poly, axis, half, true), axis, -half, false)
      if (poly.length < 3) continue
      for (let k = 1; k + 1 < poly.length; k++) {
        for (const q of [poly[0], poly[k], poly[k + 1]]) {
          this.position.push(...[0, 1, 2].map((i) => center[i] + u[i] * q[0] + v[i] * q[1] + n[i] * q[2] + f[i] * lift))
          this.normal.push(...f)
          this.uv.push(q[0] / size[0] + 0.5, 0.5 - q[1] / size[1])
        }
      }
    }
  }

  add(doc: Document, name: string, png: Uint8Array, roughness: number): void {
    if (!this.position.length) return
    const root = doc.getRoot()
    const scene = root.getDefaultScene() ?? root.listScenes()[0]
    const buffer = root.listBuffers()[0] ?? doc.createBuffer()
    const texture = doc.createTexture(name).setImage(png).setMimeType('image/png')
    const material = doc.createMaterial(name).setBaseColorTexture(texture).setAlphaMode('BLEND').setRoughnessFactor(roughness).setMetallicFactor(0)
    const prim = doc
      .createPrimitive()
      .setMaterial(material)
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(this.position)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(this.normal)).setBuffer(buffer))
      .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(this.uv)).setBuffer(buffer))
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(Uint32Array.from({ length: this.position.length / 3 }, (_, i) => i)).setBuffer(buffer))
    scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)))
  }
}

const escapeXml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function signSvg(text: string, color: string, aspect: number): string {
  const [w, h] = aspect >= 1 ? [512, 512 / aspect] : [512 * aspect, 512]
  const [r, g, b] = parseColor(color)
  const ink = r * 0.3 + g * 0.6 + b * 0.1 > 0.5 ? '#1c1b1a' : '#f4f1e8'
  const size = Math.min(h * 0.55, (w * 1.45) / Math.max(1, text.length))
  const m = Math.min(w, h) * 0.05
  const back = `rgb(${[r, g, b].map((c) => Math.round(c * 255))})`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" rx="${m}" fill="${back}"/><rect x="${m}" y="${m}" width="${w - m * 2}" height="${h - m * 2}" rx="${m / 2}" fill="none" stroke="${ink}" stroke-width="${m / 3}"/><text x="50%" y="50%" dy=".36em" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" font-weight="700" font-size="${size}" fill="${ink}">${escapeXml(text)}</text></svg>`
}

async function decalPictures(d: DecalSpec, size: [number, number], seed: number, io: ToolkitIoOpts): Promise<Uint8Array[]> {
  if (d.kind !== 'sign' && d.kind !== 'image') {
    const look = LOOK[d.kind]
    const color = parseColor(d.color ?? look.color)
    return Array.from({ length: Math.min(VARIANTS, d.count ?? 1) }, (_, i) => paintDecal(d.kind as keyof typeof LOOK, color, clamp01(d.opacity ?? look.opacity), seed + i * 53))
  }
  if (d.kind === 'sign' && !d.text?.trim()) throw new Error('A sign needs text.')
  if (d.kind === 'image' && !d.image) throw new Error("An image decal needs image: a workspace PNG, JPEG, WebP or SVG.")
  let svg = d.kind === 'sign' ? signSvg(d.text!.trim().slice(0, 60), d.color ?? '#f1ede2', size[0] / size[1]) : ''
  let raw: Buffer | null = null
  if (d.kind === 'image') {
    const target = await resolveReadTarget(d.image!, io.workspace, io.extraRoots)
    raw = await readFile(target.absPath)
    if (extname(target.absPath).toLowerCase() === '.svg') svg = raw.toString('utf8')
  }
  if (svg) {
    if (!io.rasterizeSvg) throw new Error('Signs and SVG images can only be drawn inside the Cloth app.')
    raw = await io.rasterizeSvg(svg, 512)
  }
  const img = decodeImageRgba(raw!)
  const k = clamp01(d.opacity ?? 1)
  if (k < 1) for (let i = 3; i < img.data.length; i += 4) img.data[i] = Math.round(img.data[i] * k)
  return [encodePngRgba(img.width, img.height, img.data)]
}

export async function decalPlace(args: DecalArgs, io: ToolkitIoOpts): Promise<ToolkitToolOutput> {
  if (!args.decals.length) throw new Error('Give at least one decal.')
  const src = await resolveReadTarget(args.path, io.workspace, io.extraRoots)
  const dst = await resolveWriteTarget(args.outPath, io)
  const gltf = createIo()
  const doc = await gltf.readBinary(new Uint8Array(await readFile(src.absPath)))
  const tri = readScene(doc)
  const usable = Array.from({ length: tri.count }, (_, t) => t).filter((t) => tri.blocks[t] && !tri.group[t])
  const seed = Math.round(args.seed ?? 1)
  const lines: string[] = []
  let layer = 0
  for (const [i, d] of args.decals.entries()) {
    const look = d.kind === 'sign' ? { size: [0.6, 0.25] as [number, number], surface: 'wall' as const } : d.kind === 'image' ? { size: [0.6, 0.6] as [number, number], surface: 'wall' as const } : LOOK[d.kind]
    const size = (d.size ?? look.size).map((v) => Math.max(0.02, Math.min(20, v))) as [number, number]
    const rand = mulberry32(seed + i * 977)
    const count = Math.max(1, Math.min(200, Math.round(d.count ?? 1)))
    let places: Placement[]
    if (d.at) {
      const spot = closest(tri, usable, d.at)
      if (spot.distance > 1) throw new Error(`Decal ${i + 1} (${d.kind}) is ${spot.distance.toFixed(1)} m from the nearest surface. Move at closer to a wall, floor or ceiling.`)
      places = [spot]
    } else places = scatter(tri, usable, d.surface ?? look.surface, count, rand)
    const pictures = await decalPictures({ ...d, count: places.length }, size, seed + i * 211, io)
    const meshes = pictures.map(() => new DecalMesh())
    const upright = d.kind === 'drip' || d.kind === 'sign' || d.kind === 'image' || d.kind === 'scuff'
    places.forEach((p, n) => {
      const k = d.at || d.kind === 'sign' || d.kind === 'image' ? 1 : 0.7 + rand() * 0.7
      const turn = d.rotation !== undefined ? (d.rotation * Math.PI) / 180 : upright && surfaceOf(p.normal) === 'wall' ? 0 : d.at ? 0 : rand() * Math.PI * 2
      meshes[n % meshes.length].project(tri, usable, p, [size[0] * k, size[1] * k], turn, 0.0015 + (layer++ % 12) * 0.0002)
    })
    meshes.forEach((m, n) => m.add(doc, `decal-${i}-${d.kind}-${n}`, pictures[n], d.kind === 'puddle' ? 0.12 : 0.85))
    const first = places[0]
    lines.push(`- ${places.length} × ${d.kind} on the ${surfaceOf(first.normal) ?? 'slope'}, ${places.length > 1 ? 'first ' : ''}at ${first.center.map((v) => v.toFixed(2)).join(', ')}`)
  }
  const bytes = await gltf.writeBinary(doc)
  await mkdir(dirname(dst.absPath), { recursive: true })
  await writeFile(dst.absPath, bytes)
  if (dst.inWorkspace) io.onFile?.(dst.absPath)
  return { text: [`OK placed decals in '${dst.displayPath}' (${formatBytes(bytes.length)})`, ...lines, 'Bake the light after placing decals, so they are lit like the surface under them.'].join('\n'), images: [], files: [dst.absPath] }
}
