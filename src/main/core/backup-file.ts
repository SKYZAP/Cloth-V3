import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt } from 'node:crypto'
import { lstat, mkdir, open, readdir, rm, type FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { absent } from '@shared/failures'
import { createGunzip, createGzip } from 'node:zlib'
import { renameSoon } from './rename'

const MAGIC = Buffer.from('CLOTHBAK1\n')
const FRAME = 1024 * 1024
const MAX_HEADER = 64 * 1024
const MAX_META = 64 * 1024
const TAG = 16
const DIGEST = 32
const KDF = { N: 2 ** 17, r: 8, p: 1 } as const
const MAX_KDF_MEMORY = 512 * 1024 * 1024

export const WRONG_PASSWORD = 'That password doesn’t open this file.'
export const NOT_A_BACKUP = 'This isn’t a Cloth backup file.'
export const DAMAGED = 'This backup file is damaged or incomplete, so nothing was changed.'

export interface BackupHeader {
  format: 1
  locked: boolean
  createdAt: number
  appVersion: string
  kdf?: { salt: string; N: number; r: number; p: number }
}

export interface PackedFile {
  path: string
  from: string
}

interface EntryMeta {
  path: string
  size: number
}

const u32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}

function deriveKey(password: string, kdf: NonNullable<BackupHeader['kdf']>): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), Buffer.from(kdf.salt, 'base64'), 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: MAX_KDF_MEMORY }, (err, key) => (err ? reject(err) : resolve(key)))
  )
}

function bound(headerHash: Buffer, index: number, last: boolean): Buffer {
  const b = Buffer.alloc(9)
  b.writeBigUInt64BE(BigInt(index))
  b[8] = last ? 1 : 0
  return Buffer.concat([headerHash, b])
}

function nonce(index: number): Buffer {
  const b = Buffer.alloc(12)
  b.writeBigUInt64BE(BigInt(index), 4)
  return b
}

class Frames {
  private index = 0
  private chain: Buffer

  constructor(
    private headerHash: Buffer,
    private key: Buffer | null
  ) {
    this.chain = headerHash
  }

  get proofSize(): number {
    return this.key ? TAG : DIGEST
  }

  seal(data: Buffer, last: boolean): Buffer[] {
    const aad = bound(this.headerHash, this.index, last)
    const head = Buffer.concat([u32(data.length), Buffer.from([last ? 1 : 0])])
    if (this.key) {
      const c = createCipheriv('aes-256-gcm', this.key, nonce(this.index++))
      c.setAAD(aad)
      const body = Buffer.concat([c.update(data), c.final()])
      return [head, c.getAuthTag(), body]
    }
    this.index++
    this.chain = createHash('sha256').update(this.chain).update(aad).update(data).digest()
    return [head, this.chain, data]
  }

  open(proof: Buffer, body: Buffer, last: boolean): Buffer {
    const index = this.index++
    const aad = bound(this.headerHash, index, last)
    if (this.key) {
      try {
        const d = createDecipheriv('aes-256-gcm', this.key, nonce(index))
        d.setAAD(aad)
        d.setAuthTag(proof)
        return Buffer.concat([d.update(body), d.final()])
      } catch {
        throw new Error(index === 0 ? WRONG_PASSWORD : DAMAGED)
      }
    }
    this.chain = createHash('sha256').update(this.chain).update(aad).update(body).digest()
    if (!this.chain.equals(proof)) throw new Error(DAMAGED)
    return body
  }
}

export async function filesUnder(dir: string, prefix: string, skip: (rel: string) => boolean = () => false): Promise<PackedFile[]> {
  const out: PackedFile[] = []
  const walk = async (at: string, rel: string) => {
    for (const e of await readdir(at, { withFileTypes: true })) {
      const next = rel ? `${rel}/${e.name}` : e.name
      if (skip(next)) continue
      if (e.isDirectory()) await walk(join(at, e.name), next)
      else if (e.isFile()) out.push({ path: `${prefix}/${next}`, from: join(at, e.name) })
    }
  }
  if ((await lstat(dir).catch(absent(null)))?.isDirectory()) await walk(dir, '')
  return out
}

