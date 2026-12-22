import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PhotonImage } from '@silvia-odwyer/photon-node'
import { resolveReadTarget, resolveWriteTarget, type ToolkitIoOpts, type ToolkitToolOutput } from './io'
import { decodePngRgba, encodePngRgba, isPng, resizeRgba } from './png'

export interface PbrBakeArgs {
  source: string
  outDir: string
  seamless?: boolean
  normalStrength?: number
  roughnessMin?: number
  roughnessMax?: number
  metallic?: number
  invertRoughness?: boolean
  size?: number
}

export function decodeImageRgba(buf: Buffer): { width: number; height: number; data: Uint8Array } {
  if (isPng(buf)) return decodePngRgba(buf)
  const img = PhotonImage.new_from_byteslice(new Uint8Array(buf))
  try {
    return {
      width: img.get_width(),
      height: img.get_height(),
      data: new Uint8Array(img.get_raw_pixels())
    }
  } finally {
    img.free()
  }
}

export function makeSeamlessRgba(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4)
  const halfX = Math.floor(width / 2)
  const halfY = Math.floor(height / 2)
  for (let y = 0; y < height; y++) {
    const uy = Math.abs((y / Math.max(1, height - 1)) * 2 - 1)
    const wy = 0.5 + 0.5 * Math.cos(Math.min(1, Math.max(0, (uy - 0.55) / 0.45)) * Math.PI)
    const sy = (y + halfY) % height
    for (let x = 0; x < width; x++) {
      const ux = Math.abs((x / Math.max(1, width - 1)) * 2 - 1)
      const wx = 0.5 + 0.5 * Math.cos(Math.min(1, Math.max(0, (ux - 0.55) / 0.45)) * Math.PI)
      const w = wx * wy
      const sx = (x + halfX) % width
      const a = (y * width + x) * 4
      const b = (sy * width + sx) * 4
      for (let c = 0; c < 3; c++) {
        out[a + c] = Math.round(src[a + c] * w + src[b + c] * (1 - w))
      }
      out[a + 3] = 255
    }
  }
  return out
}

export function packOrmRgba(
  width: number,
  height: number,
  ao: Uint8Array,
  roughness: Uint8Array,
  metallic: Uint8Array | number
): Uint8Array {
  const count = width * height
  const out = new Uint8Array(count * 4)
  const constMetal = typeof metallic === 'number' ? Math.max(0, Math.min(255, Math.round(metallic * 255))) : 0
  for (let i = 0; i < count; i++) {
    const o = i * 4
    out[o] = ao[i]
    out[o + 1] = roughness[i]
    out[o + 2] = typeof metallic === 'number' ? constMetal : metallic[i]
    out[o + 3] = 255
  }
  return out
}

function grayscaleToRgba(gray: Uint8Array, count: number): Uint8Array {
  const out = new Uint8Array(count * 4)
  for (let i = 0; i < count; i++) {
    const v = gray[i]
    const o = i * 4
    out[o] = v
    out[o + 1] = v
    out[o + 2] = v
    out[o + 3] = 255
  }
  return out
}

function buildNormalRgba(height: Float32Array, width: number, heightPx: number, strength: number): Uint8Array {
  const out = new Uint8Array(width * heightPx * 4)
  const at = (x: number, y: number): number => {
    const wx = ((x % width) + width) % width
    const wy = ((y % heightPx) + heightPx) % heightPx
    return height[wy * width + wx]
  }
  for (let y = 0; y < heightPx; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) * strength
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)) * strength
      const inv = 1 / Math.hypot(dx, dy, 1)
      const o = (y * width + x) * 4
      out[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255)
      out[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255)
      out[o + 2] = Math.round((inv * 0.5 + 0.5) * 255)
      out[o + 3] = 255
    }
  }
  return out
}

function buildAo(height: Float32Array, width: number, heightPx: number): Uint8Array {
  const out = new Uint8Array(width * heightPx)
  const radii = [2, 5, 9]
  const at = (x: number, y: number): number => {
    const wx = ((x % width) + width) % width
    const wy = ((y % heightPx) + heightPx) % heightPx
    return height[wy * width + wx]
  }
  for (let y = 0; y < heightPx; y++) {
    for (let x = 0; x < width; x++) {
      const h0 = height[y * width + x]
      let avg = 0
      let samples = 0
      for (const r of radii) {
        avg += at(x - r, y) + at(x + r, y) + at(x, y - r) + at(x, y + r)
        samples += 4
      }
      avg /= samples
      const cavity = Math.max(0, avg - h0)
      const aoVal = Math.max(0.25, Math.min(1, 1 - cavity * 2.2))
      out[y * width + x] = Math.round(aoVal * 255)
    }
  }
  return out
}

function blitQuad(dst: Uint8Array, dstW: number, src: Uint8Array, tileW: number, tileH: number, ox: number, oy: number): void {
  for (let y = 0; y < tileH; y++) {
    for (let x = 0; x < tileW; x++) {
      const si = (y * tileW + x) * 4
      const di = ((oy + y) * dstW + (ox + x)) * 4
      dst[di] = src[si]
      dst[di + 1] = src[si + 1]
      dst[di + 2] = src[si + 2]
      dst[di + 3] = 255
    }
  }
}

