import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { marked } from 'marked'
import type { MockupInfo, Swatch, SwatchFormat, SwatchLink, SwatchPatch, SwatchServerStatus } from '@shared/swatches'
import { boardPage, mergeBoards, overviewPage, type BoardInput, type MockupVersion, type StoredBoard } from './mockups'
import { applySwatchPatches, injectHtmlBridge, mermaidPage, model3dPage, reactPage } from './runtime'
import { renderPage, renderPageDetailed, shrinkPng, type RenderDetailedOptions, type RenderPage, type RenderPageDetailed } from './render'
import { confine } from '../agent/workspace'
import { errorMessage, newId, type Ctx } from '../core/context'
import type { SettingsService } from '../core/settings'
import { hostAddresses } from '../remote/server'

/** A swatch on disk: its details and the secret in its link. */
interface Stored extends Swatch {
  key: string
}

export const SWATCH_LIMIT = 5 * 1024 * 1024
export const SWATCH_STORAGE_LIMIT = 512 * 1024
/** Formats publish takes; a mockup comes from publishMockup. */
const FORMATS: SwatchFormat[] = ['html', 'react', 'mermaid', '3d', 'markdown', 'svg']
const EXT: Record<SwatchFormat, string> = { html: 'html', react: 'tsx', mermaid: 'mmd', '3d': 'sculta', markdown: 'md', svg: 'svg', mockup: 'json' }
/** Versions kept on disk per swatch or mockup (older ones are pruned). */
const MOCKUP_VERSIONS = 20
const SWATCH_VERSIONS = 20
const THUMB_PX = 560
/** The size a page is rendered at for its card: a desktop window. */
const COVER_W = 1280
const COVER_H = 800

/**
 * Every swatch page runs sandboxed: an opaque origin, so it can't read Cloth's or another swatch's data, and
 * markdown and SVG can't run scripts at all. HTML/React/Mermaid may load libraries from the web (charts, maps,
 * esm.sh) and talk to their own secret-keyed `/storage` endpoint via `connect-src`.
 * No frame-ancestors: `frame-ancestors *` doesn't match the installed app's file:// page, which then can't show
 * swatches at all. Any page may frame one; the link's key is what keeps it private.
 */
