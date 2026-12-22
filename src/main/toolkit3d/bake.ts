import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Document, Node, Primitive } from '@gltf-transform/core'
import { dedup, flatten, join as joinMeshes, prune, unpartition } from '@gltf-transform/functions'
import { buildAtlas, smoothTexels, spreadImage, type Atlas } from './bake-atlas'
import { bakeKernel, type KernelScene } from './bake-kernel'
import { BakePool } from './bake-pool'
import { BAKE_RUNTIME } from './bake-runtime'
import { buildBvh, faceNormal, readScene, type SceneTriangles } from './bake-scene'
import { createIo } from './gltf'
import { decodeHdr, encodeHdr } from './hdr'
import { formatBytes, resolveReadTarget, resolveWriteTarget, type ResolvedTarget, type ToolkitImage, type ToolkitIoOpts, type ToolkitToolOutput } from './io'
import type { Vec3 } from './level-plan'
import { encodePngRgba } from './png'

export const BAKE_QUALITY = ['draft', 'normal', 'high'] as const
export type BakeQuality = (typeof BAKE_QUALITY)[number]

export interface LightBakeArgs {
  path: string
  outDir: string
  texel?: number
  quality?: BakeQuality
}

export interface ReflectionArgs {
  dir: string
  probes?: Vec3[]
  count?: number
  size?: number
}

export interface BakeInfo {
  scene: string
  size: [number, number]
  texel: number
  direction: string
  lightmaps: { group: string; file: string }[]
  probes: { file: string; at: Vec3; min: Vec3; max: Vec3 }[]
}

const QUALITY: Record<BakeQuality, { direct: number; rays: number; passes: number }> = {
  draft: { direct: 8, rays: 8, passes: 5 },
  normal: { direct: 120, rays: 16, passes: 14 },
  high: { direct: 400, rays: 32, passes: 24 }
}

const sharedF = (n: number): Float32Array => new Float32Array(new SharedArrayBuffer(Math.max(4, n * 4)))
const sharedI = (n: number): Int32Array => new Int32Array(new SharedArrayBuffer(Math.max(4, n * 4)))

function put<T extends Float32Array | Int32Array>(to: T, from: ArrayLike<number>): T {
  to.set(from)
  return to
}

function collectLights(tri: SceneTriangles, names: string[]): Pick<KernelScene, 'lights' | 'lightGroup' | 'lightColor'> {
  const rows: { group: number; data: number[]; color: Vec3 }[] = []
  const used = new Set<number>()
  const corner = (t: number, k: number): Vec3 => [tri.position[t * 9 + k * 3], tri.position[t * 9 + k * 3 + 1], tri.position[t * 9 + k * 3 + 2]]
  const same = (a: Vec3, b: Vec3): boolean => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-4
  for (let t = 0; t < tri.count; t++) {
    if (!tri.group[t] || used.has(t)) continue
    used.add(t)
    const [a, b, c] = [corner(t, 0), corner(t, 1), corner(t, 2)]
    const color: Vec3 = [tri.emissive[t * 3], tri.emissive[t * 3 + 1], tri.emissive[t * 3 + 2]]
    const n = faceNormal(tri.position, t)
    let origin = a
    let [e1, e2] = [b, c].map((q) => [q[0] - a[0], q[1] - a[1], q[2] - a[2]])
    let quad = 0
    if (t + 1 < tri.count && tri.group[t + 1] === tri.group[t]) {
      const next = [0, 1, 2].map((k) => corner(t + 1, k))
      const loose = [a, b, c].filter((q) => !next.some((o) => same(o, q)))
      const other = next.filter((q) => ![a, b, c].some((o) => same(o, q)))
      if (loose.length === 1 && other.length === 1) {
        const ends = [a, b, c].filter((q) => q !== loose[0])
        const f = ends.map((q) => [q[0] - loose[0][0], q[1] - loose[0][1], q[2] - loose[0][2]])
        const far: Vec3 = [loose[0][0] + f[0][0] + f[1][0], loose[0][1] + f[0][1] + f[1][1], loose[0][2] + f[0][2] + f[1][2]]
        if (same(far, other[0])) {
          origin = loose[0]
          ;[e1, e2] = f
          quad = 1
          used.add(t + 1)
        }
      }
    }
    const area = Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]) * (quad ? 1 : 0.5)
    if (area < 1e-8) continue
    rows.push({ group: names.indexOf(tri.group[t]), color, data: [...origin, ...e1, ...e2, ...n, 0, Math.max(...color), area, quad, tri.sided[t]] })
  }
  rows.sort((x, y) => x.group - y.group)
  return {
    lights: put(sharedF(rows.length * 17), rows.flatMap((r) => r.data)),
    lightColor: put(sharedF(rows.length * 3), rows.flatMap((r) => r.color)),
    lightGroup: put(sharedI(rows.length), rows.map((r) => r.group))
  }
}