async function* entries(summary: unknown, files: PackedFile[]): AsyncGenerator<Buffer> {
  const meta = (m: unknown) => {
    const b = Buffer.from(JSON.stringify(m))
    return Buffer.concat([u32(b.length), b])
  }
  yield meta(summary)
  for (const f of files) {
    const handle = await open(f.from, 'r')
    try {
      const { size } = await handle.stat()
      yield meta({ path: f.path, size } satisfies EntryMeta)
      if (!size) continue
      let sent = 0
      for await (const chunk of handle.createReadStream({ start: 0, end: size - 1, autoClose: false }) as AsyncIterable<Buffer>) {
        sent += chunk.length
        yield chunk
      }
      if (sent !== size) throw new Error(`${f.path} changed while it was being backed up. Try again.`)
    } finally {
      await handle.close()
    }
  }
  yield u32(0)
}

export async function writeBackupFile(target: string, opts: { password?: string; appVersion: string; summary: unknown; files: PackedFile[]; now?: number }): Promise<number> {
  const kdf = opts.password ? { salt: randomBytes(16).toString('base64'), ...KDF } : undefined
  const header: BackupHeader = { format: 1, locked: !!kdf, createdAt: opts.now ?? Date.now(), appVersion: opts.appVersion, ...(kdf ? { kdf } : {}) }
  const headerBytes = Buffer.from(JSON.stringify(header))
  const frames = new Frames(createHash('sha256').update(headerBytes).digest(), kdf && opts.password ? await deriveKey(opts.password, kdf) : null)
  await mkdir(dirname(target), { recursive: true })
  const partial = `${target}.${randomBytes(4).toString('hex')}.part`
  let bytes = 0
  try {
    const out = await open(partial, 'wx', 0o600)
    try {
      const write = async (parts: Buffer[]) => {
        for (const p of parts) {
          await out.writeFile(p)
          bytes += p.length
        }
      }
      await write([MAGIC, u32(headerBytes.length), headerBytes])
      let held = Buffer.alloc(0)
      const source = Readable.from(entries(opts.summary, opts.files), { objectMode: false })
      const zip = createGzip()
      source.on('error', (err) => zip.destroy(err))
      for await (const chunk of source.pipe(zip) as AsyncIterable<Buffer>) {
        held = Buffer.concat([held, chunk])
        while (held.length > FRAME) {
          await write(frames.seal(held.subarray(0, FRAME), false))
          held = held.subarray(FRAME)
        }
      }
      await write(frames.seal(held, true))
      await out.sync()
    } finally {
      await out.close()
    }
    await renameSoon(partial, target)
    return bytes
  } catch (err) {
    await rm(partial, { force: true })
    throw err
  }
}

async function exactly(file: FileHandle, size: number): Promise<Buffer> {
  const b = Buffer.alloc(size)
  let got = 0
  while (got < size) {
    const { bytesRead } = await file.read(b, got, size - got, null)
    if (!bytesRead) throw new Error(DAMAGED)
    got += bytesRead
  }
  return b
}

const isPower = (n: number) => Number.isInteger(n) && n > 1 && (n & (n - 1)) === 0

