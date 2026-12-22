import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { colorsIn, mixRgb, parseColor, scaleRgb, type Rgb } from './color'
import { resolveWriteTarget, type ToolkitIoOpts, type ToolkitToolOutput } from './io'
import { clamp01, hash2, smoothstep, tileCells, tileFbm, tileNoise } from './noise'
import { writePbrSet } from './pbr'

export const TEXTURE_KINDS = ['wallpaper', 'carpet', 'ceiling_tile', 'plaster', 'concrete', 'ceramic_tile', 'brick', 'wood'] as const
export type TextureKind = (typeof TEXTURE_KINDS)[number]
export const TEXTURE_MOTIFS = ['plain', 'stripe', 'fan', 'dot', 'trellis', 'leaf'] as const
export type TextureMotif = (typeof TEXTURE_MOTIFS)[number]

export interface TextureGenerateArgs {
  outDir: string
  description?: string
  kind?: TextureKind
  motif?: TextureMotif
  colors?: string[]
  size?: number
  metres?: number
  wear?: number
  relief?: number
  seed?: number
}

export interface TextureInfo {
  metres: number
}

interface Pixel {
  color: Rgb
  height: number
  roughness: number
}

interface Recipe {
  colors: Rgb[]
  motif: TextureMotif
  wear: number
  seed: number
}

type Shader = (u: number, v: number, r: Recipe) => Pixel

const KIND_WORDS: [TextureKind, RegExp][] = [
  ['wallpaper', /wall ?paper|wall covering/],
  ['carpet', /carpet|rug\b|broadloom/],
  ['ceiling_tile', /ceiling|acoustic|mineral fib/],
  ['ceramic_tile', /ceramic|bathroom|kitchen|subway|porcelain|\btiles?\b/],
  ['brick', /brick|masonry/],
  ['wood', /wood|plank|parquet|timber|oak|walnut|pine/],
  ['concrete', /concrete|cement|screed/],
  ['plaster', /plaster|drywall|stucco|paint/]
]

const MOTIF_WORDS: [TextureMotif, RegExp][] = [
  ['fan', /\bfans?\b|scallop|deco/],
  ['trellis', /trellis|lattice|diamond/],
  ['leaf', /lea(f|ves)|botanic|floral|vine/],
  ['dot', /\bdots?\b|spot/],
  ['stripe', /strip/]
]

const DEFAULTS: Record<TextureKind, { colors: string[]; metres: number; normal: number }> = {
  wallpaper: { colors: ['#b6cfbe', '#7f9f90'], metres: 0.6, normal: 1.4 },
  carpet: { colors: ['#6a3034', '#46262a', '#8c6a58'], metres: 1, normal: 3 },
  ceiling_tile: { colors: ['#e2ded0', '#8f897b'], metres: 1.2, normal: 3 },
  plaster: { colors: ['#d8d2c2', '#bcb4a0'], metres: 2, normal: 2 },
  concrete: { colors: ['#8f8e8a', '#6d6c69'], metres: 2, normal: 2.5 },
  ceramic_tile: { colors: ['#dfe2dc', '#9c9a90'], metres: 0.6, normal: 3 },
  brick: { colors: ['#8e4a38', '#b3aca0'], metres: 0.96, normal: 4 },
  wood: { colors: ['#8a6242', '#573a26'], metres: 1.2, normal: 2 }
}

const fract = (x: number): number => x - Math.floor(x)
const lineAt = (d: number, half: number): number => 1 - smoothstep(half * 0.6, half * 1.2, Math.abs(d))

