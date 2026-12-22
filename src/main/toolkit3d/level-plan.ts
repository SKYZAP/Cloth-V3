import { mulberry32 } from './noise'

export type Vec3 = [number, number, number]
export type Vec2 = [number, number]

export interface PlanRoom { name?: string; x: number; z: number; width: number; depth: number }
export interface PlanOpening { at: Vec2; width?: number; height?: number; sill?: number }
export interface PlanWall { from: Vec2; to: Vec2; height?: number }
export interface PlanColumn { at: Vec2; size?: number }
export interface PlanGenerate { width: number; depth: number; bay?: number; openness?: number; seed?: number }

export interface LevelPlanArgs {
  rooms?: PlanRoom[]
  walls?: PlanWall[]
  openings?: PlanOpening[]
  columns?: PlanColumn[]
  generate?: PlanGenerate
  height?: number
  wallThickness?: number
}

export interface Box { min: Vec3; max: Vec3 }
export interface Rect { x: number; y: number; w: number; h: number }
export interface Quad { corners: [Vec3, Vec3, Vec3, Vec3]; normal: Vec3 }

export interface LevelPlan {
  nx: number
  nz: number
  cell: number
  height: number
  origin: Vec2
  inside: Uint8Array
  codes: Uint8Array
  spans: Vec2[][]
  layers: number[]
  rooms: PlanRoom[]
}

const MAX_CELLS = 1_000_000
const MAX_FACE = 6

export function mergeRects(w: number, h: number, on: (x: number, y: number) => boolean, limit = Infinity): Rect[] {
  const used = new Uint8Array(w * h)
  const rects: Rect[] = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (used[y * w + x] || !on(x, y)) continue
      let rw = 1
      while (x + rw < w && rw < limit && !used[y * w + x + rw] && on(x + rw, y)) rw++
      let rh = 1
      const rowFree = (yy: number): boolean => {
        for (let i = 0; i < rw; i++) if (used[yy * w + x + i] || !on(x + i, yy)) return false
        return true
      }
      while (y + rh < h && rh < limit && rowFree(y + rh)) rh++
      for (let j = 0; j < rh; j++) used.fill(1, (y + j) * w + x, (y + j) * w + x + rw)
      rects.push({ x, y, w: rw, h: rh })
    }
  }
  return rects
}

function generated(g: PlanGenerate, thickness: number): Required<Pick<LevelPlanArgs, 'rooms' | 'walls' | 'openings' | 'columns'>> {
  const bay = Math.max(2, Math.min(12, g.bay ?? 3))
  const nx = Math.max(1, Math.round(g.width / bay))
  const nz = Math.max(1, Math.round(g.depth / bay))
  const openness = Math.max(0, Math.min(1, g.openness ?? 0.5))
  const rand = mulberry32(Math.round(g.seed ?? 1))
  const parent = Array.from({ length: nx * nz }, (_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  const edges: { a: number; b: number; from: Vec2; to: Vec2; order: number }[] = []
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      const a = z * nx + x
      if (x + 1 < nx) edges.push({ a, b: a + 1, from: [(x + 1) * bay, z * bay], to: [(x + 1) * bay, (z + 1) * bay], order: rand() })
      if (z + 1 < nz) edges.push({ a, b: a + nx, from: [x * bay, (z + 1) * bay], to: [(x + 1) * bay, (z + 1) * bay], order: rand() })
    }
  }
  const walls: PlanWall[] = []
  const openings: PlanOpening[] = []
  for (const e of edges.sort((p, q) => p.order - q.order)) {
    const joins = root(e.a) !== root(e.b)
    if (joins) parent[root(e.a)] = root(e.b)
    if (rand() < openness) continue
    const low = rand() < 0.12 && !joins
    walls.push({ from: e.from, to: e.to, height: low ? 1.1 : undefined })
    if (joins) openings.push({ at: [(e.from[0] + e.to[0]) / 2, (e.from[1] + e.to[1]) / 2], width: 1.2, height: 2.1 })
  }
  const columns: PlanColumn[] = []
  for (let z = 1; z < nz; z++) for (let x = 1; x < nx; x++) if (rand() < 0.55) columns.push({ at: [x * bay, z * bay], size: Math.max(0.4, thickness * 2) })
  return { rooms: [{ name: 'floor', x: 0, z: 0, width: nx * bay, depth: nz * bay }], walls, openings, columns }
}