async function readHead(file: FileHandle): Promise<{ header: BackupHeader; hash: Buffer }> {
  const { size: length } = await file.stat()
  if (length < MAGIC.length + 4) throw new Error(NOT_A_BACKUP)
  const start = await exactly(file, MAGIC.length + 4)
  if (!start.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error(NOT_A_BACKUP)
  const size = start.readUInt32BE(MAGIC.length)
  if (size > MAX_HEADER) throw new Error(DAMAGED)
  const bytes = await exactly(file, size)
  let header: BackupHeader
  try {
    header = JSON.parse(bytes.toString('utf8')) as BackupHeader
  } catch {
    throw new Error(DAMAGED)
  }
  if (header.format !== 1) throw new Error('This backup was made by a newer Cloth. Update Cloth, then try again.')
  const k = header.kdf
  if (header.locked && (!k || !isPower(k.N) || k.N < 2 ** 14 || k.N > 2 ** 18 || k.r !== 8 || k.p !== 1 || typeof k.salt !== 'string')) throw new Error(DAMAGED)
  return { header, hash: createHash('sha256').update(bytes).digest() }
}

export async function backupHeader(path: string): Promise<BackupHeader> {
  const file = await open(path, 'r')
  try {
    return (await readHead(file)).header
  } finally {
    await file.close()
  }
}

async function* opened(file: FileHandle, frames: Frames): AsyncGenerator<Buffer> {
  for (;;) {
    const head = await exactly(file, 5)
    const size = head.readUInt32BE(0)
    const last = head[4] === 1
    if (size > FRAME || head[4] > 1) throw new Error(DAMAGED)
    const proof = await exactly(file, frames.proofSize)
    yield frames.open(proof, await exactly(file, size), last)
    if (last) break
  }
  const { bytesRead } = await file.read(Buffer.alloc(1), 0, 1, null)
  if (bytesRead) throw new Error(DAMAGED)
}

class Bytes {
  private held: Buffer = Buffer.alloc(0)
  private readonly from: AsyncIterator<Buffer>

  constructor(source: AsyncIterable<Buffer>) {
    this.from = source[Symbol.asyncIterator]()
  }

  async some(max: number): Promise<Buffer> {
    while (!this.held.length) {
      const next = await this.from.next()
      if (next.done) throw new Error(DAMAGED)
      this.held = next.value
    }
    const out = this.held.subarray(0, max)
    this.held = this.held.subarray(out.length)
    return out
  }

  async take(size: number): Promise<Buffer> {
    const parts: Buffer[] = []
    for (let left = size; left > 0; ) {
      const part = await this.some(left)
      parts.push(part)
      left -= part.length
    }
    return Buffer.concat(parts)
  }

  async ended(): Promise<boolean> {
    return !this.held.length && !!(await this.from.next()).done
  }
}

export function safePath(path: unknown): path is string {
  if (typeof path !== 'string' || !path || path.length > 1024) return false
  return path.split('/').every((part) => part && part !== '.' && part !== '..' && !/[\\:\0<>"|?*]/.test(part) && !/[. ]$/.test(part))
}

const WINDOWS_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i

export function portableFiles(files: PackedFile[]): { files: PackedFile[]; leftOut: string[] } {
  const seen = new Set<string>()
  const leftOut: string[] = []
  const kept = files.filter((f) => {
    const key = f.path.normalize('NFC').toLowerCase()
    const fits = safePath(f.path) && !f.path.split('/').some((part) => WINDOWS_DEVICE.test(part)) && !seen.has(key)
    seen.add(key)
    if (!fits) leftOut.push(f.path)
    return fits
  })
  return { files: kept, leftOut }
}

export async function readBackupFile(
  path: string,
  opts: { password?: string; into: string; accept: (path: string) => boolean; room: () => Promise<number> }
): Promise<{ header: BackupHeader; summary: unknown }> {
  const file = await open(path, 'r')
  let source: Readable | null = null
  try {
    const { header, hash } = await readHead(file)
    if (header.locked && !opts.password) throw new Error('This file is locked. Enter its password.')
    const frames = new Frames(hash, header.locked && header.kdf ? await deriveKey(opts.password ?? '', header.kdf) : null)
    source = Readable.from(opened(file, frames), { objectMode: false })
    const unzip = createGunzip()
    source.on('error', (err) => unzip.destroy(err))
    const plain = new Bytes(source.pipe(unzip) as AsyncIterable<Buffer>)
    const meta = async (): Promise<unknown> => {
      const size = (await plain.take(4)).readUInt32BE(0)
      if (!size) return null
      if (size > MAX_META) throw new Error(DAMAGED)
      return JSON.parse((await plain.take(size)).toString('utf8'))
    }
    const summary = await meta()
    let room = await opts.room()
    const seen = new Set<string>()
    for (;;) {
      const entry = (await meta()) as EntryMeta | null
      if (!entry) break
      if (!safePath(entry.path) || !opts.accept(entry.path) || !Number.isSafeInteger(entry.size) || entry.size < 0) throw new Error(DAMAGED)
      const key = entry.path.normalize('NFC').toLowerCase()
      if (seen.has(key)) throw new Error(DAMAGED)
      seen.add(key)
      room -= entry.size
      if (room < 0) throw new Error('There isn’t enough free space to restore this backup.')
      const target = join(opts.into, ...entry.path.split('/'))
      await mkdir(dirname(target), { recursive: true })
      const out = await open(target, 'wx', 0o600)
      try {
        for (let left = entry.size; left > 0; ) {
          const part = await plain.some(left)
          await out.writeFile(part)
          left -= part.length
        }
        await out.sync()
      } finally {
        await out.close()
      }
    }
    if (!(await plain.ended())) throw new Error(DAMAGED)
    return { header, summary }
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : ''
    if (code.startsWith('Z_') || code === 'ERR_STREAM_PREMATURE_CLOSE' || err instanceof SyntaxError) throw new Error(DAMAGED, { cause: err })
    throw err
  } finally {
    source?.destroy()
    await file.close()
  }
}
