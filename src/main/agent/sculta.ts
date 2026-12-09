import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, sep } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { ScultaEngine, ScultaExportFormat, ScultaSession, ScultaUnit, ScultaView } from 'sculta-3d'
import { confine } from './workspace'

export const SCULTA_VIEWS = ['quad', 'front', 'back', 'right', 'left', 'top', 'iso'] as const
export const SCULTA_UNITS = ['m', 'cm', 'mm', 'um', 'in', 'ft'] as const
export const SCULTA_TOPICS = ['deform', 'curves', 'uv', 'normals', 'remesh', 'scene'] as const
export const SCULTA_TX_ACTIONS = ['checkpoint', 'rollback', 'undo', 'reset'] as const

const SUPPORTED_EXPORT_EXTS = new Set<ScultaExportFormat>(['glb', 'step', 'stp', '3mf', 'stl', 'obj', 'svg', 'png'])
const MAX_SESSIONS = 24
const MIN_PNG_SIZE = 128
const MAX_PNG_SIZE = 2048
const DEFAULT_PNG_SIZE = 512

export interface ScultaImage {
  data: string
  mimeType: 'image/png'
}

export interface ScultaToolOutput {
  text: string
  images: ScultaImage[]
  files: string[]
}

export interface ScultaIoOpts {
  /** Workspace root when the chat/flow has one; writes are strictly confined inside it. */
  workspace: string | null
  /** Whether writing files to the workspace is permitted in this scope. */
  writable: boolean
  /** Include base64 PNG previews in the tool result (enabled for vision-capable models). */
  includeImages: boolean
  /** Notifies Cloth when a file is written inside the workspace. */
  onFile?: (abs: string) => void
}

interface SessionEntry {
  session: ScultaSession
  lastUsed: number
}

let enginePromise: Promise<ScultaEngine> | null = null

async function getEngine(): Promise<ScultaEngine> {
  if (!enginePromise) {
    enginePromise = import('sculta-3d')
      .then((mod) => mod.loadSculta())
      .catch((err) => {
        enginePromise = null
        throw err
      })
  }
  return enginePromise
}

/**
 * Manages per-chat stateful Sculta WASM modeling sessions with bounded LRU eviction so
 * iterative 3D edits keep scalars, named parts, and copy-on-write checkpoints across turns
 * without leaking WASM memory.
 */
export class ScultaManager {
  private sessions = new Map<string, SessionEntry>()