export function buildPlan(args: LevelPlanArgs): LevelPlan {
  const cell = Math.max(0.05, Math.min(1, args.wallThickness ?? 0.2))
  const height = Math.max(2, Math.min(30, args.height ?? 2.7))
  const made = args.generate ? generated(args.generate, cell) : { rooms: [], walls: [], openings: [], columns: [] }
  const rooms = [...made.rooms, ...(args.rooms ?? [])]
  if (!rooms.length) throw new Error('Give rooms ({ x, z, width, depth } in metres) or generate ({ width, depth }).')
  for (const r of rooms) if (!(r.width >= 1 && r.depth >= 1)) throw new Error(`Room '${r.name ?? 'unnamed'}' must be at least 1 m wide and deep.`)
  const origin: Vec2 = [Math.min(...rooms.map((r) => r.x)) - cell / 2, Math.min(...rooms.map((r) => r.z)) - cell / 2]
  const nx = Math.round((Math.max(...rooms.map((r) => r.x + r.width)) - origin[0]) / cell + 0.5)
  const nz = Math.round((Math.max(...rooms.map((r) => r.z + r.depth)) - origin[1]) / cell + 0.5)
  if (!(nx * nz <= MAX_CELLS)) throw new Error(`The level is too large for ${cell} m walls. Make it smaller or raise wallThickness.`)
  const cx = (x: number): number => Math.max(0, Math.min(nx - 1, Math.round((x - origin[0]) / cell - 0.5)))
  const cz = (z: number): number => Math.max(0, Math.min(nz - 1, Math.round((z - origin[1]) / cell - 0.5)))
  const inside = new Uint8Array(nx * nz)
  const codes = new Uint8Array(nx * nz)
  const spans: Vec2[][] = [[], [[0, height]]]
  const code = (s: Vec2[]): number => {
    const clean = s.filter(([a, b]) => b - a > 0.01)
    const key = JSON.stringify(clean)
    const at = spans.findIndex((o) => JSON.stringify(o) === key)
    if (at >= 0) return at
    if (spans.length >= 250) throw new Error('Too many different wall and opening heights in one level.')
    return spans.push(clean) - 1
  }
  const at = rooms.map((r) => ({ x0: cx(r.x), x1: cx(r.x + r.width), z0: cz(r.z), z1: cz(r.z + r.depth) }))
  for (const r of at) {
    for (let z = r.z0; z <= r.z1; z++) {
      for (let x = r.x0; x <= r.x1; x++) {
        inside[z * nx + x] = 1
        const edge = x === r.x0 || x === r.x1 || z === r.z0 || z === r.z1
        if (edge && !at.some((o) => x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1)) codes[z * nx + x] = 1
      }
    }
  }
  const fill = (x0: number, x1: number, z0: number, z1: number, value: number): void => {
    for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) if (inside[z * nx + x] && codes[z * nx + x] !== 1) codes[z * nx + x] = value
  }
  for (const w of [...made.walls, ...(args.walls ?? [])]) {
    const [x0, x1, z0, z1] = [cx(w.from[0]), cx(w.to[0]), cz(w.from[1]), cz(w.to[1])]
    if (x0 !== x1 && z0 !== z1) throw new Error(`Wall from ${w.from} to ${w.to} is diagonal. Walls run along x or z.`)
    fill(x0, x1, z0, z1, code([[0, Math.min(height, w.height ?? height)]]))
  }
  for (const o of [...made.openings, ...(args.openings ?? [])]) {
    const x = cx(o.at[0])
    const z = cz(o.at[1])
    const reach = Math.ceil(0.5 / cell)
    let hit: { x: number; z: number; d: number } | null = null
    for (let j = -reach; j <= reach; j++) {
      for (let i = -reach; i <= reach; i++) {
        const d = Math.hypot(i, j)
        if (x + i < 0 || z + j < 0 || x + i >= nx || z + j >= nz || !codes[(z + j) * nx + x + i] || (hit && hit.d <= d)) continue
        hit = { x: x + i, z: z + j, d }
      }
    }
    if (!hit) throw new Error(`No wall within 0.5 m of the opening at ${o.at}.`)
    const solid = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < nx && j < nz && codes[j * nx + i] > 0
    let runX = 0
    let runZ = 0
    for (let k = 1; k <= 8; k++) {
      runX += Number(solid(hit.x + k, hit.z)) + Number(solid(hit.x - k, hit.z))
      runZ += Number(solid(hit.x, hit.z + k)) + Number(solid(hit.x, hit.z - k))
    }
    const half = Math.max(0.3, (o.width ?? 1) / 2)
    const sill = Math.max(0, o.sill ?? 0)
    const head = Math.min(height, Math.max(sill + 0.2, o.height ?? 2.1))
    const cut = (was: number): number => code(spans[was].flatMap(([a, b]): Vec2[] => [[a, Math.min(b, sill)], [Math.max(a, head), b]]))
    const n = Math.max(1, Math.round((half * 2) / cell))
    const start = -Math.floor(n / 2)
    for (let k = start; k < start + n; k++) {
      const px = runX >= runZ ? hit.x + k : hit.x
      const pz = runX >= runZ ? hit.z : hit.z + k
      if (solid(px, pz)) codes[pz * nx + px] = cut(codes[pz * nx + px])
    }
  }
  for (const c of [...made.columns, ...(args.columns ?? [])]) {
    const half = (c.size ?? 0.4) / 2 - cell / 2
    fill(cx(c.at[0] - half), cx(c.at[0] + half), cz(c.at[1] - half), cz(c.at[1] + half), 1)
  }
  const layers = [...new Set([0, height, ...spans.flat(2)])].sort((a, b) => a - b)
  return { nx, nz, cell, height, origin, inside, codes, spans, layers, rooms }
}

