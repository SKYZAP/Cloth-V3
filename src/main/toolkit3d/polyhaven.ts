import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fetchWithWebCa } from '../web/transport'
import { formatBytes, resolveWriteTarget, type ToolkitIoOpts, type ToolkitToolOutput } from './io'
import { decodeImageRgba, packOrmRgba } from './pbr'
import { encodePngRgba, resizeRgba } from './png'

export const POLYHAVEN_TYPES = ['hdris', 'textures', 'models'] as const
export type PolyHavenType = (typeof POLYHAVEN_TYPES)[number]
export const POLYHAVEN_RES = ['1k', '2k', '4k'] as const
export type PolyHavenRes = (typeof POLYHAVEN_RES)[number]

const DEFAULT_BASE = 'https://api.polyhaven.com'
const CATALOG_TTL_MS = 24 * 60 * 60_000
const UA = 'Cloth-3D-Toolkit/1.0'

export interface PolyHavenHttpOpts {
  baseUrl?: string
  caCertPath?: string
  dataDir?: string
  fetchFn?: typeof fetch
  signal?: AbortSignal
}

interface CatalogEntry {
  name?: string
  categories?: string[]
  tags?: string[]
  download_count?: number
  max_resolution?: [number, number]
}

interface FileLeaf {
  url?: string
  size?: number
}

type FileTree = Record<string, unknown>

const memCatalog = new Map<string, { fetchedAt: number; data: Record<string, CatalogEntry> }>()

type HttpResponse = Pick<Response, 'ok' | 'status' | 'json' | 'arrayBuffer'>