function kernelScene(tri: SceneTriangles, atlas: Pick<Atlas, 'width' | 'height' | 'uv1' | 'texelAt' | 'texels' | 'position' | 'normal'>, names: string[]): KernelScene {
  const { nodes, links, order } = buildBvh(tri)
  const n = order.length
  const scene: KernelScene = {
    nodes: put(sharedF(nodes.length), nodes),
    links: put(sharedI(links.length), links),
    tris: sharedF(n * 9),
    uvs: sharedF(n * 6),
    albedo: sharedF(n * 3),
    emissive: sharedF(n * 3),
    sided: new Uint8Array(new SharedArrayBuffer(n)),
    ...collectLights(tri, names),
    groups: names.length,
    position: put(sharedF(atlas.texels * 3), atlas.position),
    normal: put(sharedF(atlas.texels * 3), atlas.normal),
    light: sharedF(atlas.texels * 3 * names.length),
    direct: sharedF(atlas.texels * 3 * names.length),
    bounced: sharedF(atlas.texels * 3 * names.length),
    direction: sharedF(atlas.texels * 4),
    bouncedDirection: sharedF(atlas.texels * 4),
    hidden: sharedF(atlas.texels),
    texelAt: put(sharedI(atlas.texelAt.length), atlas.texelAt),
    width: atlas.width,
    height: atlas.height
  }
  order.forEach((t, i) => {
    const p = tri.position.subarray(t * 9, t * 9 + 9)
    scene.tris.set([p[0], p[1], p[2], p[3] - p[0], p[4] - p[1], p[5] - p[2], p[6] - p[0], p[7] - p[1], p[8] - p[2]], i * 9)
    scene.uvs.set(atlas.uv1.subarray(t * 6, t * 6 + 6), i * 6)
    scene.albedo.set(tri.albedo.subarray(t * 3, t * 3 + 3), i * 3)
    scene.emissive.set(tri.emissive.subarray(t * 3, t * 3 + 3), i * 3)
    scene.sided[i] = tri.sided[t]
  })
  return scene
}

function writeUv1(doc: Document, tri: SceneTriangles, atlas: Atlas): void {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer()
  const byNode = new Map<Node, Primitive[]>()
  for (const part of tri.parts) {
    const { prim, node } = part
    const idx = prim.getIndices()
    const seen = new Map<string, number>()
    const from: number[] = []
    const uv: number[] = []
    const index = new Uint32Array(part.count * 3)
    const m = node.getWorldMatrix()
    const flip = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]) < 0
    for (let t = 0; t < part.count; t++) {
      for (let k = 0; k < 3; k++) {
        const v = idx ? idx.getScalar(t * 3 + k) : t * 3 + k
        const o = (part.first + t) * 6 + (flip && k ? 3 - k : k) * 2
        const key = `${v}|${atlas.chartOf[part.first + t]}`
        let at = seen.get(key)
        if (at === undefined) {
          at = from.push(v) - 1
          seen.set(key, at)
          uv.push(atlas.uv1[o], atlas.uv1[o + 1])
        }
        index[t * 3 + k] = at
      }
    }
    const next = doc.createPrimitive().setMaterial(prim.getMaterial()).setIndices(doc.createAccessor().setType('SCALAR').setArray(index).setBuffer(buffer))
    for (const name of prim.listSemantics()) {
      if (name === 'TEXCOORD_1') continue
      const src = prim.getAttribute(name)!
      const size = src.getElementSize()
      const array = new Float32Array(from.length * size)
      const el: number[] = []
      from.forEach((v, i) => array.set(src.getElement(v, el), i * size))
      next.setAttribute(name, doc.createAccessor().setType(src.getType()).setArray(array).setBuffer(buffer))
    }
    next.setAttribute('TEXCOORD_1', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uv)).setBuffer(buffer))
    byNode.set(node, [...(byNode.get(node) ?? []), next])
  }
  for (const [node, prims] of byNode) {
    const mesh = doc.createMesh(node.getMesh()?.getName() || node.getName())
    prims.forEach((p) => mesh.addPrimitive(p))
    node.setMesh(mesh)
  }
}

