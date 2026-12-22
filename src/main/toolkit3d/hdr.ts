export function encodeHdr(width: number, height: number, rgb: Float32Array): Buffer {
  const head = Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`, 'ascii')
  const packed = width >= 8 && width <= 32767
  const row = [0, 1, 2, 3].map(() => new Uint8Array(width))
  const bytes: number[] = []
  const parts: Buffer[] = [head]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 3
      const top = Math.max(rgb[o], rgb[o + 1], rgb[o + 2])
      const e = top > 1e-30 ? Math.floor(Math.log2(top)) + 1 : -128
      const k = top > 1e-30 ? 256 / 2 ** e : 0
      for (let c = 0; c < 3; c++) row[c][x] = Math.max(0, Math.min(255, Math.floor(rgb[o + c] * k)))
      row[3][x] = e + 128
    }
    bytes.length = 0
    if (!packed) for (let x = 0; x < width; x++) bytes.push(row[0][x], row[1][x], row[2][x], row[3][x])
    else {
      bytes.push(2, 2, width >> 8, width & 255)
      for (const line of row) {
        let x = 0
        while (x < width) {
          let run = 1
          while (x + run < width && run < 127 && line[x + run] === line[x]) run++
          if (run > 2) {
            bytes.push(128 + run, line[x])
            x += run
            continue
          }
          const start = x
          while (x < width && x - start < 128 && !(x + 2 < width && line[x] === line[x + 1] && line[x] === line[x + 2])) x++
          bytes.push(x - start)
          for (let i = start; i < x; i++) bytes.push(line[i])
        }
      }
    }
    parts.push(Buffer.from(bytes))
  }
  return Buffer.concat(parts)
}

export function decodeHdr(buf: Uint8Array): { width: number; height: number; rgb: Float32Array } {
  let at = 0
  const line = (): string => {
    let s = ''
    while (at < buf.length && buf[at] !== 10) s += String.fromCharCode(buf[at++])
    at++
    return s
  }
  if (!line().startsWith('#?')) throw new Error('Not a Radiance .hdr file')
  while (line() !== '') if (at >= buf.length) throw new Error('The .hdr file has no image')
  const size = /-Y (\d+) \+X (\d+)/.exec(line())
  if (!size) throw new Error('The .hdr file is stored in an unsupported direction')
  const [height, width] = [Number(size[1]), Number(size[2])]
  const rgb = new Float32Array(width * height * 3)
  const row = new Uint8Array(width * 4)
  for (let y = 0; y < height; y++) {
    if (width >= 8 && width < 32768 && buf[at] === 2 && buf[at + 1] === 2) {
      at += 4
      for (let c = 0; c < 4; c++) {
        let x = 0
        while (x < width) {
          const n = buf[at++]
          if (n > 128) {
            for (let i = 0; i < n - 128; i++) row[x++ * 4 + c] = buf[at]
            at++
          } else for (let i = 0; i < n; i++) row[x++ * 4 + c] = buf[at++]
        }
      }
    } else {
      row.set(buf.subarray(at, at + width * 4))
      at += width * 4
    }
    for (let x = 0; x < width; x++) {
      const k = row[x * 4 + 3] ? 2 ** (row[x * 4 + 3] - 136) : 0
      for (let c = 0; c < 3; c++) rgb[(y * width + x) * 3 + c] = (row[x * 4 + c] + 0.5) * k
    }
  }
  return { width, height, rgb }
}
