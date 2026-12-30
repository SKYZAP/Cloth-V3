import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { colorsIn, mixRgb, parseColor, scaleRgb, type Rgb } from './color'
import { resolveWriteTarget, type ToolkitIoOpts, type ToolkitToolOutput } from './io'
import { clamp01, hash2, smoothstep, tileCells, tileFbm, tileNoise } from './noise'
import { writePbrSet } from './pbr'

export const TEXTURE_KINDS = ['wallpaper', 'carpet', 'ceiling_tile', 'plaster', 'concrete', 'ceramic_tile', 'brick', 'wood', 'metal_panel', 'floor_plate', 'metal_beam', 'corrugated_metal'] as const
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
  metallic?: number
}

interface Recipe {
  colors: Rgb[]
  motif: TextureMotif
  wear: number
  seed: number
}

type Shader = (u: number, v: number, r: Recipe) => Pixel

const KIND_WORDS: [TextureKind, RegExp][] = [
  ['corrugated_metal', /corrugat|(shipping|cargo) container|container (side|wall)/],
  ['floor_plate', /(tread|checker|diamond|deck|floor) ?plat/],
  ['metal_beam', /girder|(metal|steel|structural|support) (beam|column|strut)/],
  ['metal_panel', /(metal|steel|hull|bulkhead|sci-?fi) (wall|panel|plating)|\bhull\b|bulkhead|sheet metal/],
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
  wood: { colors: ['#8a6242', '#573a26'], metres: 1.2, normal: 2 },
  metal_panel: { colors: ['#c9cbce', '#85888c'], metres: 4, normal: 2.5 },
  floor_plate: { colors: ['#a9acb0', '#6b6e72'], metres: 2, normal: 2.5 },
  metal_beam: { colors: ['#8d9095', '#55585d'], metres: 2, normal: 3 },
  corrugated_metal: { colors: ['#c2c5c8', '#7d7f83'], metres: 4, normal: 3 }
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

const PANELS = [
  [0, 0, 0.5, 0.5],
  [0.5, 0, 0.5, 0.25],
  [0.5, 0.25, 0.5, 0.25],
  [0, 0.5, 1, 0.3],
  [0, 0.8, 0.66, 0.2],
  [0.66, 0.8, 0.34, 0.2]
] as const

const boltAt = (dx: number, dy: number, radius: number): number => 1 - smoothstep(radius * 0.6, radius, Math.hypot(dx, dy))
const scuffs = (u: number, v: number, seed: number): number =>
  smoothstep(0.7, 0.86, tileNoise(u, v, 14, 420, seed)) * smoothstep(0.5, 0.7, tileFbm(u, v, 6, 3, seed + 1))
const flakes = (u: number, v: number, period: number, exposed: number, wear: number, seed: number): number => {
  const at = 0.86 - 0.12 * wear - 0.2 * exposed
  return wear > 0 ? smoothstep(at, at + 0.03, tileFbm(u, v, period, 4, seed)) : 0
}
const streaks = (u: number, v: number, seed: number): number => smoothstep(0.5, 0.8, tileNoise(u, v, 90, 3, seed) * 0.6 + tileFbm(u, v, 5, 3, seed + 1) * 0.4)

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
  },
  metal_panel(u, v, r) {
    const index = PANELS.findIndex(([px, py, w, h]) => u >= px && u < px + w && v >= py && v < py + h)
    const [px, py, w, h] = PANELS[index]
    const dx = Math.min(u - px, px + w - u)
    const dy = Math.min(v - py, py + h - v)
    const edge = Math.min(dx, dy)
    const face = smoothstep(0.0015, 0.007, edge)
    const inset = index === 0 || index === 3 ? smoothstep(0.04, 0.046, edge) : 0
    const bolt = boltAt(dx - 0.02, dy - 0.02, 0.0065)
    const mottle = tileFbm(u, v, 7, 5, r.seed)
    const grain = tileNoise(u, v, 420, 420, r.seed + 3)
    const chip = flakes(u, v, 44, 1 - smoothstep(0.004, 0.022, edge), r.wear, r.seed + 5)
    const scuff = scuffs(u, v, r.seed + 7) * r.wear
    const grime = clamp01(streaks(u, v, r.seed + 9) * 0.45 * r.wear + (1 - smoothstep(0.004, 0.03, edge)) * 0.3 * r.wear)
    const paint = scaleRgb(r.colors[0], 0.93 + 0.1 * hash2(index, 3, r.seed) + (mottle - 0.5) * 0.12 + (grain - 0.5) * 0.03)
    const color = mixRgb(mixRgb(paint, r.colors[1], clamp01(grime + chip * 0.7)), scaleRgb(r.colors[0], 1.12), scuff * 0.5)
    return {
      color: scaleRgb(color, 0.38 + 0.62 * face),
      height: face * 0.62 - inset * 0.1 + bolt * 0.22 - chip * 0.03 + grain * 0.015 + 0.08,
      roughness: 0.42 + 0.14 * mottle + 0.25 * grime - 0.14 * scuff + 0.3 * (1 - face),
      metallic: chip
    }
  },
  floor_plate(u, v, r) {
    const plates = 2
    const x = fract(u * plates)
    const y = fract(v * plates)
    const edge = Math.min(x, 1 - x, y, 1 - y)
    const face = smoothstep(0.004, 0.012, edge)
    const lugs = 24
    const cx = Math.floor(u * lugs)
    const cy = Math.floor(v * lugs)
    const lx = fract(u * lugs) - 0.5
    const ly = fract(v * lugs) - 0.5
    const turn = (cx + cy) % 2 === 0 ? 1 : -1
    const along = (lx + ly * turn) * Math.SQRT1_2
    const across = (ly - lx * turn) * Math.SQRT1_2
    const lug = (1 - smoothstep(0.7, 1, Math.hypot(along / 0.42, across / 0.13))) * smoothstep(0.03, 0.04, edge)
    const traffic = smoothstep(0.42, 0.66, tileFbm(u, v, 3, 4, r.seed)) * r.wear
    const grit = tileFbm(u, v, 60, 3, r.seed + 2)
    const stain = smoothstep(0.5, 0.75, tileFbm(u, v, 6, 5, r.seed + 4)) * r.wear
    const scuff = scuffs(v, u, r.seed + 6) * r.wear
    const polish = lug * (0.35 + 0.65 * traffic)
    const base = scaleRgb(mixRgb(r.colors[0], r.colors[1], clamp01(0.25 + stain * 0.6 + (grit - 0.5) * 0.7)), 0.96 + 0.08 * hash2(Math.floor(u * plates), Math.floor(v * plates), r.seed))
    const color = mixRgb(base, scaleRgb(r.colors[0], 1.18), clamp01(polish * 0.6 + scuff * 0.35))
    return {
      color: scaleRgb(color, 0.4 + 0.6 * face),
      height: 0.12 + face * 0.45 + lug * (0.3 - 0.12 * traffic) + grit * 0.05,
      roughness: 0.58 + 0.2 * stain + 0.1 * grit - 0.24 * polish - 0.1 * scuff + 0.2 * (1 - face),
      metallic: 0.5 * face
    }
  },
  metal_beam(u, v, r) {
    const cells = 2
    const x = fract(u * cells)
    const y = fract(v * cells)
    const dx = Math.min(x, 1 - x)
    const dy = Math.min(y, 1 - y)
    const web = smoothstep(0.13, 0.16, Math.min(dx, dy))
    const joint = smoothstep(0.004, 0.014, Math.min(dx, dy))
    const bolt = Math.max(boltAt(dx - 0.07, dy - 0.07, 0.026), boltAt(dx - 0.07, 0.5 - dy, 0.026), boltAt(0.5 - dx, dy - 0.07, 0.026))
    const lip = web * (1 - smoothstep(0.16, 0.24, Math.min(dx, dy)))
    const grain = tileFbm(u, v, 48, 4, r.seed)
    const chip = flakes(u, v, 40, Math.max(bolt, 1 - smoothstep(0.01, 0.05, Math.min(dx, dy)), lip * 0.6), r.wear, r.seed + 3)
    const grime = clamp01(lip * 0.45 + streaks(u, v, r.seed + 5) * 0.4 * r.wear)
    const color = mixRgb(mixRgb(scaleRgb(r.colors[0], 0.93 + 0.14 * grain), r.colors[1], grime), scaleRgb(r.colors[0], 1.2), chip * 0.6)
    return {
      color: scaleRgb(color, (0.45 + 0.55 * joint) * (1 - 0.1 * web)),
      height: 0.1 + joint * 0.55 - web * 0.35 + bolt * 0.2 + grain * 0.05,
      roughness: 0.6 + 0.16 * grain + 0.15 * grime - 0.18 * chip,
      metallic: chip
    }
  },
  corrugated_metal(u, v, r) {
    const ribs = 16
    const x = fract(u * ribs)
    const ridge = smoothstep(0.08, 0.24, x) * (1 - smoothstep(0.58, 0.74, x))
    const slope = smoothstep(0.08, 0.16, x) * (1 - smoothstep(0.16, 0.24, x)) + smoothstep(0.58, 0.66, x) * (1 - smoothstep(0.66, 0.74, x))
    const seam = 1 - smoothstep(0.0015, 0.005, Math.min(v, 1 - v))
    const mottle = tileFbm(u, v, 6, 5, r.seed)
    const grain = tileNoise(u, v, 380, 380, r.seed + 2)
    const dent = smoothstep(0.55, 0.8, tileFbm(u, v, 5, 2, r.seed + 4)) * r.wear
    const rust = flakes(u, v, 34, Math.max(slope * 0.45, 1 - smoothstep(0.005, 0.05, Math.min(v, 1 - v))), r.wear, r.seed + 6)
    const grime = clamp01((1 - ridge) * 0.35 + streaks(u, v, r.seed + 8) * 0.5 * r.wear + slope * 0.15)
    const color = mixRgb(scaleRgb(r.colors[0], 0.94 + (mottle - 0.5) * 0.14 + 0.06 * grain), r.colors[1], clamp01(grime + rust * 0.7))
    return {
      color: scaleRgb(color, 1 - 0.5 * seam),
      height: 0.12 + ridge * (0.7 - 0.15 * dent) - seam * 0.1 + grain * 0.015 - rust * 0.02,
      roughness: 0.5 + 0.14 * mottle + 0.2 * grime + 0.15 * rust,
      metallic: rust * 0.4
    }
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
  const metallic = new Uint8Array(size * size)
  for (let y = 0; y < size; y++) {
    if (y % 64 === 0) await new Promise((r) => setImmediate(r))
    for (let x = 0; x < size; x++) {
      const p = shade((x + 0.5) / size, (y + 0.5) / size, recipe)
      const i = y * size + x
      for (let c = 0; c < 3; c++) albedo[i * 4 + c] = Math.round(clamp01(p.color[c]) * 255)
      albedo[i * 4 + 3] = 255
      height[i] = clamp01(p.height)
      roughness[i] = Math.round(clamp01(p.roughness) * 255)
      metallic[i] = Math.round(clamp01(p.metallic ?? 0) * 255)
    }
  }
  const out = await resolveWriteTarget(args.outDir, io)
  const relief = Math.max(0, Math.min(4, args.relief ?? 1))
  const set = await writePbrSet(out, { width: size, height: size, albedo, heightMap: height, roughness, metallic, normalStrength: defaults.normal * relief * (size / 1024) }, io)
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