const SCRIPTED_CSP = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads; default-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self' http: https: data: blob:"
const CSP: Record<SwatchFormat, string> = {
  html: SCRIPTED_CSP,
  react: SCRIPTED_CSP,
  mermaid: SCRIPTED_CSP,
  '3d': SCRIPTED_CSP,
  markdown: "sandbox allow-popups; default-src 'none'; img-src https: data:; style-src 'unsafe-inline'",
  svg: "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'",
  // The overview a mockup's link opens: its boards in frames, each a board page with the html policy.
  mockup: "sandbox allow-scripts allow-popups; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-src *"
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** A markdown swatch as a readable page, light or dark with the viewer's device. */
export function markdownPage(title: string, md: string): string {
  const body = marked.parse(md, { async: false, gfm: true }) as string
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>
:root{color-scheme:light dark;--bg:#fbfbfc;--fg:#17171a;--muted:#5b5b66;--line:#e3e3e8;--code:#f1f1f4;--accent:#b01c36}
@media (prefers-color-scheme:dark){:root{--bg:#0f0f12;--fg:#f1f1f4;--muted:#bdbdc5;--line:#36363c;--code:#1e1e22;--accent:#f88d96}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.65 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:46rem;margin:0 auto;padding:40px 16px 72px}
h1,h2,h3{line-height:1.25;margin:1.6em 0 .5em}h1{font-size:1.9rem;margin-top:0}h2{font-size:1.35rem}h3{font-size:1.1rem}
p,ul,ol,table,pre,blockquote{margin:0 0 1em}a{color:var(--accent)}img{max-width:100%}
code{font:.88em ui-monospace,"Cascadia Code",monospace;background:var(--code);border-radius:4px;padding:.1em .35em}
pre{background:var(--code);border:1px solid var(--line);border-radius:8px;padding:12px 14px;overflow-x:auto}pre code{background:none;padding:0}
blockquote{border-left:3px solid var(--line);margin-left:0;padding-left:14px;color:var(--muted)}
table{border-collapse:collapse;display:block;overflow-x:auto}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left}
hr{border:0;border-top:1px solid var(--line);margin:2em 0}
</style></head><body><main>${body}</main></body></html>`
}

/** True when the request comes from this PC. */
function local(req: IncomingMessage): boolean {
  const a = req.socket.remoteAddress ?? ''
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1'
}

function sameKey(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export class SwatchService {
  private server: Server | null = null
  private error: string | null = null
  private boundPort = 0
  private op: Promise<unknown> = Promise.resolve()
  /** Thumbnails being made, by mockup id and version. */
  private thumbing = new Map<string, Promise<void>>()
  /** Versions whose thumbnails were tried already: one that failed isn't tried again (each try ends in an event that asks again). */
  private thumbsTried = new Set<string>()
  /** The design system a chat's mockups follow (its project's), set once the services are built. */
  designFor: (sessionId: string | null) => MockupVersion['design'] = () => null
  /** Write-through in-memory index of swatch metadata so list()/read() avoid synchronous disk scans on every event. */
  private index: Map<string, Stored> | null = null
  /** Scales a rendered page down for its card (Electron's image tools; swapped out in tests). */
  private shrink = shrinkPng

  constructor(
    private ctx: Ctx,
    private settings: SettingsService,
    private render: RenderPage = renderPage,
    private renderDetailed: RenderPageDetailed = renderPageDetailed
  ) {}

  private get dir(): string {
    return join(this.ctx.dataDir, 'swatches')
  }

  private ensureIndex(): Map<string, Stored> {
    if (this.index) return this.index
    const map = new Map<string, Stored>()
    if (existsSync(this.dir)) {
      for (const id of readdirSync(this.dir)) {
        if (!/^sw[a-f0-9]{16}$/.test(id)) continue
        try {
          map.set(id, JSON.parse(readFileSync(join(this.dir, id, 'meta.json'), 'utf8')) as Stored)
        } catch {
          // Ignore corrupt or incomplete directories.
        }
      }
    }
    this.index = map
    return map
  }

  private read(id: string): Stored | null {
    if (!/^sw[a-f0-9]{16}$/.test(id)) return null
    const cached = this.ensureIndex().get(id)
    if (cached) return { ...cached }
    try {
      const s = JSON.parse(readFileSync(join(this.dir, id, 'meta.json'), 'utf8')) as Stored
      this.ensureIndex().set(id, s)
      return { ...s }
    } catch {
      return null
    }
  }

  private write(s: Stored, content?: string): void {
    const dir = join(this.dir, s.id)
    mkdirSync(dir, { recursive: true })
    if (content !== undefined) {
      for (const f of FORMATS) if (f !== s.format) rmSync(join(dir, `content.${EXT[f]}`), { force: true })
      writeFileSync(join(dir, `content.${EXT[s.format]}`), content)
    }
    writeFileSync(join(dir, 'meta.json'), JSON.stringify(s))
    this.ensureIndex().set(s.id, { ...s })
  }

  private public(s: Stored): Swatch {
    const { key: _key, ...rest } = s
    return rest
  }

  list(): Swatch[] {
    return [...this.ensureIndex().values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((s) => this.public(s))
  }

  get(id: string): Swatch {
    const s = this.read(id)
    if (!s) throw new Error('That swatch no longer exists')
    return this.public(s)
  }

  private contentVersionDir(id: string): string {
    return join(this.dir, id, 'versions')
  }

  private contentVersionFile(id: string, v: number, format: SwatchFormat): string {
    return join(this.contentVersionDir(id), `v${v}.${EXT[format]}`)
  }

  private findVersionFile(id: string, v: number): { path: string; format: SwatchFormat } | null {
    const dir = this.contentVersionDir(id)
    for (const f of FORMATS) {
      const p = join(dir, `v${v}.${EXT[f]}`)
      if (existsSync(p)) return { path: p, format: f }
    }
    return null
  }

  /** Every saved version number for a swatch or mockup, oldest first. */
  listVersions(id: string): number[] {
    const s = this.read(id)
    if (!s) throw new Error('That swatch no longer exists')
    if (s.format === 'mockup') return this.versions(id)
    try {
      const found = readdirSync(this.contentVersionDir(id))
        .map((f) => /^v(\d+)\.[a-z]+$/.exec(f)?.[1])
        .filter((v): v is string => !!v)
        .map(Number)
      const uniq = [...new Set([...found, s.version])].sort((a, b) => a - b)
      return uniq
    } catch {
      return [s.version]
    }
  }

  private readContentVersion(s: Stored, v?: number): { content: string; format: SwatchFormat } {
    if (v && v !== s.version) {
      const hit = this.findVersionFile(s.id, v)
      if (!hit) throw new Error(`Version ${v} of that swatch is no longer kept`)
      return { content: readFileSync(hit.path, 'utf8'), format: hit.format }
    }
    const latestFile = join(this.dir, s.id, `content.${EXT[s.format]}`)
    if (existsSync(latestFile)) return { content: readFileSync(latestFile, 'utf8'), format: s.format }
    const hit = this.findVersionFile(s.id, s.version)
    if (hit) return { content: readFileSync(hit.path, 'utf8'), format: hit.format }
    throw new Error('That swatch content is missing')
  }

  content(id: string, version?: number): string {
    const s = this.read(id)
    if (!s) throw new Error('That swatch no longer exists')
    if (s.format === 'mockup') return JSON.stringify(this.version(s, version), null, 2)
    return this.readContentVersion(s, version).content
  }

  /** Make a swatch, or a new version of one (by id, with full content or incremental patches). */
  publish(input: { title?: string; content?: string; patches?: SwatchPatch[]; format?: string; sessionId?: string | null; id?: string | null }): Swatch {
    const prev = input.id ? this.read(input.id) : null
    if (input.id && !prev) throw new Error(`There's no swatch ${input.id}. Leave id out to make a new one.`)
    if (prev?.format === 'mockup') throw new Error(`${input.id} is a mockup: change it with publish_mockup`)

    let nextContent: string
    if (Array.isArray(input.patches) && input.patches.length > 0) {
      if (!prev) throw new Error('patches require an existing swatch id')
      const base = this.readContentVersion(prev).content
      nextContent = applySwatchPatches(base, input.patches)
    } else {
      nextContent = String(input.content ?? '')
    }

    const bytes = Buffer.byteLength(nextContent)
    if (!nextContent.trim()) throw new Error('The swatch is empty: pass its full content or patches')
    if (bytes > SWATCH_LIMIT) throw new Error(`The swatch is ${Math.round(bytes / 1024)} KB; the limit is ${SWATCH_LIMIT / 1024 / 1024} MB`)
    const format = (FORMATS as string[]).includes(String(input.format))
      ? (input.format as SwatchFormat)
      : prev && Array.isArray(input.patches) && input.patches.length > 0
        ? prev.format
        : guessFormat(nextContent)
    const now = Date.now()
    const title = (input.title ?? '').trim().slice(0, 120) || prev?.title || 'Untitled swatch'
    const s: Stored = prev
      ? { ...prev, title, format, updatedAt: now, version: prev.version + 1, bytes }
      : { id: newId('sw'), key: randomBytes(18).toString('base64url'), title, format, sessionId: input.sessionId ?? null, createdAt: now, updatedAt: now, version: 1, bytes }

    // Preserve previous version on disk before updating if it predates versioned storage.
    const vDir = this.contentVersionDir(s.id)
    mkdirSync(vDir, { recursive: true })
    if (prev && !this.findVersionFile(s.id, prev.version)) {
      try {
        const oldContent = readFileSync(join(this.dir, s.id, `content.${EXT[prev.format]}`), 'utf8')
        writeFileSync(this.contentVersionFile(s.id, prev.version, prev.format), oldContent)
      } catch {
        // Ignore if legacy file wasn't present.
      }
    }

    this.write(s, nextContent)
    writeFileSync(this.contentVersionFile(s.id, s.version, s.format), nextContent)

    // Prune older versions beyond SWATCH_VERSIONS.
    const allVers = this.listVersions(s.id)
    for (const old of allVers.slice(0, -SWATCH_VERSIONS)) {
      const hit = this.findVersionFile(s.id, old)
      if (hit) rmSync(hit.path, { force: true })
    }

    this.ctx.emit('swatches', { type: 'changed', id: s.id })
    return this.public(s)
  }

  // ─── Mockups ──────────────────────────────────────────────────────────────────

  private versionFile(id: string, v: number): string {
    return join(this.dir, id, `mockup.v${v}.json`)
  }

  /** The versions of a mockup still on disk, oldest first. */
  private versions(id: string): number[] {
    try {
      return readdirSync(join(this.dir, id))
        .map((f) => /^mockup\.v(\d+)\.json$/.exec(f)?.[1])
        .filter((v): v is string => !!v)
        .map(Number)
        .sort((a, b) => a - b)
    } catch {
      return []
    }
  }

  private version(s: Stored, v = s.version): MockupVersion {
    try {
      return JSON.parse(readFileSync(this.versionFile(s.id, v), 'utf8')) as MockupVersion
    } catch {
      throw new Error(v === s.version ? 'That mockup no longer exists' : `Version ${v} of that mockup is no longer kept`)
    }
  }

  private mockupOf(id: string): Stored {
    const s = this.read(id)
    if (!s) throw new Error(`There's no mockup ${id}`)
    if (s.format !== 'mockup') throw new Error(`${id} is not a mockup`)
    return s
  }

  /**
   * Make a mockup, or its next version (by id): boards given replace those of the same name (only the fields given),
   * new names are added, `remove` takes boards out. The chat's project design goes into every board as CSS.
   */
  publishMockup(input: { title?: string; id?: string | null; sessionId?: string | null; boards: BoardInput[]; remove?: string[] }): { swatch: Swatch; mockup: MockupInfo } {
    const now = Date.now()
    const prev = input.id ? this.read(input.id) : null
    if (input.id && !prev) throw new Error(`There's no mockup ${input.id}. Leave id out to make a new one.`)
    if (prev && prev.format !== 'mockup') throw new Error(`${input.id} is a ${prev.format} swatch, not a mockup: change it with publish_swatch`)
    const before = prev ? this.version(prev).boards : []
    const boards = mergeBoards(before, input.boards ?? [], input.remove ?? [])
    const design = this.designFor(input.sessionId ?? prev?.sessionId ?? null)
    const title = (input.title ?? '').trim().slice(0, 120) || prev?.title || 'Untitled mockup'
    const bytes = boards.reduce((n, b) => n + Buffer.byteLength(b.html), 0)
    const s: Stored = prev
      ? { ...prev, title, updatedAt: now, version: prev.version + 1, bytes, boards: boards.length }
      : { id: newId('sw'), key: randomBytes(18).toString('base64url'), title, format: 'mockup', sessionId: input.sessionId ?? null, createdAt: now, updatedAt: now, version: 1, bytes, boards: boards.length }
    mkdirSync(join(this.dir, s.id), { recursive: true })
    writeFileSync(this.versionFile(s.id, s.version), JSON.stringify({ boards, design } satisfies MockupVersion))
    for (const old of this.versions(s.id).slice(0, -MOCKUP_VERSIONS)) {
      rmSync(this.versionFile(s.id, old), { force: true })
      rmSync(join(this.dir, s.id, 'thumbs', `v${old}`), { recursive: true, force: true })
    }
    this.write(s)
    this.ctx.emit('swatches', { type: 'changed', id: s.id })
    return { swatch: this.public(s), mockup: this.mockup(s.id) }
  }

  /** A mockup at a version (default: its latest), without the boards' markup. */
  mockup(id: string, v?: number): MockupInfo {
    const s = this.mockupOf(id)
    const at = v ?? s.version
    const ver = this.version(s, at)
    return { id, version: at, versions: this.versions(id), boards: ver.boards.map(({ html: _html, ...b }) => b), design: ver.design?.name ?? null }
  }

  private board(id: string, name: string, v?: number): { s: Stored; at: number; board: StoredBoard } {
    const s = this.mockupOf(id)
    const at = v ?? s.version
    const ver = this.version(s, at)
    const board = ver.boards.find((b) => b.name === name)
    if (!board) throw new Error(`The mockup has no board "${name}". Its boards: ${ver.boards.map((b) => b.name).join(', ')}`)
    return { s, at, board }
  }

  /** The local address of one board (as served, with the design and tweaks put in), with tweak values in its hash. */
  boardUrl(id: string, name: string, v?: number, tweaks?: Record<string, unknown>): string {
    const { s, at } = this.board(id, name, v)
    if (!this.server) throw new Error(this.error ?? 'The swatch server is not running')
    const hash = tweaks && Object.keys(tweaks).length ? `#tweaks=${encodeURIComponent(JSON.stringify(tweaks))}` : ''
    return `http://127.0.0.1:${this.boundPort}/s/${s.id}/${s.key}/b/${name}?v=${at}${hash}`
  }

  /** A board rendered to a PNG, at its size or another width (a phone, say), with tweak values set. */
  async snapshot(id: string, name: string, opts: { width?: number; height?: number; tweaks?: Record<string, unknown>; version?: number; maxSide?: number } = {}): Promise<{ png: Buffer; width: number; height: number }> {
    const { board } = this.board(id, name, opts.version)
    const width = Math.round(opts.width ?? board.width)
    const height = Math.round(opts.height ?? board.height)
    const png = await this.render(this.boardUrl(id, name, opts.version, opts.tweaks), width, height)
    return { png: opts.maxSide ? await this.shrink(png, opts.maxSide) : png, width, height }
  }

  /** Render a regular swatch page to a full desktop PNG (1280x800) using Cloth's headless renderer. */
  async renderSwatchPng(id: string, version?: number): Promise<Buffer> {
    const s = this.read(id)
    if (!s) throw new Error('That swatch no longer exists')
    if (s.format === 'mockup') throw new Error('Use board export for mockups')
    if (!this.server) throw new Error(this.error ?? 'The swatch server is not running')
    const at = version ?? s.version
    const url = `http://127.0.0.1:${this.boundPort}/s/${s.id}/${s.key}?v=${at}`
    return this.render(url, COVER_W, COVER_H)
  }

  /**
   * Render any published swatch (html, react, 3d, mermaid, markdown, svg) to a PNG + console errors
   * so vision models can visually inspect & critique live Three.js/WebGL/React/HTML pages.
   */
  async snapshotSwatch(
    id: string,
    opts: { width?: number; height?: number; version?: number; query?: string; click?: string; settleMs?: number; maxSide?: number } = {}
  ): Promise<{ png: Buffer; width: number; height: number; errors: string[]; title: string; format: SwatchFormat; version: number }> {
    const s = this.read(id)
    if (!s) throw new Error(`There's no swatch ${id}`)
    if (s.format === 'mockup') throw new Error(`${id} is a mockup: use look_at_mockup with a board name instead`)
    if (!this.server) throw new Error(this.error ?? 'The swatch server is not running')
    const at = opts.version ?? s.version
    const width = Math.max(320, Math.min(2560, Math.round(opts.width ?? 1280)))
    const height = Math.max(240, Math.min(2560, Math.round(opts.height ?? 720)))
    const extra = opts.query?.trim().replace(/^\?/, '')
    const url = `http://127.0.0.1:${this.boundPort}/s/${s.id}/${s.key}?v=${at}${extra ? `&${extra}` : ''}`
    const renderOpts: RenderDetailedOptions = { settleMs: opts.settleMs ?? (s.format === '3d' || s.format === 'react' || s.format === 'html' ? 1600 : 800), click: opts.click }
    const { png, errors } = await this.renderDetailed(url, width, height, renderOpts)
    return {
      png: opts.maxSide ? await this.shrink(png, opts.maxSide) : png,
      width,
      height,
      errors,
      title: s.title,
      format: s.format,
      version: at
    }
  }

  /**
   * Render a local HTML file inside the chat's workspace (e.g. a standalone Three.js/WebGL artifact)
   * over an ephemeral 127.0.0.1 static server confined strictly to the workspace root, returning PNG + console errors.
   */
  async snapshotWorkspaceHtml(
    workspace: string,
    relPath: string,
    opts: { width?: number; height?: number; query?: string; click?: string; settleMs?: number; maxSide?: number } = {}
  ): Promise<{ png: Buffer; width: number; height: number; errors: string[]; path: string }> {
    const abs = await confine(workspace, relPath)
    if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`File not found: ${relPath}`)
    const rootDir = dirname(abs)
    const entryName = basename(abs)
    const width = Math.max(320, Math.min(2560, Math.round(opts.width ?? 1280)))
    const height = Math.max(240, Math.min(2560, Math.round(opts.height ?? 720)))

    const mimeFor = (p: string): string => {
      switch (extname(p).toLowerCase()) {
        case '.html':
        case '.htm':
          return 'text/html; charset=utf-8'
        case '.js':
        case '.mjs':
          return 'text/javascript; charset=utf-8'
        case '.css':
          return 'text/css; charset=utf-8'
        case '.json':
          return 'application/json; charset=utf-8'
        case '.svg':
          return 'image/svg+xml'
        case '.png':
          return 'image/png'
        case '.jpg':
        case '.jpeg':
          return 'image/jpeg'
        case '.webp':
          return 'image/webp'
        case '.glb':
          return 'model/gltf-binary'
        case '.gltf':
          return 'model/gltf+json'
        case '.wasm':
          return 'application/wasm'
        case '.hdr':
        case '.exr':
        case '.bin':
          return 'application/octet-stream'
        default:
          return 'application/octet-stream'
      }
    }

    const tmpSrv = createServer((req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end()
      if (!local(req)) return void res.writeHead(403).end()
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      const reqRel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || entryName
      void confine(workspace, join(rootDir, reqRel))
        .then((fileAbs) => {
          if (!existsSync(fileAbs) || !statSync(fileAbs).isFile()) return void res.writeHead(404).end('Not found')
          const data = readFileSync(fileAbs)
          res.writeHead(200, { 'content-type': mimeFor(fileAbs), 'cache-control': 'no-store' }).end(req.method === 'HEAD' ? undefined : data)
        })
        .catch(() => void res.writeHead(403).end('Forbidden'))
    })

    const port = await new Promise<number>((resolve, reject) => {
      tmpSrv.once('error', reject)
      tmpSrv.listen(0, '127.0.0.1', () => {
        const addr = tmpSrv.address()
        resolve(typeof addr === 'object' && addr ? addr.port : 0)
      })
    })

    try {
      const extra = opts.query?.trim().replace(/^\?/, '')
      const url = `http://127.0.0.1:${port}/${encodeURIComponent(entryName)}${extra ? `?${extra}` : ''}`
      const { png, errors } = await this.renderDetailed(url, width, height, {
        settleMs: opts.settleMs ?? 1800,
        click: opts.click
      })
      return {
        png: opts.maxSide ? await this.shrink(png, opts.maxSide) : png,
        width,
        height,
        errors,
        path: relPath
      }
    } finally {
      await new Promise<void>((r) => tmpSrv.close(() => r()))
    }
  }

  /** Compile a Sculta-Pipe 3D swatch to binary .glb bytes (cached per version on disk). */
  private async compile3dGlb(s: Stored, v: number, source: string): Promise<Uint8Array> {
    const cacheDir = join(this.dir, s.id, 'glb')
    const cacheFile = join(cacheDir, `v${v}.glb`)
    try {
      return new Uint8Array(readFileSync(cacheFile))
    } catch {
      // Compile on first request for this version.
    }
    const { loadSculta } = await import('sculta-3d')
    const engine = await loadSculta()
    const session = engine.createSession()
    try {
      session.eval(source, { strict: true })
      const parts = Object.keys(session.inspect().parts ?? {})
      const bytes = parts.length > 1 ? session.exportSceneBytes('glb') : session.exportBytes('glb')
      mkdirSync(cacheDir, { recursive: true })
      writeFileSync(cacheFile, bytes)
      return bytes
    } finally {
      try {
        session.free()
      } catch {
        // Ignore cleanup errors.
      }
    }
  }

  /**
   * A picture of the swatch for its card in the library, as a data URL: a mockup's first board, or the page as it
   * renders at a desktop size. Null until made: it's made in the background, then a 'thumbs' event says to ask again.
   */
  cover(id: string): string | null {
    const s = this.read(id)
    if (!s) return null
    if (s.format === 'mockup') {
      const first = this.version(s, s.version).boards[0]
      return first ? (this.thumbs(id)[first.name] ?? null) : null
    }
    const dir = join(this.dir, id, 'thumbs')
    const file = join(dir, `cover-v${s.version}.png`)
    try {
      return `data:image/png;base64,${readFileSync(file).toString('base64')}`
    } catch {
      // Not made yet.
    }
    const key = `${id}:cover:${s.version}`
    if (this.server && !this.thumbing.has(key) && !this.thumbsTried.has(key)) {
      this.thumbsTried.add(key)
      const url = `http://127.0.0.1:${this.boundPort}/s/${s.id}/${s.key}`
      const job = (async () => {
        try {
          const png = await this.shrink(await this.render(url, COVER_W, COVER_H), THUMB_PX)
          mkdirSync(dir, { recursive: true })
          for (const old of readdirSync(dir)) if (/^cover-v\d+\.png$/.test(old)) rmSync(join(dir, old), { force: true })
          writeFileSync(file, png)
        } catch (err) {
          this.ctx.log('swatches', `cover of ${id} failed`, err)
        }
      })().finally(() => {
        this.thumbing.delete(key)
        this.ctx.emit('swatches', { type: 'thumbs', id })
      })
      this.thumbing.set(key, job)
    }
    return null
  }

  /**
   * Each board's thumbnail at a version, as data URLs (null where not made yet). Missing ones are made in the
   * background, one board at a time, then a 'thumbs' event says to ask again.
   */
  thumbs(id: string, v?: number): Record<string, string | null> {
    const s = this.mockupOf(id)
    const at = v ?? s.version
    const ver = this.version(s, at)
    const dir = join(this.dir, id, 'thumbs', `v${at}`)
    const out: Record<string, string | null> = {}
    const missing: string[] = []
    for (const b of ver.boards) {
      try {
        out[b.name] = `data:image/png;base64,${readFileSync(join(dir, `${b.name}.png`)).toString('base64')}`
      } catch {
        out[b.name] = null
        missing.push(b.name)
      }
    }
    const key = `${id}:${at}`
    if (missing.length && this.server && !this.thumbing.has(key) && !this.thumbsTried.has(key)) {
      this.thumbsTried.add(key)
      const job = (async () => {
        mkdirSync(dir, { recursive: true })
        for (const name of missing) {
          try {
            const { png } = await this.snapshot(id, name, { version: at, maxSide: THUMB_PX })
            writeFileSync(join(dir, `${name}.png`), png)
          } catch (err) {
            this.ctx.log('swatches', `thumbnail of ${id}/${name} failed`, err)
          }
        }
      })().finally(() => {
        this.thumbing.delete(key)
        this.ctx.emit('swatches', { type: 'thumbs', id })
      })
      this.thumbing.set(key, job)
    }
    return out
  }

  /** A mockup's link: its overview, one board (/b/<name>, ?v= for an older version), or its source as JSON. */
  private serveMockup(req: IncomingMessage, res: ServerResponse, s: Stored, rest: string, url: URL, common: Record<string, string>, notFound: () => void): void {
    const v = Number(url.searchParams.get('v')) || s.version
    let ver: MockupVersion
    try {
      ver = this.version(s, v)
    } catch {
      return notFound()
    }
    const body = (type: string, text: string, csp?: string) => void res.writeHead(200, { ...common, 'content-type': type, ...(csp ? { 'content-security-policy': csp } : {}) }).end(req.method === 'HEAD' ? undefined : text)
    if (rest === '/source') return body('application/json; charset=utf-8', JSON.stringify(ver, null, 2))
    if (rest.startsWith('/b/')) {
      const b = ver.boards.find((x) => x.name === rest.slice(3))
      return b ? body('text/html; charset=utf-8', boardPage(b, ver.design), CSP.html) : notFound()
    }
    return body('text/html; charset=utf-8', overviewPage(s.title, v, ver.boards, `/s/${s.id}/${s.key}`), CSP.mockup)
  }

  rename(id: string, title: string): Swatch {
    const s = this.read(id)
    if (!s) throw new Error('That swatch no longer exists')
    s.title = title.trim().slice(0, 120) || s.title
    this.write(s)
    this.ctx.emit('swatches', { type: 'changed', id })
    return this.public(s)
  }

  /** A new secret for its link: links handed out before stop working. */
  newLink(id: string): SwatchLink[] {
    const s = this.read(id)
    if (!s) throw new Error('That swatch no longer exists')
    s.key = randomBytes(18).toString('base64url')
    this.write(s)
    this.ctx.emit('swatches', { type: 'changed', id })
    return this.links(id)
  }

  remove(id: string): void {
    if (!this.read(id)) return
    this.index?.delete(id)
    rmSync(join(this.dir, id), { recursive: true, force: true })
    this.ctx.emit('swatches', { type: 'changed', id })
  }

  /** Where it can be opened: on this PC, and from other devices when network sharing is on. */
  links(id: string): SwatchLink[] {
    const s = this.read(id)
    if (!s) throw new Error('That swatch no longer exists')
    const port = this.boundPort || this.settings.get().swatchPort
    const path = `/s/${s.id}/${s.key}`
    const out: SwatchLink[] = [{ label: 'This computer', url: `http://127.0.0.1:${port}${path}`, kind: 'local' }]
    if (this.server && this.settings.get().swatchNetwork) for (const h of hostAddresses()) out.push({ label: h.label, url: `http://${h.address}:${port}${path}`, kind: h.kind })
    return out
  }

  status(): SwatchServerStatus {
    return { running: !!this.server, port: this.boundPort || this.settings.get().swatchPort, network: !!this.server && this.settings.get().swatchNetwork, error: this.error }
  }

  restart(): Promise<SwatchServerStatus> {
    const next = this.op.then(async () => {
      await this.shutdown()
      await this.start()
      return this.status()
    })
    this.op = next.catch(() => undefined)
    return next
  }

  stop(): Promise<void> {
    const next = this.op.then(() => this.shutdown())
    this.op = next.catch(() => undefined)
    return next
  }

  private async shutdown(): Promise<void> {
    const srv = this.server
    this.server = null
    this.boundPort = 0
    if (srv) await new Promise<void>((r) => srv.close(() => r()))
  }

  private async start(): Promise<void> {
    const { swatchPort: port, swatchNetwork: network } = this.settings.get()
    this.error = null
    const srv = createServer((req, res) => this.handle(req, res))
    await new Promise<void>((resolve) => {
      srv.once('error', (err: NodeJS.ErrnoException) => {
        this.error = err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Pick another in Settings › Swatches.` : errorMessage(err)
        resolve()
      })
      // Only this PC can connect unless network sharing is on.
      srv.listen(port, network ? '0.0.0.0' : '127.0.0.1', () => {
        this.server = srv
        this.boundPort = port
        resolve()
      })
    })
    this.ctx.emit('swatches', { type: 'status', status: this.status() })
  }

  private storagePath(id: string): string {
    return join(this.dir, id, 'storage.json')
  }

  private readStorage(id: string): Record<string, unknown> {
    try {
      const parsed = JSON.parse(readFileSync(this.storagePath(id), 'utf8'))
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  }

  private writeStorage(id: string, data: Record<string, unknown>): void {
    const raw = JSON.stringify(data)
    if (Buffer.byteLength(raw) > SWATCH_STORAGE_LIMIT) throw new Error(`Swatch storage exceeds ${SWATCH_STORAGE_LIMIT / 1024} KB limit`)
    mkdirSync(join(this.dir, id), { recursive: true })
    writeFileSync(this.storagePath(id), raw)
  }

  private handleStorage(req: IncomingMessage, res: ServerResponse, s: Stored, url: URL): void {
    const cors = {
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, PUT, DELETE, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'content-type': 'application/json; charset=utf-8'
    }
    if (req.method === 'OPTIONS') return void res.writeHead(204, cors).end()
    const key = url.searchParams.get('key')
    if (req.method === 'GET') {
      const store = this.readStorage(s.id)
      if (key !== null) return void res.writeHead(200, cors).end(JSON.stringify({ value: key in store ? store[key] : null }))
      return void res.writeHead(200, cors).end(JSON.stringify({ keys: Object.keys(store) }))
    }
    if (req.method === 'DELETE') {
      const store = this.readStorage(s.id)
      if (key !== null) {
        delete store[key]
        this.writeStorage(s.id, store)
      } else {
        rmSync(this.storagePath(s.id), { force: true })
      }
      return void res.writeHead(204, cors).end()
    }
    if (req.method === 'PUT') {
      const chunks: Buffer[] = []
      let total = 0
      req.on('data', (c: Buffer) => {
        total += c.length
        if (total <= SWATCH_STORAGE_LIMIT + 4096) chunks.push(c)
      })
      req.on('end', () => {
        if (total > SWATCH_STORAGE_LIMIT + 4096) return void res.writeHead(413, cors).end(JSON.stringify({ error: 'Payload too large' }))
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { key?: unknown; value?: unknown }
          if (typeof body?.key !== 'string' || !body.key) return void res.writeHead(400, cors).end(JSON.stringify({ error: 'key required' }))
          const store = this.readStorage(s.id)
          store[body.key] = body.value ?? null
          this.writeStorage(s.id, store)
          res.writeHead(200, cors).end(JSON.stringify({ ok: true }))
        } catch (err) {
          res.writeHead(400, cors).end(JSON.stringify({ error: errorMessage(err) }))
        }
      })
      return
    }
    res.writeHead(405, cors).end()
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const notFound = () => void res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end('This swatch link is not valid, or the swatch was deleted.')
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname === '/health') return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true,"name":"cloth-swatches"}')
    const m = /^\/s\/(sw[a-f0-9]{16})\/([\w-]{16,64})(\/source|\/storage|\/model\.glb|\/b\/[a-z0-9][a-z0-9-]{0,39})?$/.exec(url.pathname)
    const s = m ? this.read(m[1]) : null
    if (!m || !s || !sameKey(m[2], s.key)) return notFound()
    // Network sharing turned off since the server started: only this PC.
    if (!local(req) && !this.settings.get().swatchNetwork) return notFound()
    if (m[3] === '/storage') return this.handleStorage(req, res, s, url)
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end()
    const common = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }
    if (s.format === 'mockup') return this.serveMockup(req, res, s, m[3] ?? '', url, common, notFound)
    if (m[3]?.startsWith('/b/')) return notFound()
    const reqVersion = Number(url.searchParams.get('v')) || undefined
    let content: string
    let format: SwatchFormat
    try {
      const loaded = this.readContentVersion(s, reqVersion)
      content = loaded.content
      format = loaded.format
    } catch {
      return notFound()
    }
    if (m[3] === '/model.glb') {
      if (format !== '3d') return notFound()
      const at = reqVersion ?? s.version
      void this.compile3dGlb(s, at, content)
        .then((bytes) => {
          res
            .writeHead(200, {
              ...common,
              'access-control-allow-origin': '*',
              'content-type': 'model/gltf-binary',
              'content-length': String(bytes.byteLength)
            })
            .end(req.method === 'HEAD' ? undefined : Buffer.from(bytes))
        })
        .catch((err) => {
          res.writeHead(422, { ...common, 'content-type': 'text/plain; charset=utf-8' }).end(errorMessage(err))
        })
      return
    }
    if (m[3] === '/source') {
      const name = `${s.title.replace(/[^\w.-]+/g, '-').slice(0, 60) || 'swatch'}.${EXT[format]}`
      return void res.writeHead(200, { ...common, 'content-type': 'text/plain; charset=utf-8', 'content-disposition': `inline; filename="${name}"` }).end(req.method === 'HEAD' ? undefined : content)
    }
    const host = req.headers.host || `127.0.0.1:${this.boundPort || this.settings.get().swatchPort}`
    const storageUrl = `http://${host}/s/${s.id}/${s.key}/storage`
    if (format === '3d') {
      const at = reqVersion ?? s.version
      const modelUrl = `http://${host}/s/${s.id}/${s.key}/model.glb?v=${at}`
      // Pre-validate script so compile errors render cleanly and trigger Fix in chat.
      void this.compile3dGlb(s, at, content)
        .then(() => {
          const html = model3dPage(s.title, modelUrl, s.id, storageUrl, null)
          res.writeHead(200, { ...common, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP['3d'] }).end(req.method === 'HEAD' ? undefined : html)
        })
        .catch((err) => {
          const html = model3dPage(s.title, modelUrl, s.id, storageUrl, errorMessage(err))
          res.writeHead(200, { ...common, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP['3d'] }).end(req.method === 'HEAD' ? undefined : html)
        })
      return
    }
    const type = format === 'svg' ? 'image/svg+xml; charset=utf-8' : 'text/html; charset=utf-8'
    const body =
      format === 'markdown'
        ? markdownPage(s.title, content)
        : format === 'react'
          ? reactPage(s.title, content, s.id, storageUrl)
          : format === 'mermaid'
            ? mermaidPage(s.title, content, s.id, storageUrl)
            : format === 'html'
              ? injectHtmlBridge(content, s.id, storageUrl)
              : content
    res.writeHead(200, { ...common, 'content-type': type, 'content-security-policy': CSP[format] }).end(req.method === 'HEAD' ? undefined : body)
  }
}

const MERMAID_RE = /^(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|mindmap|timeline|gitGraph|quadrantChart|xychart-beta|journey|requirementDiagram|C4Context|C4Container|C4Component|sankey-beta|block-beta)\b/

/** The format of content given without one: svg, html, mermaid, react JSX/TSX, else markdown. */
export function guessFormat(content: string): SwatchFormat {
  const trimmed = content.trimStart()
  const head = trimmed.slice(0, 500)
  const lower = head.toLowerCase()
  if (lower.startsWith('<svg') || (lower.startsWith('<?xml') && lower.includes('<svg'))) return 'svg'
  if (lower.startsWith('<!doctype html') || lower.startsWith('<html') || /^<(head|body|div|main|section|style|script)\b/.test(lower)) return 'html'
  if (MERMAID_RE.test(trimmed)) return 'mermaid'
  if (
    /\bfrom\s+['"](react|lucide-react|recharts|framer-motion|motion\/react)['"]/.test(head) ||
    /\bexport\s+default\s+function\b/.test(head) ||
    (/\bfunction\s+[A-Z]\w*\s*\(/.test(head) && /<[A-Za-z][\w.-]*[\s/>]/.test(content))
  ) {
    return 'react'
  }
  return 'markdown'
}
