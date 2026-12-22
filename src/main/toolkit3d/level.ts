import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { PhotonImage } from '@silvia-odwyer/photon-node'
import { Document, getBounds, type Buffer as GltfBuffer, type Material, type Node, type Scene } from '@gltf-transform/core'
import { KHRMaterialsEmissiveStrength } from '@gltf-transform/extensions'
import { mergeDocuments, unpartition } from '@gltf-transform/functions'
import { plural } from '@shared/text'
import { parseColor, srgbToLinear } from './color'
import { createIo } from './gltf'
import { formatBytes, resolveReadTarget, resolveWriteTarget, type ToolkitIoOpts, type ToolkitToolOutput } from './io'
import { buildPlan, openCell, planBoxes, planFaces, type Box, type LevelPlan, type LevelPlanArgs, type Quad, type Vec2, type Vec3 } from './level-plan'
import { clamp01, mulberry32 } from './noise'
import { decodeImageRgba } from './pbr'
import { encodePngRgba, resizeRgba } from './png'

export type { Box } from './level-plan'

export const PROP_SURFACES = ['floor', 'corner', 'wall', 'ceiling'] as const
export type PropSurface = (typeof PROP_SURFACES)[number]

export interface LevelLights {
  spacing?: number
  size?: Vec2
  strength?: number
  color?: string
  at?: Vec2[]
  flicker?: number
  flickerAt?: Vec2[]
}

export interface LevelProp {
  path: string
  on: PropSurface
  spacing?: number
  height?: number
  max?: number
  at?: Vec2[]
}

export interface LevelArgs extends LevelPlanArgs {
  outDir: string
  textures?: { wall?: string; floor?: string; ceiling?: string }
  colors?: { wall?: string; floor?: string; ceiling?: string; trim?: string }
  baseboard?: number
  lights?: LevelLights
  props?: LevelProp[]
  spawn?: Vec2
  seed?: number
  textureSize?: number
}

export interface LevelInfo {
  height: number
  bounds: { min: Vec2; max: Vec2 }
  spawn: { x: number; z: number; yaw: number }
  colliders: Box[]
  lights: { center: Vec3; size: Vec2; group: string }[]
  rooms: { name: string; x: number; z: number; width: number; depth: number }[]
  spots: Record<PropSurface, { at: Vec3; normal: Vec3 }[]>
}

type Spot = { at: Vec3; normal: Vec3 }

const DEFAULT_COLORS = { wall: '#cfc9b4', floor: '#77705f', ceiling: '#d9d6cb', trim: '#4a3a2c' }

function spaced(points: Spot[], gap: number, max: number, rand: () => number): Spot[] {
  const order = points.map((p) => ({ p, k: rand() })).sort((a, b) => a.k - b.k)
  const taken: Spot[] = []
  for (const { p } of order) {
    if (taken.length >= max) break
    if (taken.every((t) => Math.hypot(t.at[0] - p.at[0], t.at[1] - p.at[1], t.at[2] - p.at[2]) >= gap)) taken.push(p)
  }
  return taken
}

function clearAround(p: LevelPlan, x: number, z: number, halfX: number, halfZ: number): boolean {
  const [x0, x1] = [Math.floor((x - halfX - p.origin[0]) / p.cell), Math.floor((x + halfX - p.origin[0] - 1e-6) / p.cell)]
  const [z0, z1] = [Math.floor((z - halfZ - p.origin[1]) / p.cell), Math.floor((z + halfZ - p.origin[1] - 1e-6) / p.cell)]
  for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) if (!openCell(p, i, j)) return false
  return true
}