export function solidAt(p: LevelPlan, x: number, z: number, layer: number): boolean {
  if (x < 0 || z < 0 || x >= p.nx || z >= p.nz || !p.inside[z * p.nx + x]) return true
  const mid = (p.layers[layer] + p.layers[layer + 1]) / 2
  return p.spans[p.codes[z * p.nx + x]].some(([a, b]) => mid > a && mid < b)
}

export const openCell = (p: LevelPlan, x: number, z: number): boolean => x >= 0 && z >= 0 && x < p.nx && z < p.nz && !!p.inside[z * p.nx + x] && p.codes[z * p.nx + x] === 0

export function planBoxes(p: LevelPlan): Box[] {
  const boxes: Box[] = []
  p.spans.forEach((span, code) => {
    if (!span.length) return
    for (const r of mergeRects(p.nx, p.nz, (x, z) => p.codes[z * p.nx + x] === code)) {
      const [x0, z0] = [p.origin[0] + r.x * p.cell, p.origin[1] + r.y * p.cell]
      for (const [y0, y1] of span) boxes.push({ min: [x0, y0, z0], max: [x0 + r.w * p.cell, y1, z0 + r.h * p.cell] })
    }
  })
  return boxes
}

export function planFaces(p: LevelPlan): { walls: Quad[]; floor: Quad[]; ceiling: Quad[] } {
  const walls: Quad[] = []
  const count = p.layers.length - 1
  const limit = Math.max(1, Math.floor(MAX_FACE / p.cell))
  const X = (i: number): number => p.origin[0] + i * p.cell
  const Z = (i: number): number => p.origin[1] + i * p.cell
  const real = (x: number, z: number): boolean => x >= 0 && z >= 0 && x < p.nx && z < p.nz && !!p.inside[z * p.nx + x]
  for (const side of [1, -1]) {
    for (let x = 0; x < p.nx; x++) {
      for (const r of mergeRects(p.nz, count, (z, l) => solidAt(p, x, z, l) && real(x + side, z) && !solidAt(p, x + side, z, l), limit)) {
        const wx = X(side > 0 ? x + 1 : x)
        const [a, b] = side > 0 ? [Z(r.x + r.w), Z(r.x)] : [Z(r.x), Z(r.x + r.w)]
        const [y0, y1] = [p.layers[r.y], p.layers[r.y + r.h]]
        walls.push({ corners: [[wx, y0, a], [wx, y0, b], [wx, y1, b], [wx, y1, a]], normal: [side, 0, 0] })
      }
    }
    for (let z = 0; z < p.nz; z++) {
      for (const r of mergeRects(p.nx, count, (x, l) => solidAt(p, x, z, l) && real(x, z + side) && !solidAt(p, x, z + side, l), limit)) {
        const wz = Z(side > 0 ? z + 1 : z)
        const [a, b] = side > 0 ? [X(r.x), X(r.x + r.w)] : [X(r.x + r.w), X(r.x)]
        const [y0, y1] = [p.layers[r.y], p.layers[r.y + r.h]]
        walls.push({ corners: [[a, y0, wz], [b, y0, wz], [b, y1, wz], [a, y1, wz]], normal: [0, 0, side] })
      }
    }
  }
  const flat = (y: number, up: boolean, on: (x: number, z: number) => boolean): Quad[] =>
    mergeRects(p.nx, p.nz, on, limit).map((r) => {
      const [x0, x1, z0, z1] = [X(r.x), X(r.x + r.w), Z(r.y), Z(r.y + r.h)]
      return up
        ? { corners: [[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], normal: [0, 1, 0] }
        : { corners: [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], normal: [0, -1, 0] }
    })
  for (let l = 1; l < count; l++) {
    walls.push(...flat(p.layers[l], true, (x, z) => real(x, z) && solidAt(p, x, z, l - 1) && !solidAt(p, x, z, l)))
    walls.push(...flat(p.layers[l], false, (x, z) => real(x, z) && !solidAt(p, x, z, l - 1) && solidAt(p, x, z, l)))
  }
  return {
    walls,
    floor: flat(0, true, (x, z) => real(x, z) && !solidAt(p, x, z, 0)),
    ceiling: flat(p.height, false, (x, z) => real(x, z) && !solidAt(p, x, z, count - 1))
  }
}