function panorama(rgb: Float32Array, width: number, height: number): Buffer {
  const lum = Array.from({ length: width * height }, (_, i) => Math.max(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])).sort((a, b) => a - b)
  const scale = 0.55 / Math.max(1e-4, lum[Math.floor(lum.length * 0.75)])
  const px = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) {
      const v = rgb[i * 3 + c] * scale
      px[i * 4 + c] = Math.round(255 * Math.min(1, (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14)) ** (1 / 2.2))
    }
    px[i * 4 + 3] = 255
  }
  return encodePngRgba(width, height, px)
}

export function pickProbes(scene: KernelScene, tri: SceneTriangles, count: number): BakeInfo['probes'] {
  const kernel = bakeKernel(scene)
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < tri.position.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], tri.position[i])
    hi[i % 3] = Math.max(hi[i % 3], tri.position[i])
  }
  const reach = (x: number, y: number, z: number, d: Vec3): number => {
    const r = kernel.trace(x, y, z, d[0], d[1], d[2], 200)
    return r.triangle >= 0 && r.back ? -1 : r.distance
  }
  const step = Math.max(0.5, Math.max(hi[0] - lo[0], hi[2] - lo[2]) / 40)
  const spots: { probe: BakeInfo['probes'][number]; room: number }[] = []
  for (let z = lo[2] + step / 2; z < hi[2]; z += step) {
    for (let x = lo[0] + step / 2; x < hi[0]; x += step) {
      const above = Math.min(lo[1] + 1.5, (lo[1] + hi[1]) / 2)
      const down = reach(x, above, z, [0, -1, 0])
      if (down < 0 || down >= 200) continue
      const y = above
      const r = [reach(x, y, z, [1, 0, 0]), reach(x, y, z, [-1, 0, 0]), reach(x, y, z, [0, 1, 0]), down, reach(x, y, z, [0, 0, 1]), reach(x, y, z, [0, 0, -1])]
      if (Math.min(...r) < 0.35) continue
      spots.push({ probe: { file: '', at: [x, y, z], min: [x - r[1], y - r[3], z - r[5]], max: [x + r[0], y + r[2], z + r[4]] }, room: Math.min(r[0], r[1], r[4], r[5]) })
    }
  }
  if (!spots.length) throw new Error('Found no open space to capture reflections from. Pass probes: [[x, y, z]].')
  spots.sort((a, b) => b.room - a.room)
  const taken = [spots[0].probe]
  const away = spots.map(() => Infinity)
  while (taken.length < count) {
    const last = taken[taken.length - 1].at
    let best = -1
    spots.forEach((s, i) => {
      away[i] = Math.min(away[i], Math.hypot(s.probe.at[0] - last[0], s.probe.at[2] - last[2]))
      if (best < 0 || away[i] * Math.min(1.5, s.room) > away[best] * Math.min(1.5, spots[best].room)) best = i
    })
    if (away[best] < 1.5) break
    taken.push(spots[best].probe)
  }
  return taken
}

async function save(out: ResolvedTarget, files: [string, Uint8Array | string][], io: ToolkitIoOpts): Promise<string[]> {
  await mkdir(out.absPath, { recursive: true })
  const paths: string[] = []
  for (const [name, data] of files) {
    const abs = join(out.absPath, name)
    await writeFile(abs, data)
    if (out.inWorkspace) io.onFile?.(abs)
    paths.push(abs)
  }
  return paths
}

const picture = (png: Buffer, io: ToolkitIoOpts): ToolkitImage[] => (io.includeImages ? [{ data: png.toString('base64'), mimeType: 'image/png' }] : [])