function motifInk(motif: TextureMotif, x: number, y: number): number {
  if (motif === 'plain') return 0
  if (motif === 'stripe') return Math.max(lineAt(x - 0.12, 0.012), lineAt(x - 0.88, 0.012), lineAt(x - 0.17, 0.005), lineAt(x - 0.83, 0.005))
  const px = x - 0.5
  const py = y - 0.5
  const r = Math.hypot(px, py)
  if (motif === 'dot') return 1 - smoothstep(0.1, 0.12, r)
  if (motif === 'trellis') return Math.max(lineAt(Math.abs(px) + Math.abs(py) - 0.5, 0.018), 1 - smoothstep(0.03, 0.045, r))
  if (motif === 'leaf') {
    const stem = lineAt(px, 0.008) * (Math.abs(py) < 0.36 ? 1 : 0)
    let ink = stem
    for (const [cy, side] of [[-0.2, 1], [-0.04, -1], [0.12, 1], [0.26, -1]] as const) {
      const lx = (px * side - 0.1) * 0.8 - (py - cy) * 0.6
      const ly = (px * side - 0.1) * 0.6 + (py - cy) * 0.8
      ink = Math.max(ink, 1 - smoothstep(0.9, 1.05, Math.hypot(lx / 0.12, ly / 0.045)))
    }
    return ink
  }
  const fy = 0.18 - py
  const fr = Math.hypot(px, fy)
  const angle = Math.atan2(px, fy)
  let ink = 0
  if (Math.abs(angle) < 1.12) {
    for (const ring of [0.14, 0.24, 0.34]) ink = Math.max(ink, lineAt(fr - ring, 0.011))
    if (fr > 0.06 && fr < 0.34) ink = Math.max(ink, lineAt(Math.sin((angle / 0.56) * Math.PI) * fr * 0.18, 0.007))
  }
  return Math.max(ink, 1 - smoothstep(0.018, 0.026, Math.hypot(px, (py - 0.3) * 0.5)), lineAt(px, 0.006) * (py > 0.2 && py < 0.28 ? 1 : 0))
}