  private async getSession(sessionKey: string): Promise<{ engine: ScultaEngine; session: ScultaSession }> {
    const engine = await getEngine()
    const existing = this.sessions.get(sessionKey)
    if (existing) {
      existing.lastUsed = Date.now()
      // Refresh insertion order for LRU eviction.
      this.sessions.delete(sessionKey)
      this.sessions.set(sessionKey, existing)
      return { engine, session: existing.session }
    }
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value
      if (oldestKey !== undefined) this.release(oldestKey)
    }
    const session = engine.createSession()
    this.sessions.set(sessionKey, { session, lastUsed: Date.now() })
    return { engine, session }
  }

  release(sessionKey: string): void {
    const entry = this.sessions.get(sessionKey)
    if (!entry) return
    this.sessions.delete(sessionKey)
    try {
      entry.session.free()
    } catch {
      // Ignore already-freed or trapped WASM session handles.
    }
  }

  releaseAll(): void {
    for (const key of [...this.sessions.keys()]) this.release(key)
  }

  private recoverIfTrapped(sessionKey: string, err: unknown): void {
    const msg = err instanceof Error ? err.message : String(err)
    if (/unreachable|memory access out of bounds|RuntimeError|wasm/i.test(msg)) {
      this.release(sessionKey)
      enginePromise = null
    }
  }

  async eval(
    sessionKey: string,
    args: {
      code: string
      strict?: boolean
      unit?: ScultaUnit
      out?: string[]
      part?: string
      scene?: boolean
      size?: number
      view?: ScultaView
    },
    io: ScultaIoOpts
  ): Promise<ScultaToolOutput> {
    try {
      const { session } = await this.getSession(sessionKey)
      const strict = args.strict ?? true
      if (io.workspace) await preloadWorkspaceAssets(session, io.workspace, args.code)
      const obs = session.eval(args.code, { strict, ...(args.unit ? { unit: args.unit } : {}) })
      const lines: string[] = [obs.text]
      const critique = session.lint().critique
      if (typeof critique === 'string' && critique.length > 0) lines.push(critique)

      const outPaths = uniquePaths(args.out ?? [])
      if (outPaths.length === 0) return { text: lines.join('\n'), images: [], files: [] }

      const part = args.part?.trim() || undefined
      const isScene = args.scene === true
      const size = clampSize(args.size)
      const view: ScultaView = args.view ?? 'quad'
      const images: ScultaImage[] = []
      const files: string[] = []

      for (const p of outPaths) {
        try {
          const res = await exportSinglePath(session, sessionKey, p, { part, isScene, size, view }, io)
          lines.push(res.message)
          if (res.image) images.push(res.image)
          if (res.absPath) files.push(res.absPath)
        } catch (exportErr) {
          const detail = exportErr instanceof Error ? exportErr.message : String(exportErr)
          const rev = session.syncStatus().rev
          throw new Error(`${lines.join('\n')}\nERR: export '${p}' failed after eval succeeded (scene at r${rev}): ${detail}`)
        }
      }

      const multiNote = multiPartSingleExportNote(session, part, isScene)
      if (multiNote) lines.push(multiNote)
      const helperNote = consumedHelperExportNote(session, isScene)
      if (helperNote) lines.push(helperNote)

      return { text: lines.join('\n'), images, files }
    } catch (err) {
      this.recoverIfTrapped(sessionKey, err)
      throw err
    }
  }

  async inspect(
    sessionKey: string,
    args: {
      topic?: (typeof SCULTA_TOPICS)[number]
      spec?: boolean
      part?: string
      lint?: boolean
    }
  ): Promise<ScultaToolOutput> {
    try {
      const { engine, session } = await this.getSession(sessionKey)
      if (args.spec) {
        return { text: engine.spec({ dialect: 'pipe', gbnf: false }), images: [], files: [] }
      }
      if (args.topic) {
        return { text: engine.specTopic(args.topic), images: [], files: [] }
      }
      if (args.lint) {
        return { text: session.lint().text, images: [], files: [] }
      }
      if (args.part?.trim()) {
        const partName = args.part.trim()
        const obsText = session.inspectPart(partName)
        const featText = session.features(partName).text
        return { text: `${obsText}\n${featText}`, images: [], files: [] }
      }
      return { text: session.inspect().text, images: [], files: [] }
    } catch (err) {
      this.recoverIfTrapped(sessionKey, err)
      throw err
    }
  }

  async tx(
    sessionKey: string,
    args: {
      action: (typeof SCULTA_TX_ACTIONS)[number]
      tag?: string
    }
  ): Promise<ScultaToolOutput> {
    try {
      const { session } = await this.getSession(sessionKey)
      const msg = session.tx(args.action, args.tag?.trim() || 'default')
      return { text: msg, images: [], files: [] }
    } catch (err) {
      this.recoverIfTrapped(sessionKey, err)
      throw err
    }
  }

  async export(
    sessionKey: string,
    args: {
      path?: string
      paths?: string[]
      part?: string
      scene?: boolean
      size?: number
      view?: ScultaView
    },
    io: ScultaIoOpts
  ): Promise<ScultaToolOutput> {
    try {
      const paths = uniquePaths([...(args.path ? [args.path] : []), ...(args.paths ?? [])])
      if (paths.length === 0) throw new Error("Provide 'path' or a non-empty 'paths' array (e.g. 'preview.png', 'model.glb', 'part.step')")

      const { session } = await this.getSession(sessionKey)
      const part = args.part?.trim() || undefined
      const isScene = args.scene === true
      const size = clampSize(args.size)
      const view: ScultaView = args.view ?? 'quad'
      const lines: string[] = []
      const images: ScultaImage[] = []
      const files: string[] = []

      for (const p of paths) {
        const res = await exportSinglePath(session, sessionKey, p, { part, isScene, size, view }, io)
        lines.push(res.message)
        if (res.image) images.push(res.image)
        if (res.absPath) files.push(res.absPath)
      }

      const multiNote = multiPartSingleExportNote(session, part, isScene)
      if (multiNote) lines.push(multiNote)
      const helperNote = consumedHelperExportNote(session, isScene)
      if (helperNote) lines.push(helperNote)

      return { text: lines.join('\n'), images, files }
    } catch (err) {
      this.recoverIfTrapped(sessionKey, err)
      throw err
    }
  }
}

