export interface KernelScene {
  nodes: Float32Array
  links: Int32Array
  tris: Float32Array
  uvs: Float32Array
  albedo: Float32Array
  emissive: Float32Array
  sided: Uint8Array
  lights: Float32Array
  lightGroup: Int32Array
  lightColor: Float32Array
  groups: number
  position: Float32Array
  normal: Float32Array
  light: Float32Array
  direct: Float32Array
  bounced: Float32Array
  direction: Float32Array
  bouncedDirection: Float32Array
  hidden: Float32Array
  texelAt: Int32Array
  width: number
  height: number
}

export type KernelJob =
  | { kind: 'direct'; from: number; to: number; samples: number }
  | { kind: 'bounce'; from: number; to: number; rays: number; pass: number }
  | { kind: 'view'; from: number; to: number; samples: number; at: [number, number, number]; width: number; height: number; out: Float32Array }

export interface Kernel {
  run(job: KernelJob): void
  trace(x: number, y: number, z: number, dx: number, dy: number, dz: number, far: number): { distance: number; triangle: number; back: boolean }
}

export function bakeKernel(s: KernelScene): Kernel {
  const LIGHT = 17
  const PICKS = 6
  const EPS = 0.002
  const stack = new Int32Array(128)
  const hit = { distance: 0, triangle: -1, u: 0, v: 0, back: false }
  let seed = 1
  const rand = (): number => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  const cast = (x: number, y: number, z: number, dx: number, dy: number, dz: number, far: number, any: boolean): boolean => {
    const { nodes, links, tris } = s
    const ix = 1 / (dx || 1e-9)
    const iy = 1 / (dy || 1e-9)
    const iz = 1 / (dz || 1e-9)
    let best = far
    hit.triangle = -1
    let top = 0
    stack[top++] = 0
    while (top) {
      const n = stack[--top]
      const b = n * 6
      const x0 = (nodes[b] - x) * ix
      const x1 = (nodes[b + 3] - x) * ix
      const y0 = (nodes[b + 1] - y) * iy
      const y1 = (nodes[b + 4] - y) * iy
      const z0 = (nodes[b + 2] - z) * iz
      const z1 = (nodes[b + 5] - z) * iz
      const near = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1))
      const end = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1))
      if (near > end || end < 0 || near > best) continue
      const first = links[n * 3]
      const count = links[n * 3 + 1]
      if (!count) {
        const d = links[n * 3 + 2] === 0 ? dx : links[n * 3 + 2] === 1 ? dy : dz
        if (d > 0) {
          stack[top++] = first + 1
          stack[top++] = first
        } else {
          stack[top++] = first
          stack[top++] = first + 1
        }
        continue
      }
      for (let t = first; t < first + count; t++) {
        const o = t * 9
        const ax = tris[o + 3]
        const ay = tris[o + 4]
        const az = tris[o + 5]
        const bx = tris[o + 6]
        const by = tris[o + 7]
        const bz = tris[o + 8]
        const px = dy * bz - dz * by
        const py = dz * bx - dx * bz
        const pz = dx * by - dy * bx
        const det = ax * px + ay * py + az * pz
        if (det > -1e-12 && det < 1e-12) continue
        const inv = 1 / det
        const tx = x - tris[o]
        const ty = y - tris[o + 1]
        const tz = z - tris[o + 2]
        const u = (tx * px + ty * py + tz * pz) * inv
        if (u < -1e-6 || u > 1.000001) continue
        const qx = ty * az - tz * ay
        const qy = tz * ax - tx * az
        const qz = tx * ay - ty * ax
        const v = (dx * qx + dy * qy + dz * qz) * inv
        if (v < -1e-6 || u + v > 1.000001) continue
        const d = (bx * qx + by * qy + bz * qz) * inv
        if (d <= 1e-5 || d >= best) continue
        if (any) return true
        best = d
        hit.triangle = t
        hit.u = u
        hit.v = v
        hit.back = det < 0
      }
    }
    hit.distance = best
    return hit.triangle >= 0
  }

  const texelOfHit = (): number => {
    const o = hit.triangle * 6
    const w = 1 - hit.u - hit.v
    const u = s.uvs[o] * w + s.uvs[o + 2] * hit.u + s.uvs[o + 4] * hit.v
    const v = s.uvs[o + 1] * w + s.uvs[o + 3] * hit.u + s.uvs[o + 5] * hit.v
    const x = Math.max(0, Math.min(s.width - 1, Math.floor(u * s.width)))
    const y = Math.max(0, Math.min(s.height - 1, Math.floor(v * s.height)))
    return s.texelAt[y * s.width + x]
  }

  const direct = (job: Extract<KernelJob, { kind: 'direct' }>): void => {
    const { lights, lightGroup, position, normal } = s
    const total = lightGroup.length
    const seen = new Int32Array(total)
    const dark = new Int32Array(total)
    const ranges: [number, number, number][] = []
    for (let i = 0; i < total; i++) {
      const last = ranges[ranges.length - 1]
      if (last && last[0] === lightGroup[i]) last[2] = i + 1
      else ranges.push([lightGroup[i], i, i + 1])
    }
    for (let i = job.from; i < job.to; i++) {
      seed = Math.imul(i + 1, 0x9e3779b1)
      const p = i * 3
      const nx = normal[p]
      const ny = normal[p + 1]
      const nz = normal[p + 2]
      const x = position[p] + nx * EPS
      const y = position[p + 1] + ny * EPS
      const z = position[p + 2] + nz * EPS
      for (const [group, start, stop] of ranges) {
        const size = stop - start
        let lit = 0
        let unlit = 0
        for (let q = 0; q < size; q++) {
          const o = (start + q) * LIGHT
          const half = lights[o + 15] ? 0.5 : 1 / 3
          let dx = lights[o] + (lights[o + 3] + lights[o + 6]) * half - x
          let dy = lights[o + 1] + (lights[o + 4] + lights[o + 7]) * half - y
          let dz = lights[o + 2] + (lights[o + 5] + lights[o + 8]) * half - z
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6
          dx /= d
          dy /= d
          dz /= d
          if (dx * nx + dy * ny + dz * nz > -0.1 && !cast(x, y, z, dx, dy, dz, d - EPS * 2, true)) seen[lit++] = start + q
          else dark[unlit++] = start + q
        }
        const picks = Math.min(unlit, PICKS)
        const step = unlit / Math.max(1, picks)
        let r = 0
        let g = 0
        let b = 0
        for (let k = 0; k < job.samples; k++) {
          let sum = 0
          let chosen = -1
          let weight = 0
          let bright = 0
          let cx = 0
          let cy = 0
          let cz = 0
          let cd = 0
          let ck = 0
          for (let q = 0; q < lit + picks; q++) {
            const known = q < lit
            const l = known ? seen[q] : dark[Math.min(unlit - 1, Math.floor((q - lit + rand()) * step))]
            const o = l * LIGHT
            let a = rand()
            let c = rand()
            if (lights[o + 15] === 0 && a + c > 1) {
              a = 1 - a
              c = 1 - c
            }
            let dx = lights[o] + lights[o + 3] * a + lights[o + 6] * c - x
            let dy = lights[o + 1] + lights[o + 4] * a + lights[o + 7] * c - y
            let dz = lights[o + 2] + lights[o + 5] * a + lights[o + 8] * c - z
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6
            dx /= d
            dy /= d
            dz /= d
            const here = dx * nx + dy * ny + dz * nz
            if (here <= 0) continue
            let there = -(dx * lights[o + 9] + dy * lights[o + 10] + dz * lights[o + 11])
            if (there < 0) there = lights[o + 16] ? -there : 0
            const f = (here * there * lights[o + 14] * (known ? 1 : step)) / Math.max(0.0025, d * d)
            const w = f * lights[o + 13]
            if (w <= 0) continue
            const chance = known ? w : w * 0.06
            sum += chance
            if (rand() * sum <= chance) {
              chosen = l
              weight = chance
              bright = w
              ck = f
              cx = dx
              cy = dy
              cz = dz
              cd = d
            }
          }
          if (chosen < 0 || cast(x, y, z, cx, cy, cz, cd - EPS * 2, true)) continue
          const share = (bright * sum) / weight / job.samples
          const e = (ck * sum) / weight
          const c = chosen * 3
          r += s.lightColor[c] * e
          g += s.lightColor[c + 1] * e
          b += s.lightColor[c + 2] * e
          s.direction[i * 4] += cx * share
          s.direction[i * 4 + 1] += cy * share
          s.direction[i * 4 + 2] += cz * share
          s.direction[i * 4 + 3] += share
        }
        const o = (group * position.length) + p
        s.direct[o] = r / job.samples
        s.direct[o + 1] = g / job.samples
        s.direct[o + 2] = b / job.samples
      }
    }
  }

  const bounce = (job: Extract<KernelJob, { kind: 'bounce' }>): void => {
    const { position, normal, albedo, light, bounced, bouncedDirection } = s
    const n3 = position.length
    const mix = 2 / (job.pass + 2)
    const sum = new Float64Array(s.groups * 3)
    const toward = new Float64Array(4)
    for (let i = job.from; i < job.to; i++) {
      seed = Math.imul(i + 1, 0x85ebca6b)
      const shiftU = rand()
      const shiftV = rand()
      const p = i * 3
      const nx = normal[p]
      const ny = normal[p + 1]
      const nz = normal[p + 2]
      const x = position[p] + nx * EPS
      const y = position[p + 1] + ny * EPS
      const z = position[p + 2] + nz * EPS
      const sign = nz >= 0 ? 1 : -1
      const a = -1 / (sign + nz)
      const b = nx * ny * a
      const tx = 1 + sign * nx * nx * a
      const ty = sign * b
      const tz = -sign * nx
      const bx = b
      const by = sign + ny * ny * a
      const bz = -ny
      sum.fill(0)
      toward.fill(0)
      let inside = 0
      for (let k = 0; k < job.rays; k++) {
        const index = job.pass * job.rays + k
        const u = (shiftU + index * 0.7548776662466927) % 1
        const v = (shiftV + index * 0.5698402909980532) % 1
        const r = Math.sqrt(u)
        const c = Math.cos(v * 6.283185307179586) * r
        const q = Math.sin(v * 6.283185307179586) * r
        const h = Math.sqrt(1 - u)
        const dx = tx * c + bx * q + nx * h
        const dy = ty * c + by * q + ny * h
        const dz = tz * c + bz * q + nz * h
        if (!cast(x, y, z, dx, dy, dz, 1e9, false)) continue
        if (hit.back && !s.sided[hit.triangle]) {
          inside++
          continue
        }
        const t = texelOfHit()
        if (t < 0) continue
        const m = hit.triangle * 3
        let lum = 0
        for (let g = 0; g < s.groups; g++) {
          const o = g * n3 + t * 3
          const lr = light[o] * albedo[m]
          const lg = light[o + 1] * albedo[m + 1]
          const lb = light[o + 2] * albedo[m + 2]
          sum[g * 3] += lr
          sum[g * 3 + 1] += lg
          sum[g * 3 + 2] += lb
          lum += Math.max(lr, lg, lb)
        }
        toward[0] += dx * lum
        toward[1] += dy * lum
        toward[2] += dz * lum
        toward[3] += lum
      }
      for (let c = 0; c < 4; c++) bouncedDirection[i * 4 + c] += (toward[c] / job.rays - bouncedDirection[i * 4 + c]) * mix
      s.hidden[i] += inside / job.rays
      for (let g = 0; g < s.groups; g++) {
        for (let c = 0; c < 3; c++) {
          const o = g * n3 + p + c
          bounced[o] += (sum[g * 3 + c] / job.rays - bounced[o]) * mix
        }
      }
    }
  }

  const view = (job: Extract<KernelJob, { kind: 'view' }>): void => {
    const n3 = s.position.length
    for (let i = job.from; i < job.to; i++) {
      seed = Math.imul(i + 1, 0xc2b2ae35)
      const px = i % job.width
      const py = Math.floor(i / job.width)
      let r = 0
      let g = 0
      let b = 0
      for (let k = 0; k < job.samples; k++) {
        const phi = ((px + rand()) / job.width - 0.5) * 2 * Math.PI
        const theta = (0.5 - (py + rand()) / job.height) * Math.PI
        const c = Math.cos(theta)
        if (!cast(job.at[0], job.at[1], job.at[2], Math.cos(phi) * c, Math.sin(theta), Math.sin(phi) * c, 1e9, false)) continue
        const m = hit.triangle * 3
        if (hit.back && !s.sided[hit.triangle]) continue
        r += s.emissive[m]
        g += s.emissive[m + 1]
        b += s.emissive[m + 2]
        const t = texelOfHit()
        if (t < 0) continue
        for (let q = 0; q < s.groups; q++) {
          const o = q * n3 + t * 3
          r += (s.light[o] * s.albedo[m]) / Math.PI
          g += (s.light[o + 1] * s.albedo[m + 1]) / Math.PI
          b += (s.light[o + 2] * s.albedo[m + 2]) / Math.PI
        }
      }
      job.out[i * 3] = r / job.samples
      job.out[i * 3 + 1] = g / job.samples
      job.out[i * 3 + 2] = b / job.samples
    }
  }

  return {
    run: (job) => (job.kind === 'direct' ? direct(job) : job.kind === 'bounce' ? bounce(job) : view(job)),
    trace(x, y, z, dx, dy, dz, far) {
      const found = cast(x, y, z, dx, dy, dz, far, false)
      return { distance: found ? hit.distance : far, triangle: hit.triangle, back: hit.back }
    }
  }
}