function placeLights(p: LevelPlan, l: LevelLights, seed: number): LevelInfo['lights'] {
  const size: Vec2 = [Math.max(0.05, l.size?.[0] ?? 1.2), Math.max(0.05, l.size?.[1] ?? 0.6)]
  const spacing = Math.max(size[0], size[1], l.spacing ?? 3)
  const exact = !!(l.at ?? l.flickerAt)
  const points: Vec2[] = [...(l.at ?? []), ...(l.flickerAt ?? [])]
  if (!exact) {
    const [w, d] = [p.nx * p.cell, p.nz * p.cell]
    for (let z = spacing / 2; z < d; z += spacing) for (let x = spacing / 2; x < w; x += spacing) points.push([p.origin[0] + x, p.origin[1] + z])
  }
  const rand = mulberry32(seed + 71)
  const snap = (v: number, half: number): number => Math.round((v - half) / 0.6) * 0.6 + half
  const lights: LevelInfo['lights'] = []
  for (const [i, [x, z]] of points.entries()) {
    const at: Vec2 = exact ? [x, z] : [snap(x, size[0] / 2), snap(z, size[1] / 2)]
    if (!clearAround(p, at[0], at[1], size[0] / 2, size[1] / 2)) {
      if (exact) throw new Error(`The light at ${x}, ${z} does not fit: a wall is in the way or it is outside the rooms.`)
      continue
    }
    lights.push({ center: [at[0], p.height - 0.01, at[1]], size, group: rand() < (l.flicker ?? 0) || (exact && i >= (l.at?.length ?? 0)) ? 'flicker' : 'steady' })
  }
  return lights
}

function findSpots(p: LevelPlan, walls: Quad[], lights: LevelInfo['lights']): LevelInfo['spots'] {
  const floor: Spot[] = []
  const corner: Spot[] = []
  const ceiling: Spot[] = []
  const every = Math.max(1, Math.round(0.6 / p.cell))
  const at = (x: number, z: number): Vec2 => [p.origin[0] + (x + 0.5) * p.cell, p.origin[1] + (z + 0.5) * p.cell]
  for (let z = 0; z < p.nz; z++) {
    for (let x = 0; x < p.nx; x++) {
      if (!openCell(p, x, z)) continue
      const [wx, wz] = at(x, z)
      const sideX = openCell(p, x - 1, z) ? (openCell(p, x + 1, z) ? 0 : -1) : 1
      const sideZ = openCell(p, x, z - 1) ? (openCell(p, x, z + 1) ? 0 : -1) : 1
      if (sideX && sideZ) corner.push({ at: [wx, 0, wz], normal: Math.abs(sideX) ? [sideX, 0, 0] : [0, 0, sideZ] })
      if (x % every || z % every) continue
      if (clearAround(p, wx, wz, 0.5, 0.5)) floor.push({ at: [wx, 0, wz], normal: [0, 1, 0] })
      const sx = Math.round((wx - 0.3) / 0.6) * 0.6 + 0.3
      const sz = Math.round((wz - 0.3) / 0.6) * 0.6 + 0.3
      const lit = lights.some((l) => Math.abs(l.center[0] - sx) < l.size[0] / 2 + 0.3 && Math.abs(l.center[2] - sz) < l.size[1] / 2 + 0.3)
      if (!lit && clearAround(p, sx, sz, 0.3, 0.3)) ceiling.push({ at: [sx, p.height, sz], normal: [0, -1, 0] })
    }
  }
  const wall: Spot[] = []
  for (const q of walls) {
    if (q.normal[1] || q.corners[0][1] > 0.01 || q.corners[2][1] < 1) continue
    const [a, b] = q.corners
    const length = Math.hypot(b[0] - a[0], b[2] - a[2])
    for (let d = 0.5; d <= length - 0.4; d += 0.5) wall.push({ at: [a[0] + ((b[0] - a[0]) * d) / length, 0, a[2] + ((b[2] - a[2]) * d) / length], normal: q.normal })
  }
  return { floor, corner, wall, ceiling }
}

class MeshBuilder {
  private readonly position: number[] = []
  private readonly normal: number[] = []
  private readonly uv: number[] = []
  private readonly index: number[] = []

  constructor(private readonly metres: number) {}