export const scultaManager = new ScultaManager()

function clampSize(size: number | undefined): number {
  if (typeof size !== 'number' || !Number.isFinite(size)) return DEFAULT_PNG_SIZE
  return Math.max(MIN_PNG_SIZE, Math.min(MAX_PNG_SIZE, Math.round(size)))
}

function uniquePaths(raw: string[]): string[] {
  const out: string[] = []
  for (const item of raw) {
    const trimmed = item.trim()
    if (!trimmed) throw new Error('Export path must be non-empty')
    if (!out.includes(trimmed)) out.push(trimmed)
  }
  return out
}

function sanitizeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'default'
}

async function resolveExportTarget(sessionKey: string, rawPath: string, io: ScultaIoOpts): Promise<{ absPath: string; displayPath: string; inWorkspace: boolean }> {
  if (io.workspace) {
    if (!io.writable) {
      throw new Error(`Cannot write '${rawPath}' because this chat is read-only (Plan mode or file writes disabled).`)
    }
    const absPath = await confine(io.workspace, rawPath)
    const rel = relative(io.workspace, absPath).split(sep).join('/')
    return { absPath, displayPath: rel || rawPath, inWorkspace: true }
  }
  // No workspace attached to this chat: write into a confined per-session scratch folder so the user still gets real files.
  const scratchRoot = join(tmpdir(), 'cloth-3d', sanitizeKey(sessionKey))
  await mkdir(scratchRoot, { recursive: true })
  const absPath = await confine(scratchRoot, rawPath)
  return { absPath, displayPath: absPath, inWorkspace: false }
}