export async function lightBake(args: LightBakeArgs, io: ToolkitIoOpts): Promise<ToolkitToolOutput> {
  const started = Date.now()
  const src = await resolveReadTarget(args.path, io.workspace, io.extraRoots)
  const out = await resolveWriteTarget(args.outDir, io)
  const gltf = createIo()
  const doc = await gltf.readBinary(new Uint8Array(await readFile(src.absPath)))
  const tri = readScene(doc)
  const names = [...new Set(tri.group.filter(Boolean))].sort((a, b) => Number(b === 'steady') - Number(a === 'steady') || a.localeCompare(b))
  if (!names.length) throw new Error('Nothing in the scene gives off light. Give the lamp material an emissive color (and KHR_materials_emissive_strength for brightness); level_layout does this for its panels.')
  if (names.length > 5) throw new Error(`The scene has ${names.length} light groups; the limit is 5.`)
  const bad = names.find((n) => !/^[a-z0-9_-]{1,32}$/i.test(n))
  if (bad) throw new Error(`Light group '${bad}' may only use letters, digits, - and _.`)
  const texel = Math.max(0.005, Math.min(2, args.texel ?? 0.1))
  const atlas = buildAtlas(tri, texel)
  const scene = kernelScene(tri, atlas, names)
  const q = QUALITY[args.quality ?? 'normal']
  const pool = new BakePool(scene, io.signal)
  const [pw, ph] = [512, 256]
  const pano = sharedF(pw * ph * 3)
  const hidden = new Uint8Array(atlas.texels)
  try {
    await pool.run(atlas.texels, { kind: 'direct', samples: q.direct })
    scene.light.set(scene.direct)
    for (let pass = 0; pass < q.passes; pass++) {
      await pool.run(atlas.texels, { kind: 'bounce', rays: q.rays, pass })
      for (let i = 0; i < scene.light.length; i++) scene.light[i] = scene.direct[i] + scene.bounced[i]
    }
    for (let i = 0; i < atlas.texels; i++) hidden[i] = scene.hidden[i] / q.passes > 0.4 ? 1 : 0
    const per = atlas.texels * 3
    names.forEach((_, g) => {
      const direct = scene.direct.subarray(g * per, (g + 1) * per)
      const bounced = scene.bounced.subarray(g * per, (g + 1) * per)
      smoothTexels(atlas, direct, 3, 1, hidden)
      smoothTexels(atlas, bounced, 3, 3, hidden)
      for (let i = 0; i < per; i++) scene.light[g * per + i] = direct[i] + bounced[i]
    })
    const [first] = pickProbes(scene, tri, 1)
    await pool.run(pw * ph, { kind: 'view', samples: 4, at: first.at, width: pw, height: ph, out: pano })
  } finally {
    await pool.close()
  }

  const toward = Float32Array.from({ length: atlas.texels * 3 }, (_, i) => {
    const t = Math.floor(i / 3)
    const all = scene.direction[t * 4 + 3] + scene.bouncedDirection[t * 4 + 3]
    return all > 0 ? (scene.direction[t * 4 + (i % 3)] + scene.bouncedDirection[t * 4 + (i % 3)]) / all : 0
  })
  smoothTexels(atlas, toward, 3, 1, hidden)
  const dirs = spreadImage(atlas, toward, 3, hidden)
  const dirPixels = new Uint8Array(atlas.width * atlas.height * 4)
  for (let i = 0; i < atlas.width * atlas.height; i++) {
    for (let c = 0; c < 3; c++) dirPixels[i * 4 + c] = Math.round((Math.max(-1, Math.min(1, dirs[i * 3 + c])) * 0.5 + 0.5) * 255)
    dirPixels[i * 4 + 3] = 255
  }
  const maps = names.map((group, g): { group: string; file: string; data: Buffer } => ({
    group,
    file: g ? `lightmap-${group}.hdr` : 'lightmap.hdr',
    data: encodeHdr(atlas.width, atlas.height, spreadImage(atlas, scene.light.subarray(g * atlas.texels * 3, (g + 1) * atlas.texels * 3), 3, hidden))
  }))
  writeUv1(doc, tri, atlas)
  await doc.transform(dedup(), flatten(), joinMeshes(), prune({ keepAttributes: true }), unpartition())
  const glb = await gltf.writeBinary(doc)
  const info: BakeInfo = { scene: 'scene.glb', size: [atlas.width, atlas.height], texel, direction: 'direction.png', lightmaps: maps.map(({ group, file }) => ({ group, file })), probes: [] }
  const preview = panorama(pano, pw, ph)
  const files = await save(
    out,
    [['scene.glb', glb], ...maps.map((m): [string, Buffer] => [m.file, m.data]), ['direction.png', encodePngRgba(atlas.width, atlas.height, dirPixels)], ['bake.json', JSON.stringify(info, null, 2)], ['bake.js', BAKE_RUNTIME], ['preview.png', preview]],
    io
  )
  return {
    text: [
      `OK baked '${src.displayPath}' into '${out.displayPath}' in ${((Date.now() - started) / 1000).toFixed(1)} s: ${tri.count} triangles, ${scene.lightGroup.length} lights, ${atlas.width}×${atlas.height} lightmap at ${texel} m per texel`,
      `Files: scene.glb (${formatBytes(glb.length)}), ${maps.map((m) => `${m.file} (${formatBytes(m.data.length)}, group '${m.group}')`).join(', ')}, direction.png, bake.json, bake.js, preview.png (panorama)`,
      `Load it: import { loadBake } from './${out.displayPath.split('/').pop()}/bake.js'; const level = await loadBake({ THREE, GLTFLoader, renderer, url: './${out.displayPath.split('/').pop()}/' }); scene.add(level.scene). Add no other lights to it.${names.length > 1 ? ` Dim a group with level.setGroup('${names[1]}', 0.2).` : ''} For reflections run reflection_capture next.`
    ].join('\n'),
    images: picture(preview, io),
    files
  }
}