  quad(q: Quad): void {
    const base = this.position.length / 3
    const [nx, ny, nz] = q.normal
    for (const c of q.corners) {
      this.position.push(...c)
      this.normal.push(...q.normal)
      const u = ny ? c[0] : nx ? -nx * c[2] : nz * c[0]
      const v = ny ? c[2] * ny : -c[1]
      this.uv.push(u / this.metres, v / this.metres)
    }
    this.index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  box(b: Box, skip: number[] = []): void {
    const [[x0, y0, z0], [x1, y1, z1]] = [b.min, b.max]
    const faces: Quad[] = [
      { corners: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], normal: [1, 0, 0] },
      { corners: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], normal: [-1, 0, 0] },
      { corners: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], normal: [0, 1, 0] },
      { corners: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], normal: [0, -1, 0] },
      { corners: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], normal: [0, 0, 1] },
      { corners: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], normal: [0, 0, -1] }
    ]
    faces.forEach((f, i) => skip.includes(i) || this.quad(f))
  }

  add(doc: Document, buffer: GltfBuffer, scene: Scene, name: string, material: Material): Node | null {
    if (!this.index.length) return null
    const prim = doc
      .createPrimitive()
      .setMaterial(material)
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(this.index)).setBuffer(buffer))
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(this.position)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(this.normal)).setBuffer(buffer))
      .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(this.uv)).setBuffer(buffer))
    const node = doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim))
    scene.addChild(node)
    return node
  }
}

function jpeg(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const img = new PhotonImage(rgba, width, height)
  try {
    return img.get_bytes_jpeg(88)
  } finally {
    img.free()
  }
}

async function surfaceMaterial(doc: Document, name: string, color: string, dir: string | undefined, size: number, io: ToolkitIoOpts): Promise<{ material: Material; metres: number }> {
  const material = doc.createMaterial(name).setRoughnessFactor(0.9).setMetallicFactor(0)
  if (!dir) {
    const [r, g, b] = parseColor(color).map(srgbToLinear)
    return { material: material.setBaseColorFactor([r, g, b, 1]), metres: 1 }
  }
  const load = async (map: string): Promise<Uint8Array | null> => {
    const paths = await Promise.all(['png', 'jpg'].map(async (ext) => (await resolveReadTarget(`${dir}/${map}.${ext}`, io.workspace, io.extraRoots)).absPath))
    const found = paths.find((p) => existsSync(p))
    if (!found) return null
    const img = decodeImageRgba(await readFile(found))
    const w = Math.min(size, img.width)
    const h = Math.min(size, img.height)
    return jpeg(resizeRgba(img.data, img.width, img.height, w, h), w, h)
  }
  const albedo = await load('albedo')
  if (!albedo) throw new Error(`'${dir}' has no albedo.png or albedo.jpg. Make it with texture_generate or pbr_bake.`)
  const texture = (part: string, bytes: Uint8Array) => doc.createTexture(`${name}-${part}`).setImage(bytes).setMimeType('image/jpeg')
  material.setBaseColorTexture(texture('albedo', albedo))
  const normal = await load('normal')
  if (normal) material.setNormalTexture(texture('normal', normal))
  const orm = await load('orm')
  if (orm) {
    const tex = texture('orm', orm)
    material.setMetallicRoughnessTexture(tex).setOcclusionTexture(tex).setRoughnessFactor(1).setMetallicFactor(1)
  }
  const info = await resolveReadTarget(`${dir}/texture.json`, io.workspace, io.extraRoots)
  const metres = existsSync(info.absPath) ? Number(JSON.parse(await readFile(info.absPath, 'utf8')).metres) : 1
  return { material, metres: metres > 0 ? metres : 1 }
}