const SHADERS: Record<TextureKind, Shader> = {
  wallpaper(u, v, r) {
    const columns = 4
    const col = Math.floor(u * columns)
    const x = fract(u * columns)
    const y = fract(v * columns + (col % 2) * 0.5)
    const ink = Math.max(motifInk(r.motif, x, y), r.motif === 'plain' || r.motif === 'trellis' ? 0 : motifInk('stripe', x, y) * 0.8)
    const fibre = tileNoise(u, v, 256, 256, r.seed) * 0.6 + tileNoise(u, v, 128, 512, r.seed + 5) * 0.4
    const fade = tileFbm(u, v, 4, 4, r.seed + 9)
    const color = scaleRgb(mixRgb(r.colors[0], r.colors[1], ink * (0.75 + 0.25 * fibre)), 0.92 + 0.08 * fibre + (fade - 0.5) * 0.05 * r.wear)
    return { color, height: 0.45 + 0.3 * fibre + 0.2 * ink, roughness: 0.82 - 0.12 * ink }
  },
  carpet(u, v, r) {
    const cell = tileCells(u, v, 96, r.seed)
    const loop = 1 - smoothstep(0, 0.8, cell.distance)
    const strand = tileNoise(u, v, 512, 512, r.seed + 3)
    const base = mixRgb(r.colors[1], r.colors[0], cell.id)
    const fleck = cell.id > 0.95 ? r.colors[2] : base
    const worn = smoothstep(0.5, 0.75, tileFbm(u, v, 4, 4, r.seed + 7)) * r.wear
    return { color: scaleRgb(fleck, (0.78 + 0.5 * loop) * (0.9 + 0.2 * strand) * (1 + 0.18 * worn)), height: loop * (0.8 - 0.25 * worn) + 0.2 * strand, roughness: 0.97 }
  },
  ceiling_tile(u, v, r) {
    const du = (tileFbm(u, v, 12, 3, r.seed + 2) - 0.5) * 0.05
    const crawl = Math.abs(tileFbm(u + du, v - du, 40, 3, r.seed) - 0.5)
    const fissure = (1 - smoothstep(0.008, 0.03, crawl)) * smoothstep(0.52, 0.68, tileFbm(u, v, 24, 2, r.seed + 4))
    const hole = tileCells(u, v, 110, r.seed + 6)
    const pin = hole.id > 0.78 ? 1 - smoothstep(0.12, 0.24, hole.distance) : 0
    const pit = Math.max(fissure, pin * 0.8)
    const grain = tileNoise(u, v, 300, 300, r.seed + 8)
    const stain = smoothstep(0.62, 0.8, tileFbm(u, v, 3, 4, r.seed + 11)) * r.wear
    const edge = Math.min(fract(u * 2), 1 - fract(u * 2), fract(v * 2), 1 - fract(v * 2))
    if (edge < 0.02) return { color: scaleRgb(r.colors[0], edge > 0.016 ? 0.6 : 1.02), height: 1, roughness: 0.55 }
    return { color: scaleRgb(mixRgb(mixRgb(r.colors[0], r.colors[1], pit * 0.42), [0.6, 0.46, 0.28], stain * 0.2), 0.93 + 0.09 * grain), height: 0.85 - pit * 0.75 + grain * 0.12, roughness: 0.95 }
  },
  plaster(u, v, r) {
    const trowel = tileFbm(u, v, 5, 5, r.seed, 2)
    const fine = tileFbm(u, v, 90, 3, r.seed + 3)
    const hair = Math.abs(tileFbm(u, v, 5, 6, r.seed + 8) - 0.5)
    const crack = (1 - smoothstep(0.001, 0.005, hair)) * smoothstep(0.55, 0.7, tileFbm(u, v, 3, 3, r.seed + 12)) * r.wear
    return { color: scaleRgb(mixRgb(r.colors[0], r.colors[1], clamp01((trowel - 0.35) * 1.4)), (0.95 + 0.08 * fine) * (1 - 0.55 * crack)), height: 0.35 + 0.35 * trowel + 0.2 * fine - 0.4 * crack, roughness: 0.86 + 0.08 * fine }
  },
  concrete(u, v, r) {
    const cloud = tileFbm(u, v, 4, 6, r.seed)
    const grit = tileNoise(u, v, 360, 360, r.seed + 2)
    const hole = tileCells(u, v, 34, r.seed + 5)
    const pore = hole.id > 0.72 ? 1 - smoothstep(0.05, 0.05 + hole.id * 0.12, hole.distance) : 0
    return { color: scaleRgb(mixRgb(r.colors[0], r.colors[1], clamp01((cloud - 0.3) * 1.6)), (0.93 + 0.12 * grit) * (1 - 0.5 * pore)), height: 0.5 + 0.2 * cloud + 0.12 * grit - 0.6 * pore, roughness: 0.78 + 0.14 * cloud }
  },
  ceramic_tile(u, v, r) {
    const n = 4
    const x = fract(u * n)
    const y = fract(v * n)
    const id = hash2(Math.floor(u * n), Math.floor(v * n), r.seed)
    const edge = Math.min(x, 1 - x, y, 1 - y)
    const face = smoothstep(0.018, 0.045, edge)
    const dirt = tileFbm(u, v, 24, 3, r.seed + 4)
    const grout = scaleRgb(r.colors[1], 0.8 + 0.3 * dirt - 0.3 * r.wear * dirt)
    return { color: mixRgb(grout, scaleRgb(r.colors[0], 0.94 + 0.08 * id), face), height: face * 0.85 + (1 - face) * 0.2 * dirt + 0.04 * tileFbm(u, v, 9, 2, r.seed), roughness: 0.9 - 0.72 * face + 0.2 * r.wear * dirt }
  },
  brick(u, v, r) {
    const rows = 12
    const row = Math.floor(v * rows)
    const bu = u * 4 + (row % 2) * 0.5
    const x = fract(bu)
    const y = fract(v * rows)
    const id = hash2(Math.floor(bu) % 4, row, r.seed)
    const wobble = (tileFbm(u, v, 40, 2, r.seed + 3) - 0.5) * 0.05
    const face = smoothstep(0.03, 0.06, Math.min(x, 1 - x) + wobble) * smoothstep(0.08, 0.17, Math.min(y, 1 - y) + wobble * 2.5)
    const grain = tileFbm(u, v, 80, 3, r.seed + 6)
    return { color: mixRgb(scaleRgb(r.colors[1], 0.78 + 0.35 * grain), scaleRgb(r.colors[0], 0.68 + 0.42 * id + 0.24 * (grain - 0.5)), face), height: face * (0.75 + 0.1 * id) + 0.18 * grain, roughness: 0.92 }
  },
  wood(u, v, r) {
    const planks = 6
    const plank = Math.floor(v * planks)
    const y = fract(v * planks)
    const shift = hash2(plank, 1, r.seed)
    const bow = tileFbm(u + shift, v, 3, 3, r.seed + 2)
    const grain = tileNoise(u + shift, v + bow * 0.02, 4, 220, r.seed + 3) * 0.6 + tileNoise(u + shift, v, 16, 480, r.seed + 4) * 0.4
    const joint = fract(u * 2 + shift)
    const gap = Math.max(1 - smoothstep(0.004, 0.016, Math.min(y, 1 - y)), 1 - smoothstep(0.0008, 0.003, Math.min(joint, 1 - joint)))
    const board = hash2(plank, Math.floor(u * 2 + shift) % 2, r.seed + 7)
    return { color: scaleRgb(mixRgb(r.colors[0], r.colors[1], clamp01(grain * 0.8 + (board - 0.5) * 0.5)), 1 - 0.75 * gap), height: 0.8 - 0.75 * gap - 0.12 * grain, roughness: 0.48 + 0.2 * grain + 0.25 * r.wear }
  }
}