async function exportSinglePath(
  session: ScultaSession,
  sessionKey: string,
  rawPath: string,
  opts: { part?: string; isScene: boolean; size: number; view: ScultaView },
  io: ScultaIoOpts
): Promise<{ message: string; image: ScultaImage | null; absPath: string | null }> {
  const ext = extname(rawPath).replace(/^\./, '').toLowerCase() as ScultaExportFormat
  if (!SUPPORTED_EXPORT_EXTS.has(ext)) {
    throw new Error(`Unsupported export format '.${ext || '?'}'. Supported: .glb, .step, .stp, .3mf, .stl, .obj, .svg, .png`)
  }

  // Allow read-only in-memory PNG preview even when workspace writes are disabled (e.g. Plan mode).
  const canWrite = io.workspace ? io.writable : true
  const writeToDisk = canWrite || ext !== 'png'
  const target = writeToDisk ? await resolveExportTarget(sessionKey, rawPath, io) : null
  if (target) await mkdir(dirname(target.absPath), { recursive: true })

  const label = target ? target.displayPath : `${rawPath} (in-memory preview)`
  const t0 = performance.now()

  if (opts.isScene) {
    const partsCount = Object.keys(session.inspect().parts ?? {}).length
    if (ext === 'png') {
      const bytes = session.exportViewPngBytes({ size: opts.size, view: opts.view, scene: true })
      if (target) {
        await writeFile(target.absPath, bytes)
        if (target.inWorkspace) io.onFile?.(target.absPath)
      }
      const ms = performance.now() - t0
      return {
        message: `OK rendered ${opts.size}x${opts.size} scene ${opts.view} preview '${label}' (parts=${partsCount}) [${ms.toFixed(2)}ms]`,
        image: io.includeImages ? { data: Buffer.from(bytes).toString('base64'), mimeType: 'image/png' } : null,
        absPath: target?.absPath ?? null
      }
    }
    if (ext === 'svg') {
      const svg = session.exportSceneSvg()
      await writeFile(target!.absPath, svg, 'utf8')
      if (target!.inWorkspace) io.onFile?.(target!.absPath)
      const ms = performance.now() - t0
      return {
        message: `OK drew scene engineering blueprint '${label}' (parts=${partsCount}) [${ms.toFixed(2)}ms]`,
        image: null,
        absPath: target!.absPath
      }
    }
    const bytes = session.exportSceneBytes(ext)
    await writeFile(target!.absPath, bytes)
    if (target!.inWorkspace) io.onFile?.(target!.absPath)
    return {
      message: `OK exported multi-node scene '${label}' (${bytes.length} bytes, parts=${partsCount})`,
      image: null,
      absPath: target!.absPath
    }
  }

  if (ext === 'png') {
    const bytes = session.exportViewPngBytes({ part: opts.part, size: opts.size, view: opts.view, scene: false })
    if (target) {
      await writeFile(target.absPath, bytes)
      if (target.inWorkspace) io.onFile?.(target.absPath)
    }
    const ms = performance.now() - t0
    return {
      message: `OK rendered ${opts.size}x${opts.size} ${opts.view} preview '${label}' [${ms.toFixed(2)}ms]`,
      image: io.includeImages ? { data: Buffer.from(bytes).toString('base64'), mimeType: 'image/png' } : null,
      absPath: target?.absPath ?? null
    }
  }

  const bytes = session.exportBytes(ext, { part: opts.part, size: opts.size })
  await writeFile(target!.absPath, bytes)
  if (target!.inWorkspace) io.onFile?.(target!.absPath)
  const ms = performance.now() - t0

  if (ext === 'svg') {
    return {
      message: `OK drew engineering blueprint '${label}' [${ms.toFixed(2)}ms]`,
      image: null,
      absPath: target!.absPath
    }
  }

  const inv = session.invariants(opts.part)
  const vol = Number(inv.volume)
  const volText = vol > 0 && vol < 0.001 ? vol.toExponential(2) : vol.toFixed(3)
  return {
    message: `OK exported '${label}' V=${inv.verts} F=${inv.faces} WT=${inv.watertight ? 'ok' : 'BAD'} NM=${inv.non_manifold_edges} vol=${volText} [${ms.toFixed(2)}ms]`,
    image: null,
    absPath: target!.absPath
  }
}

function multiPartSingleExportNote(session: ScultaSession, part: string | undefined, isScene: boolean): string | null {
  if (isScene || part) return null
  const sync = session.syncStatus()
  const count = Number(sync.parts ?? 0)
  if (count <= 1) return null
  const last = sync.last_part || 'last'
  return `NOTE: exported last part '${last}' only (parts=${count}); pass scene=true for all parts`
}

function consumedHelperExportNote(session: ScultaSession, isScene: boolean): string | null {
  if (!isScene) return null
  const helpers = session.syncStatus().consumed_helpers
  if (!Array.isArray(helpers) || helpers.length === 0) return null
  return `note: scene includes ${helpers.length} consumed helper(s) [${helpers.join(', ')}]; prefix with '_' or del() to omit`
}

async function preloadWorkspaceAssets(session: ScultaSession, workspace: string, code: string): Promise<void> {
  const re = /\b(?:load|import)\s*\(\s*(?:(?:path|file)\s*=\s*)?["']([^"']+)["']/g
  const seen = new Set<string>()
  for (const m of code.matchAll(re)) {
    const key = m[1].trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    try {
      const abs = await confine(workspace, key)
      const bytes = await readFile(abs)
      session.insertAsset(key, new Uint8Array(bytes))
    } catch {
      // Let Sculta report missing/invalid load() files cleanly.
    }
  }
}