function baseboards(walls: Quad[], height: number, mesh: MeshBuilder): void {
  const t = 0.014
  for (const q of walls) {
    if (q.normal[1] || q.corners[0][1] > 0.01) continue
    const [a, b] = q.corners
    const [nx, , nz] = q.normal
    const top = Math.min(height, q.corners[2][1])
    const lo = [Math.min(a[0], b[0]), Math.min(a[2], b[2])]
    const hi = [Math.max(a[0], b[0]), Math.max(a[2], b[2])]
    if (nx) mesh.box({ min: [nx > 0 ? lo[0] : lo[0] - t, 0, lo[1]], max: [nx > 0 ? lo[0] + t : lo[0], top, hi[1]] }, [3, nx > 0 ? 1 : 0])
    else mesh.box({ min: [lo[0] - t, 0, nz > 0 ? lo[1] : lo[1] - t], max: [hi[0] + t, top, nz > 0 ? lo[1] + t : lo[1]] }, [3, nz > 0 ? 5 : 4])
  }
}

function drawPlan(p: LevelPlan, info: LevelInfo): Buffer {
  const k = Math.max(1, Math.min(12, Math.floor(768 / Math.max(p.nx, p.nz))))
  const [w, h] = [p.nx * k, p.nz * k]
  const px = new Uint8Array(w * h * 4)
  const paint = (x: number, y: number, c: number[]): void => {
    if (x >= 0 && y >= 0 && x < w && y < h) px.set([...c, 255], (Math.floor(y) * w + Math.floor(x)) * 4)
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = Math.floor(y / k) * p.nx + Math.floor(x / k)
      const span = p.spans[p.codes[i]]
      paint(x, y, !p.inside[i] ? [24, 24, 28] : !p.codes[i] ? [232, 230, 222] : p.codes[i] === 1 ? [52, 52, 60] : span[0]?.[0] === 0 ? [150, 126, 92] : [170, 200, 176])
    }
  }
  const spot = (x: number, z: number, hx: number, hz: number, c: number[]): void => {
    const s = k / p.cell
    for (let y = (z - hz - p.origin[1]) * s; y < (z + hz - p.origin[1]) * s; y++) for (let q = (x - hx - p.origin[0]) * s; q < (x + hx - p.origin[0]) * s; q++) paint(q, y, c)
  }
  for (const l of info.lights) spot(l.center[0], l.center[2], l.size[0] / 2, l.size[1] / 2, l.group === 'steady' ? [244, 206, 84] : [236, 134, 60])
  spot(info.spawn.x, info.spawn.z, 0.25, 0.25, [40, 110, 220])
  return encodePngRgba(w, h, px)
}

async function addProps(doc: Document, scene: Scene, props: LevelProp[], p: LevelPlan, spots: LevelInfo['spots'], seed: number, io: ToolkitIoOpts): Promise<string[]> {
  const report: string[] = []
  const gltf = createIo()
  const placed: Spot[] = []
  for (const [i, prop] of props.entries()) {
    const target = await resolveReadTarget(prop.path, io.workspace, io.extraRoots)
    const source = await gltf.readBinary(new Uint8Array(await readFile(target.absPath)))
    const map = mergeDocuments(doc, source)
    const from = source.getRoot().getDefaultScene() ?? source.getRoot().listScenes()[0]
    const copied = from && (map.get(from) as Scene | undefined)
    if (!copied) throw new Error(`'${prop.path}' has no scene to place.`)
    const bounds = getBounds(copied)
    const children = copied.listChildren()
    const all = spots[prop.on]
    const near = (x: number, z: number): Spot[] => [...all].sort((a, b) => Math.hypot(a.at[0] - x, a.at[2] - z) - Math.hypot(b.at[0] - x, b.at[2] - z)).slice(0, 1)
    const exact = prop.at?.flatMap(([x, z]): Spot[] => (prop.on === 'wall' || prop.on === 'corner' ? near(x, z) : [{ at: [x, prop.on === 'floor' ? 0 : p.height, z], normal: [0, 1, 0] }]))
    const free = all.filter((s) => prop.on === 'wall' || placed.every((o) => Math.hypot(o.at[0] - s.at[0], o.at[1] - s.at[1], o.at[2] - s.at[2]) > 0.5))
    const picks = exact ?? spaced(free, Math.max(0.1, prop.spacing ?? 4), Math.max(1, Math.min(500, prop.max ?? 60)), mulberry32(seed + i * 131 + 7))
    placed.push(...picks)
    const middle: Vec3 = [(bounds.min[0] + bounds.max[0]) / 2, 0, (bounds.min[2] + bounds.max[2]) / 2]
    const label = prop.path.split('/').pop()!.replace(/\.glb$/i, '')
    for (const [n, s] of picks.entries()) {
      const lift = prop.on === 'ceiling' ? p.height - bounds.max[1] : prop.on === 'wall' ? (prop.height ?? 0.3) - (bounds.min[1] + bounds.max[1]) / 2 : -bounds.min[1]
      const yaw = prop.on === 'ceiling' || prop.on === 'floor' ? 0 : Math.atan2(s.normal[0], s.normal[2])
      const out = prop.on === 'wall' ? -bounds.min[2] + 0.001 : 0
      const inner = doc.createNode(`${label}-${n}-model`).setTranslation([-middle[0], 0, prop.on === 'wall' ? out : -middle[2]])
      for (const c of children) inner.addChild(cloneTree(doc, c))
      scene.addChild(doc.createNode(`${label}-${n}`).setTranslation([s.at[0], lift, s.at[2]]).setRotation([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]).addChild(inner))
    }
    copied.dispose()
    report.push(`${picks.length} × ${label} on ${prop.on}`)
  }
  return report
}