export async function reflectionCapture(args: ReflectionArgs, io: ToolkitIoOpts): Promise<ToolkitToolOutput> {
  const started = Date.now()
  const dir = args.dir.trim().replace(/\/+$/, '')
  const at = async (name: string): Promise<string> => (await resolveReadTarget(`${dir}/${name}`, io.workspace, io.extraRoots)).absPath
  const infoPath = await at('bake.json')
  if (!existsSync(infoPath)) throw new Error(`'${dir}' has no bake.json. Run light_bake first and pass its outDir.`)
  const info = JSON.parse(await readFile(infoPath, 'utf8')) as BakeInfo
  const out = await resolveWriteTarget(args.dir, io)
  const tri = readScene(await createIo().readBinary(new Uint8Array(await readFile(await at(info.scene)))))
  if (!tri.uv1) throw new Error(`'${info.scene}' lost its lightmap coordinates (TEXCOORD_1). Run light_bake again.`)
  const [width, height] = info.size
  const names = info.lightmaps.map((l) => l.group)
  const texelAt = Int32Array.from({ length: width * height }, (_, i) => i)
  const scene = kernelScene(tri, { width, height, uv1: tri.uv1, texelAt, texels: width * height, position: new Float32Array(0), normal: new Float32Array(0) }, names)
  for (const [g, l] of info.lightmaps.entries()) scene.light.set(decodeHdr(await readFile(await at(l.file))).rgb, g * width * height * 3)
  const count = Math.max(1, Math.min(16, Math.round(args.count ?? 6)))
  const kernel = bakeKernel(scene)
  const probes = args.probes?.length
    ? args.probes.slice(0, 16).map((p): BakeInfo['probes'][number] => {
        const far = (dx: number, dy: number, dz: number): number => Math.min(100, kernel.trace(p[0], p[1], p[2], dx, dy, dz, 100).distance)
        return { file: '', at: p, min: [p[0] - far(-1, 0, 0), p[1] - far(0, -1, 0), p[2] - far(0, 0, -1)], max: [p[0] + far(1, 0, 0), p[1] + far(0, 1, 0), p[2] + far(0, 0, 1)] }
      })
    : pickProbes(scene, tri, count)
  const h = Math.max(32, Math.min(512, Math.round(args.size ?? 128)))
  const files: [string, Uint8Array | string][] = []
  const pool = new BakePool(scene, io.signal)
  let preview: Buffer | null = null
  try {
    for (const [i, probe] of probes.entries()) {
      const pixels = sharedF(h * 2 * h * 3)
      await pool.run(h * 2 * h, { kind: 'view', samples: 16, at: probe.at, width: h * 2, height: h, out: pixels })
      probe.file = `probe-${i}.hdr`
      files.push([probe.file, encodeHdr(h * 2, h, pixels)])
      preview ??= panorama(pixels, h * 2, h)
    }
  } finally {
    await pool.close()
  }
  const paths = await save(out, [...files, ['bake.json', JSON.stringify({ ...info, probes } satisfies BakeInfo, null, 2)]], io)
  return {
    text: [
      `OK captured ${probes.length} reflection probe${probes.length === 1 ? '' : 's'} (${h * 2}×${h}) in '${out.displayPath}' in ${((Date.now() - started) / 1000).toFixed(1)} s`,
      ...probes.map((p) => `- ${p.file} at ${p.at.map((v) => v.toFixed(2)).join(', ')}`),
      'bake.json lists them; loadBake from bake.js uses them with no code change. Metal and low-roughness materials now reflect the room.'
    ].join('\n'),
    images: preview ? picture(preview, io) : [],
    files: paths
  }
}
