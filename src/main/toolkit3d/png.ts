import { deflateSync, inflateSync } from 'node:zlib'

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[i] = c >>> 0
}

function crc32(type: Buffer, data: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < type.length; i++) c = CRC_TABLE[(c ^ type[i]) & 0xff] ^ (c >>> 8)
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function makeChunk(typeStr: string, data: Buffer): Buffer {
  const type = Buffer.from(typeStr, 'ascii')
  const out = Buffer.allocUnsafe(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  type.copy(out, 4)
  data.copy(out, 8)
  out.writeUInt32BE(crc32(type, data), 8 + data.length)
  return out
}

function writeIhdr(width: number, height: number, bitDepth: number, colorType: number): Buffer {
  const ihdr = Buffer.allocUnsafe(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.writeUInt8(bitDepth, 8)
  ihdr.writeUInt8(colorType, 9)
  ihdr.writeUInt8(0, 10)
  ihdr.writeUInt8(0, 11)
  ihdr.writeUInt8(0, 12)
  return makeChunk('IHDR', ihdr)
}

export function isPng(buf: Buffer): boolean {
  return buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIG)
}

export function encodePngRgba(width: number, height: number, rgba: Uint8Array): Buffer {
  const rowBytes = width * 4
  if (rgba.length !== rowBytes * height) throw new Error(`RGBA buffer size mismatch: got ${rgba.length}, expected ${rowBytes * height}`)
  const raw = Buffer.allocUnsafe((rowBytes + 1) * height)
  for (let y = 0; y < height; y++) {
    const dst = y * (rowBytes + 1)
    raw[dst] = 0
    raw.set(rgba.subarray(y * rowBytes, (y + 1) * rowBytes), dst + 1)
  }
  const idat = deflateSync(raw, { level: 6 })
  return Buffer.concat([PNG_SIG, writeIhdr(width, height, 8, 6), makeChunk('IDAT', idat), makeChunk('IEND', Buffer.alloc(0))])
}

export function encodePngGray16(width: number, height: number, values: Uint16Array): Buffer {
  if (values.length !== width * height) throw new Error(`Gray16 buffer size mismatch: got ${values.length}, expected ${width * height}`)
  const rowBytes = width * 2
  const raw = Buffer.allocUnsafe((rowBytes + 1) * height)
  for (let y = 0; y < height; y++) {
    const dst = y * (rowBytes + 1)
    raw[dst] = 0
    const rowStart = y * width
    for (let x = 0; x < width; x++) raw.writeUInt16BE(values[rowStart + x], dst + 1 + x * 2)
  }
  const idat = deflateSync(raw, { level: 6 })
  return Buffer.concat([PNG_SIG, writeIhdr(width, height, 16, 0), makeChunk('IDAT', idat), makeChunk('IEND', Buffer.alloc(0))])
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

export function decodePngRgba(buf: Buffer): { width: number; height: number; data: Uint8Array } {
  if (!isPng(buf)) throw new Error('Not a valid PNG buffer')
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const idatChunks: Buffer[] = []

  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset)
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii')
    const dataStart = offset + 8
    const dataEnd = dataStart + len
    if (dataEnd + 4 > buf.length) throw new Error('Truncated PNG chunk')
    const data = buf.subarray(dataStart, dataEnd)
    offset = dataEnd + 4

    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data.readUInt8(8)
      colorType = data.readUInt8(9)
      interlace = data.readUInt8(12)
    } else if (type === 'IDAT') {
      idatChunks.push(data)
    } else if (type === 'IEND') {
      break
    }
  }

  if (width <= 0 || height <= 0) throw new Error('Invalid PNG dimensions')
  if (interlace !== 0) throw new Error('Interlaced PNGs are not supported')
  if (bitDepth !== 8 && bitDepth !== 16) throw new Error(`Unsupported PNG bit depth: ${bitDepth}`)
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0
  if (channels === 0) throw new Error(`Unsupported PNG color type: ${colorType}`)

  const bytesPerSample = bitDepth === 16 ? 2 : 1
  const bpp = channels * bytesPerSample
  const stride = width * bpp
  const inflated = inflateSync(Buffer.concat(idatChunks))
  if (inflated.length < height * (stride + 1)) throw new Error('PNG scanline data is truncated')

  const recon = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const srcStart = y * (stride + 1)
    const filter = inflated[srcStart]
    const dstStart = y * stride
    const prevStart = dstStart - stride
    for (let x = 0; x < stride; x++) {
      const raw = inflated[srcStart + 1 + x]
      const a = x >= bpp ? recon[dstStart + x - bpp] : 0
      const b = y > 0 ? recon[prevStart + x] : 0
      const c = x >= bpp && y > 0 ? recon[prevStart + x - bpp] : 0
      let val = raw
      if (filter === 1) val = (raw + a) & 0xff
      else if (filter === 2) val = (raw + b) & 0xff
      else if (filter === 3) val = (raw + ((a + b) >>> 1)) & 0xff
      else if (filter === 4) val = (raw + paeth(a, b, c)) & 0xff
      else if (filter !== 0) throw new Error(`Unsupported PNG filter type: ${filter}`)
      recon[dstStart + x] = val
    }
  }

  const out = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const p = i * bpp
    const o = i * 4
    if (channels === 4) {
      out[o] = recon[p]
      out[o + 1] = recon[p + bytesPerSample]
      out[o + 2] = recon[p + bytesPerSample * 2]
      out[o + 3] = recon[p + bytesPerSample * 3]
    } else if (channels === 3) {
      out[o] = recon[p]
      out[o + 1] = recon[p + bytesPerSample]
      out[o + 2] = recon[p + bytesPerSample * 2]
      out[o + 3] = 255
    } else if (channels === 2) {
      const g = recon[p]
      out[o] = g
      out[o + 1] = g
      out[o + 2] = g
      out[o + 3] = recon[p + bytesPerSample]
    } else {
      const g = recon[p]
      out[o] = g
      out[o + 1] = g
      out[o + 2] = g
      out[o + 3] = 255
    }
  }
  return { width, height, data: out }
}

export function resizeRgba(src: Uint8Array, srcW: number, srcH: number, dstW: number, dstH: number): Uint8Array {
  if (srcW === dstW && srcH === dstH) return new Uint8Array(src)
  const out = new Uint8Array(dstW * dstH * 4)
  const xScale = srcW > 1 ? (srcW - 1) / Math.max(1, dstW - 1) : 0
  const yScale = srcH > 1 ? (srcH - 1) / Math.max(1, dstH - 1) : 0
  for (let y = 0; y < dstH; y++) {
    const sy = y * yScale
    const y0 = Math.floor(sy)
    const y1 = Math.min(srcH - 1, y0 + 1)
    const fy = sy - y0
    for (let x = 0; x < dstW; x++) {
      const sx = x * xScale
      const x0 = Math.floor(sx)
      const x1 = Math.min(srcW - 1, x0 + 1)
      const fx = sx - x0
      const i00 = (y0 * srcW + x0) * 4
      const i10 = (y0 * srcW + x1) * 4
      const i01 = (y1 * srcW + x0) * 4
      const i11 = (y1 * srcW + x1) * 4
      const o = (y * dstW + x) * 4
      for (let c = 0; c < 4; c++) {
        const top = src[i00 + c] * (1 - fx) + src[i10 + c] * fx
        const bot = src[i01 + c] * (1 - fx) + src[i11 + c] * fx
        out[o + c] = Math.max(0, Math.min(255, Math.round(top * (1 - fy) + bot * fy)))
      }
    }
  }
  return out
}