function cloneTree(doc: Document, node: Node): Node {
  const copy = doc.createNode(node.getName()).setTranslation(node.getTranslation()).setRotation(node.getRotation()).setScale(node.getScale())
  if (node.getMesh()) copy.setMesh(node.getMesh())
  for (const c of node.listChildren()) copy.addChild(cloneTree(doc, c))
  return copy
}

export async function levelLayout(args: LevelArgs, io: ToolkitIoOpts): Promise<ToolkitToolOutput> {
  const seed = Math.round(args.seed ?? args.generate?.seed ?? 1)
  const plan = buildPlan(args)
  const faces = planFaces(plan)
  const lights = placeLights(plan, args.lights ?? {}, seed)
  const spots = findSpots(plan, faces.walls, lights)
  const start = args.spawn ?? spots.floor[0]?.at.filter((_, i) => i !== 1) ?? spots.corner[0]?.at.filter((_, i) => i !== 1)
  if (!start) throw new Error('The rooms have no open floor to stand on.')
  if (!clearAround(plan, start[0], start[1], 0.2, 0.2)) throw new Error(`The spawn point ${start[0]}, ${start[1]} is inside a wall or outside the rooms.`)

  const doc = new Document()
  const buffer = doc.createBuffer()
  const scene = doc.createScene('level')
  doc.getRoot().setDefaultScene(scene)
  const size = Math.max(64, Math.min(2048, Math.round(args.textureSize ?? 1024)))
  for (const part of ['wall', 'floor', 'ceiling'] as const) {
    const { material, metres } = await surfaceMaterial(doc, part, args.colors?.[part] ?? DEFAULT_COLORS[part], args.textures?.[part], size, io)
    const mesh = new MeshBuilder(metres)
    for (const q of part === 'wall' ? faces.walls : faces[part]) mesh.quad(q)
    mesh.add(doc, buffer, scene, part, material)
  }
  const trim = Math.max(0, Math.min(0.5, args.baseboard ?? 0.1))
  if (trim) {
    const { material } = await surfaceMaterial(doc, 'trim', args.colors?.trim ?? DEFAULT_COLORS.trim, undefined, size, io)
    const mesh = new MeshBuilder(1)
    baseboards(faces.walls, trim, mesh)
    mesh.add(doc, buffer, scene, 'baseboard', material.setRoughnessFactor(0.5))
  }
  const glow = doc.createExtension(KHRMaterialsEmissiveStrength)
  const tint = parseColor(args.lights?.color ?? '#fff4dc').map(srgbToLinear) as Vec3
  for (const group of new Set(lights.map((l) => l.group))) {
    const strength = Math.max(0, args.lights?.strength ?? 15)
    const material = doc.createMaterial(`panel-${group}`).setBaseColorFactor([0.8, 0.8, 0.8, 1]).setEmissiveFactor(tint.map(clamp01) as Vec3)
    material.setExtension('KHR_materials_emissive_strength', glow.createEmissiveStrength().setEmissiveStrength(strength)).setExtras({ lightGroup: group })
    const mesh = new MeshBuilder(1)
    for (const l of lights.filter((o) => o.group === group)) {
      const [x0, x1, z0, z1, y] = [l.center[0] - l.size[0] / 2, l.center[0] + l.size[0] / 2, l.center[2] - l.size[1] / 2, l.center[2] + l.size[1] / 2, l.center[1]]
      mesh.quad({ corners: [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], normal: [0, -1, 0] })
    }
    mesh.add(doc, buffer, scene, `panel-${group}`, material)
  }
  const props = await addProps(doc, scene, args.props ?? [], plan, spots, seed, io)
  await doc.transform(unpartition())

  const open = lights.filter((l) => l.group === 'steady').sort((a, b) => Math.hypot(b.center[0] - start[0], b.center[2] - start[1]) - Math.hypot(a.center[0] - start[0], a.center[2] - start[1]))[0]
  const info: LevelInfo = {
    height: plan.height,
    bounds: { min: plan.origin, max: [plan.origin[0] + plan.nx * plan.cell, plan.origin[1] + plan.nz * plan.cell] },
    spawn: { x: start[0], z: start[1], yaw: open ? Math.atan2(-(open.center[0] - start[0]), -(open.center[2] - start[1])) : 0 },
    colliders: planBoxes(plan),
    lights,
    rooms: plan.rooms.map((r, i) => ({ name: r.name ?? `room-${i + 1}`, x: r.x, z: r.z, width: r.width, depth: r.depth })),
    spots: { floor: spots.floor.slice(0, 200), corner: spots.corner.slice(0, 200), wall: spots.wall.slice(0, 400), ceiling: spots.ceiling.slice(0, 200) }
  }
  const out = await resolveWriteTarget(args.outDir, io)
  const glb = await createIo().writeBinary(doc)
  const map = drawPlan(plan, info)
  const outputs: [string, Uint8Array | string][] = [['level.glb', glb], ['level.json', JSON.stringify(info)], ['plan.png', map]]
  const files: string[] = []
  for (const [name, data] of outputs) {
    const abs = join(out.absPath, name)
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, data)
    if (out.inWorkspace) io.onFile?.(abs)
    files.push(abs)
  }
  const flicker = lights.filter((l) => l.group !== 'steady').length
  return {
    text: [
      `OK laid out '${out.displayPath}/level.glb' (${formatBytes(glb.length)}): ${(info.bounds.max[0] - info.bounds.min[0]).toFixed(1)} × ${(info.bounds.max[1] - info.bounds.min[1]).toFixed(1)} m, ${plan.height} m high, ${plural(plan.rooms.length, 'room')}, ${plural(info.colliders.length, 'collider')}, ${plural(lights.length, 'light')}${flicker ? ` (${flicker} in group 'flicker')` : ''}`,
      props.length ? `Props: ${props.join(', ')}` : 'Props: none',
      `Spawn: x=${info.spawn.x.toFixed(2)} z=${info.spawn.z.toFixed(2)} yaw=${info.spawn.yaw.toFixed(2)}`,
      `Files: level.glb, level.json (colliders [{min,max}], spawn, lights, rooms, spots), plan.png (dark = wall, green = doorway, brown = low wall or window, yellow = light, blue = spawn). Next: decal_place, then light_bake.`
    ].join('\n'),
    images: io.includeImages ? [{ data: map.toString('base64'), mimeType: 'image/png' }] : [],
    files
  }
}