export function readDescription(text: string): { kind?: TextureKind; motif?: TextureMotif; colors: string[]; wear?: number } {
  const t = text.toLowerCase()
  const wear = /pristine|brand new|spotless/.test(t) ? 0 : /filthy|ruined|decay|heavily/.test(t) ? 1 : /worn|aged|old\b|stained|dirty|damp|faded/.test(t) ? 0.7 : undefined
  return { kind: KIND_WORDS.find(([, re]) => re.test(t))?.[0], motif: MOTIF_WORDS.find(([, re]) => re.test(t))?.[0], colors: colorsIn(t).slice(0, 3), wear }
}

export async function textureGenerate(args: TextureGenerateArgs, io: ToolkitIoOpts): Promise<ToolkitToolOutput> {
  const said = readDescription(args.description ?? '')
  const kind = args.kind ?? said.kind
  if (!kind) throw new Error(`Say what the surface is: pass kind (${TEXTURE_KINDS.join(', ')}) or name one in the description.`)
  const defaults = DEFAULTS[kind]
  const chosen = args.colors?.length ? args.colors : said.colors
  const palette = defaults.colors.map(parseColor)
  chosen.slice(0, 3).forEach((c, i) => (palette[i] = parseColor(c)))
  if (chosen.length === 1) palette[1] = scaleRgb(palette[0], 0.68)
  const size = Math.max(64, Math.min(2048, Math.round(args.size ?? 1024)))
  const metres = Math.max(0.05, Math.min(20, args.metres ?? defaults.metres))
  const recipe: Recipe = {
    colors: palette,
    motif: args.motif ?? said.motif ?? (kind === 'wallpaper' ? 'stripe' : 'plain'),
    wear: clamp01(args.wear ?? said.wear ?? 0.4),
    seed: Math.round(args.seed ?? 1)
  }
  const shade = SHADERS[kind]
  const albedo = new Uint8Array(size * size * 4)
  const height = new Float32Array(size * size)
  const roughness = new Uint8Array(size * size)
  for (let y = 0; y < size; y++) {
    if (y % 64 === 0) await new Promise((r) => setImmediate(r))
    for (let x = 0; x < size; x++) {
      const p = shade((x + 0.5) / size, (y + 0.5) / size, recipe)
      const i = y * size + x
      for (let c = 0; c < 3; c++) albedo[i * 4 + c] = Math.round(clamp01(p.color[c]) * 255)
      albedo[i * 4 + 3] = 255
      height[i] = clamp01(p.height)
      roughness[i] = Math.round(clamp01(p.roughness) * 255)
    }
  }
  const out = await resolveWriteTarget(args.outDir, io)
  const relief = Math.max(0, Math.min(4, args.relief ?? 1))
  const set = await writePbrSet(out, { width: size, height: size, albedo, heightMap: height, roughness, metallic: 0, normalStrength: defaults.normal * relief * (size / 1024) }, io)
  const info = join(out.absPath, 'texture.json')
  await writeFile(info, JSON.stringify({ kind, motif: recipe.motif, metres, size, seed: recipe.seed, wear: recipe.wear }, null, 2))
  if (out.inWorkspace) io.onFile?.(info)
  return {
    text: [
      `OK generated ${kind}${kind === 'wallpaper' ? ` (${recipe.motif})` : ''} at ${size}x${size} in '${out.displayPath}': one tile covers ${metres} m and repeats without a seam`,
      'Files: albedo.png, normal.png, roughness.png, ao.png, height.png, orm.png, preview.png, texture.json (tile size in metres, read by level_layout)'
    ].join('\n'),
    images: set.images,
    files: [...set.files, info]
  }
}