export async function pbrBake(args: PbrBakeArgs, io: ToolkitIoOpts): Promise<ToolkitToolOutput> {
  const srcTarget = await resolveReadTarget(args.source, io.workspace, io.extraRoots)
  const outTarget = await resolveWriteTarget(args.outDir, io)
  await mkdir(outTarget.absPath, { recursive: true })

  const rawBuf = await readFile(srcTarget.absPath)
  const decoded = decodeImageRgba(rawBuf)
  const reqSize = args.size !== undefined ? Math.max(64, Math.min(2048, Math.round(args.size))) : 0
  let width = decoded.width
  let heightPx = decoded.height
  let albedo = decoded.data
  if (reqSize > 0 && (width !== reqSize || heightPx !== reqSize)) {
    albedo = resizeRgba(albedo, width, heightPx, reqSize, reqSize)
    width = reqSize
    heightPx = reqSize
  }

  const seamless = args.seamless ?? true
  if (seamless) albedo = makeSeamlessRgba(albedo, width, heightPx)

  const count = width * heightPx
  const heightMap = new Float32Array(count)
  let minL = 1
  let maxL = 0
  for (let i = 0; i < count; i++) {
    const o = i * 4
    const lum = (albedo[o] * 0.2126 + albedo[o + 1] * 0.7152 + albedo[o + 2] * 0.0722) / 255
    heightMap[i] = lum
    if (lum < minL) minL = lum
    if (lum > maxL) maxL = lum
  }
  const span = Math.max(1e-4, maxL - minL)
  const heightU8 = new Uint8Array(count)
  for (let i = 0; i < count; i++) {
    heightMap[i] = (heightMap[i] - minL) / span
    heightU8[i] = Math.round(heightMap[i] * 255)
  }

  const normalStrength = Math.max(0.1, Math.min(12, Number(args.normalStrength ?? 2.5)))
  const normalRgba = buildNormalRgba(heightMap, width, heightPx, normalStrength)
  const aoU8 = buildAo(heightMap, width, heightPx)

  const rMin = Math.max(0, Math.min(1, Number(args.roughnessMin ?? 0.35)))
  const rMax = Math.max(rMin, Math.min(1, Number(args.roughnessMax ?? 0.9)))
  const invertRough = args.invertRoughness === true
  const roughU8 = new Uint8Array(count)
  for (let i = 0; i < count; i++) {
    const t = invertRough ? heightMap[i] : 1 - heightMap[i]
    roughU8[i] = Math.round((rMin + t * (rMax - rMin)) * 255)
  }

  const metallic = Math.max(0, Math.min(1, Number(args.metallic ?? 0)))
  const ormRgba = packOrmRgba(width, heightPx, aoU8, roughU8, metallic)
  const roughRgba = grayscaleToRgba(roughU8, count)
  const aoRgba = grayscaleToRgba(aoU8, count)
  const heightRgba = grayscaleToRgba(heightU8, count)

  const tile = Math.min(256, Math.max(64, Math.min(width, heightPx)))
  const sheet = new Uint8Array(tile * 2 * tile * 2 * 4)
  blitQuad(sheet, tile * 2, resizeRgba(albedo, width, heightPx, tile, tile), tile, tile, 0, 0)
  blitQuad(sheet, tile * 2, resizeRgba(normalRgba, width, heightPx, tile, tile), tile, tile, tile, 0)
  blitQuad(sheet, tile * 2, resizeRgba(roughRgba, width, heightPx, tile, tile), tile, tile, 0, tile)
  blitQuad(sheet, tile * 2, resizeRgba(aoRgba, width, heightPx, tile, tile), tile, tile, tile, tile)
  const previewPng = encodePngRgba(tile * 2, tile * 2, sheet)

  const outputs: Array<[string, Buffer]> = [
    ['albedo.png', encodePngRgba(width, heightPx, albedo)],
    ['normal.png', encodePngRgba(width, heightPx, normalRgba)],
    ['roughness.png', encodePngRgba(width, heightPx, roughRgba)],
    ['ao.png', encodePngRgba(width, heightPx, aoRgba)],
    ['height.png', encodePngRgba(width, heightPx, heightRgba)],
    ['orm.png', encodePngRgba(width, heightPx, ormRgba)],
    ['preview.png', previewPng]
  ]
  const files: string[] = []
  for (const [name, data] of outputs) {
    const abs = join(outTarget.absPath, name)
    await writeFile(abs, data)
    if (outTarget.inWorkspace) io.onFile?.(abs)
    files.push(abs)
  }

  const text = [
    `OK baked ${width}x${heightPx} PBR texture set in '${outTarget.displayPath}' (seamless=${seamless}, normalStrength=${normalStrength}, rough=${rMin}..${rMax}, metallic=${metallic})`,
    'Files: albedo.png, normal.png, roughness.png, ao.png, height.png, orm.png (R=AO G=Rough B=Metal), preview.png (2x2 Albedo|Normal / Rough|AO)'
  ].join('\n')

  return {
    text,
    images: io.includeImages ? [{ data: previewPng.toString('base64'), mimeType: 'image/png' }] : [],
    files
  }
}