function makeFetch(opts: PolyHavenHttpOpts): (url: string) => Promise<HttpResponse> {
  if (opts.fetchFn) {
    const fn = opts.fetchFn
    return (url) => fn(url, { headers: { 'user-agent': UA }, signal: opts.signal ?? AbortSignal.timeout(30_000) })
  }
  return (url) =>
    fetchWithWebCa(
      url,
      { headers: { 'user-agent': UA }, signal: opts.signal ?? AbortSignal.timeout(30_000) },
      opts.caCertPath
    )
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function catalogCachePath(dataDir: string, type: PolyHavenType): string {
  return join(dataDir, 'cache', 'polyhaven', `catalog-${type}.json`)
}

async function loadCatalog(type: PolyHavenType, opts: PolyHavenHttpOpts): Promise<Record<string, CatalogEntry>> {
  const base = (opts.baseUrl || DEFAULT_BASE).replace(/\/+$/, '')
  const cacheKey = `${base}::${type}`
  const mem = memCatalog.get(cacheKey)
  if (mem && Date.now() - mem.fetchedAt < CATALOG_TTL_MS) return mem.data

  let staleDisk: Record<string, CatalogEntry> | null = null
  if (opts.dataDir && !opts.baseUrl) {
    const file = catalogCachePath(opts.dataDir, type)
    try {
      const info = await stat(file)
      const parsed = JSON.parse(await readFile(file, 'utf8')) as Record<string, CatalogEntry>
      if (Date.now() - info.mtimeMs < CATALOG_TTL_MS) {
        memCatalog.set(cacheKey, { fetchedAt: info.mtimeMs, data: parsed })
        return parsed
      }
      staleDisk = parsed
    } catch {
      staleDisk = null
    }
  }

  try {
    const res = await makeFetch(opts)(`${base}/assets?t=${type}`)
    if (!res.ok) throw new Error(`Poly Haven catalog failed (HTTP ${res.status})`)
    const data = (await res.json()) as Record<string, CatalogEntry>
    memCatalog.set(cacheKey, { fetchedAt: Date.now(), data })
    if (opts.dataDir && !opts.baseUrl) {
      const file = catalogCachePath(opts.dataDir, type)
      await mkdir(join(opts.dataDir, 'cache', 'polyhaven'), { recursive: true })
      await writeFile(file, JSON.stringify(data))
    }
    return data
  } catch (err) {
    if (staleDisk) return staleDisk
    throw err
  }
}

export async function polyhavenSearch(
  args: { type: PolyHavenType; query?: string; category?: string; limit?: number },
  opts: PolyHavenHttpOpts = {}
): Promise<ToolkitToolOutput> {
  const catalog = await loadCatalog(args.type, opts)
  const queryTerms = (args.query ?? '')
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
  const catFilter = (args.category ?? '').trim().toLowerCase()
  const limit = Math.max(1, Math.min(30, Math.round(args.limit ?? 12)))

  const scored: Array<{ id: string; entry: CatalogEntry; score: number }> = []
  for (const [id, entry] of Object.entries(catalog)) {
    const categories = (entry.categories ?? []).map((c) => c.toLowerCase())
    if (catFilter && !categories.some((c) => c.includes(catFilter))) continue
    const tags = (entry.tags ?? []).map((t) => t.toLowerCase())
    const hay = `${id.toLowerCase()} ${(entry.name ?? '').toLowerCase()} ${categories.join(' ')} ${tags.join(' ')}`
    let score = 0
    let matched = true
    for (const term of queryTerms) {
      if (!hay.includes(term)) {
        matched = false
        break
      }
      score += id.toLowerCase().includes(term) ? 10 : tags.some((t) => t.includes(term)) ? 5 : 2
    }
    if (!matched) continue
    scored.push({ id, entry, score })
  }

  scored.sort((a, b) => b.score - a.score || (b.entry.download_count ?? 0) - (a.entry.download_count ?? 0))
  const top = scored.slice(0, limit)
  if (top.length === 0) {
    return {
      text: `No Poly Haven ${args.type} matched query="${args.query ?? ''}" category="${args.category ?? ''}".`,
      images: [],
      files: []
    }
  }

  const lines = [`Found ${scored.length} Poly Haven ${args.type} (showing ${top.length}, CC0):`]
  for (const { id, entry } of top) {
    const cats = (entry.categories ?? []).slice(0, 3).join(', ')
    const tags = (entry.tags ?? []).slice(0, 5).join(', ')
    const res = entry.max_resolution ? `${entry.max_resolution[0]}x${entry.max_resolution[1]}` : ''
    lines.push(`- ${id}: ${entry.name || id}${res ? ` [max ${res}]` : ''}${cats ? ` (${cats})` : ''}${tags ? ` — ${tags}` : ''}`)
  }
  return { text: lines.join('\n'), images: [], files: [] }
}

function pickLeaf(node: unknown, res: PolyHavenRes, preferredFormats: string[]): { url: string; ext: string } | null {
  if (!isRecord(node)) return null
  const byRes = node[res]
  if (!isRecord(byRes)) return null
  for (const fmt of preferredFormats) {
    const leaf = byRes[fmt] as FileLeaf | undefined
    if (isRecord(leaf) && typeof leaf.url === 'string' && leaf.url) return { url: leaf.url, ext: fmt }
  }
  for (const [fmt, leaf] of Object.entries(byRes)) {
    if (isRecord(leaf) && typeof leaf.url === 'string' && leaf.url) return { url: leaf.url, ext: fmt }
  }
  return null
}

async function fetchCachedFile(
  url: string,
  cacheFile: string | null,
  opts: PolyHavenHttpOpts
): Promise<{ path: string | null; bytes: Buffer }> {
  if (cacheFile) {
    try {
      const existing = await readFile(cacheFile)
      return { path: cacheFile, bytes: existing }
    } catch {
      void 0
    }
  }
  const res = await makeFetch(opts)(url)
  if (!res.ok) throw new Error(`Failed to download ${url} (HTTP ${res.status})`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (cacheFile) {
    await mkdir(dirname(cacheFile), { recursive: true })
    await writeFile(cacheFile, bytes)
  }
  return { path: cacheFile, bytes }
}

function fillChannel(src: Buffer | null, fallback: number, width: number, height: number): Uint8Array {
  const count = width * height
  const out = new Uint8Array(count)
  if (!src) {
    out.fill(fallback)
    return out
  }
  const decoded = decodeImageRgba(src)
  const data = decoded.width === width && decoded.height === height ? decoded.data : resizeRgba(decoded.data, decoded.width, decoded.height, width, height)
  for (let i = 0; i < count; i++) out[i] = data[i * 4]
  return out
}

export async function polyhavenDownload(
  args: { id: string; type: PolyHavenType; outDir: string; resolution?: PolyHavenRes; format?: string; packOrm?: boolean },
  io: ToolkitIoOpts,
  opts: PolyHavenHttpOpts = {}
): Promise<ToolkitToolOutput> {
  const id = args.id.trim().replace(/[^a-zA-Z0-9_-]/g, '')
  if (!id) throw new Error('Invalid Poly Haven asset id')
  const res = args.resolution ?? '1k'
  const outTarget = await resolveWriteTarget(args.outDir, io)
  await mkdir(outTarget.absPath, { recursive: true })

  const base = (opts.baseUrl || DEFAULT_BASE).replace(/\/+$/, '')
  const cacheRoot = opts.dataDir && !opts.baseUrl ? join(opts.dataDir, 'cache', 'polyhaven', args.type, id, res) : null

  const filesRes = await makeFetch(opts)(`${base}/files/${encodeURIComponent(id)}`)
  if (!filesRes.ok) throw new Error(`Poly Haven asset '${id}' not found (HTTP ${filesRes.status})`)
  const tree = (await filesRes.json()) as FileTree

  const saved: Array<{ name: string; bytes: number }> = []
  const absFiles: string[] = []
  const writeAsset = async (name: string, data: Buffer): Promise<void> => {
    const abs = join(outTarget.absPath, name)
    await writeFile(abs, data)
    if (outTarget.inWorkspace) io.onFile?.(abs)
    absFiles.push(abs)
    saved.push({ name, bytes: data.length })
  }
  const copyOrDownload = async (name: string, url: string): Promise<Buffer> => {
    const cacheFile = cacheRoot ? join(cacheRoot, name) : null
    const got = await fetchCachedFile(url, cacheFile, opts)
    if (cacheFile && got.path) {
      const abs = join(outTarget.absPath, name)
      await copyFile(got.path, abs)
      if (outTarget.inWorkspace) io.onFile?.(abs)
      absFiles.push(abs)
      saved.push({ name, bytes: got.bytes.length })
      return got.bytes
    }
    await writeAsset(name, got.bytes)
    return got.bytes
  }

  if (args.type === 'hdris') {
    const pref = args.format ? [args.format, 'hdr', 'exr'] : ['hdr', 'exr']
    const leaf = pickLeaf(tree.hdri, res, pref)
    if (!leaf) throw new Error(`No HDRI found for '${id}' at ${res}`)
    await copyOrDownload(`${id}_${res}.${leaf.ext}`, leaf.url)
  } else if (args.type === 'models') {
    const leaf = pickLeaf(tree.glb, res, ['glb']) ?? pickLeaf(tree.gltf, res, ['gltf'])
    if (!leaf) throw new Error(`No GLB/GLTF model found for '${id}' at ${res}`)
    await copyOrDownload(`${id}_${res}.${leaf.ext}`, leaf.url)
  } else {
    const pref = args.format ? [args.format, 'png', 'jpg'] : ['png', 'jpg']
    const channels: Array<[string, string[]]> = [
      ['albedo', ['Diffuse', 'diff', 'col', 'albedo']],
      ['normal', ['nor_gl', 'Normal', 'nor_dx']],
      ['roughness', ['Rough', 'roughness', 'rough']],
      ['ao', ['AO', 'ao']],
      ['metallic', ['Metal', 'metalness', 'metal']],
      ['displacement', ['Displacement', 'disp', 'bump']]
    ]
    const buffers: Record<string, Buffer | null> = {}
    for (const [label, keys] of channels) {
      let leaf: { url: string; ext: string } | null = null
      for (const k of keys) {
        leaf = pickLeaf(tree[k], res, pref)
        if (leaf) break
      }
      if (!leaf) continue
      buffers[label] = await copyOrDownload(`${label}.${leaf.ext}`, leaf.url)
    }
    if (saved.length === 0) throw new Error(`No texture maps found for '${id}' at ${res}`)

    if (args.packOrm !== false && (buffers.ao || buffers.roughness || buffers.metallic)) {
      const refBuf = buffers.roughness ?? buffers.ao ?? buffers.metallic ?? buffers.albedo
      if (refBuf) {
        const ref = decodeImageRgba(refBuf)
        const ao = fillChannel(buffers.ao ?? null, 255, ref.width, ref.height)
        const rough = fillChannel(buffers.roughness ?? null, 200, ref.width, ref.height)
        const metal = fillChannel(buffers.metallic ?? null, 0, ref.width, ref.height)
        const ormPng = encodePngRgba(ref.width, ref.height, packOrmRgba(ref.width, ref.height, ao, rough, metal))
        await writeAsset('orm.png', ormPng)
      }
    }
  }

  const total = saved.reduce((s, f) => s + f.bytes, 0)
  return {
    text: `OK downloaded Poly Haven ${args.type} '${id}' (${res}) to '${outTarget.displayPath}' (${formatBytes(total)}):\n${saved.map((f) => `- ${f.name} (${formatBytes(f.bytes)})`).join('\n')}`,
    images: [],
    files: absFiles
  }
}
