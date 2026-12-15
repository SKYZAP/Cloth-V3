import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { chmod, mkdir, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type {
  LemonadeConfig,
  LemonadeEvent,
  LemonadeLoadInput,
  LemonadeLoadedModel,
  LemonadeModel,
  LemonadePullInput,
  LemonadeStatus,
  LemonadeSystemInfo,
  ModelInfo,
  Provider
} from '@shared/types'
import { buildLemonadeLlamaArgs, lemonadeListId, lemonadeRole, lemonadeUserModelName } from '@shared/lemonade'
import { diffusionKit, imageModelName } from '@shared/diffusion'
import { errorMessage, type Ctx } from '../core/context'
import { isImageModelId, isReasoningModelId, type ProviderService } from '../providers/providers'
import { findOnPath } from '../agent/lsp'
import { stopTree } from '../web/process'
import { downloadFile, USER_AGENT, type Fetch } from './download'
import { isTarGz, untarGz } from './untar'
import { unzip } from './zip'
import type { RunChild, RunSpawn } from './run'

export const LEMONADE_RELEASES_URL = 'https://api.github.com/repos/lemonade-sdk/lemonade/releases?per_page=10'
export const DEFAULT_LEMONADE_PORT = 13305
export const LEMONADE_PROVIDER_ID = 'run-lemonade'

const LOG_LINES = 2000
const HEALTH_TIMEOUT_MS = 60_000
const HEALTH_INTERVAL_MS = 400
const CONFIG_KV_KEY = 'lemonade.config'

export interface LemonadeReleaseJson {
  tag_name?: string
  html_url?: string
  draft?: boolean
  prerelease?: boolean
  assets?: { name: string; size: number; browser_download_url: string }[]
}

export interface LemonadeAsset {
  tag: string
  name: string
  size: number
  url: string
  releaseUrl: string
}

/** Pick the embeddable `lemond` archive for this OS/arch from `lemonade-sdk/lemonade` GitHub releases. */
export function pickLemonadeAsset(
  releases: LemonadeReleaseJson[],
  target: { platform: NodeJS.Platform; arch: string }
): LemonadeAsset | null {
  const patterns: RegExp[] =
    target.platform === 'darwin' && target.arch === 'arm64'
      ? [/^lemonade-embeddable-.*-macos-arm64\.(?:tar\.gz|zip)$/i, /^lemonade-.*macos.*arm64.*\.(?:tar\.gz|zip)$/i]
      : target.platform === 'win32' && target.arch === 'x64'
        ? [/^lemonade-embeddable-.*-windows-x64\.zip$/i, /^lemonade-.*win.*x64.*\.zip$/i]
        : target.platform === 'linux' && target.arch === 'arm64'
          ? [/^lemonade-embeddable-.*-(?:ubuntu|linux)-arm64\.tar\.gz$/i]
          : target.platform === 'linux' && target.arch === 'x64'
            ? [/^lemonade-embeddable-.*-(?:ubuntu|linux)-x64\.tar\.gz$/i]
            : []
  if (!patterns.length) return null
  // Prefer stable releases first, then prereleases if no stable build matches.
  const ordered = [...releases.filter((r) => !r.draft && !r.prerelease), ...releases.filter((r) => !r.draft && r.prerelease)]
  for (const r of ordered) {
    if (!r.tag_name || !r.assets?.length) continue
    for (const re of patterns) {
      const a = r.assets.find((x) => re.test(x.name))
      if (a) {
        return {
          tag: r.tag_name,
          name: a.name,
          size: a.size,
          url: a.browser_download_url,
          releaseUrl: r.html_url ?? `https://github.com/lemonade-sdk/lemonade/releases/tag/${r.tag_name}`
        }
      }
    }
  }
  return null
}

/** Build the command and arguments to spawn `lemond` or `lemonade-server`. */
export function buildLemonadeCommand(
  binary: string,
  config: LemonadeConfig
): { file: string; args: string[]; cwd: string } {
  const base = basename(binary).toLowerCase()
  const isCli = base === 'lemonade-server' || base === 'lemonade-server.exe' || base === 'lemonade' || base === 'lemonade.exe'
  const args: string[] = isCli ? ['serve'] : []
  args.push('--host', '127.0.0.1', '--port', String(config.port))
  if (config.ctxSize && config.ctxSize > 0) args.push('--ctx-size', String(config.ctxSize))
  if (config.maxLoadedModels && config.maxLoadedModels > 0) args.push('--max-loaded-models', String(config.maxLoadedModels))
  return { file: binary, args, cwd: dirname(binary) }
}

/** Convert a Lemonade `/api/v1/models` entry to Cloth's `ModelInfo`. */
export function lemonadeModelToInfo(m: LemonadeModel): ModelInfo {
  const labels = m.labels.map((l) => l.toLowerCase())
  const role = lemonadeRole(m)
  const embedding = role === 'embedding'
  const image = role === 'image' || (role === 'chat' && isImageModelId(m.id))
  const vision = labels.includes('vision') || !!m.mmproj
  const reasoning = !embedding && !image && (labels.includes('reasoning') || isReasoningModelId(m.id))
  const ctx = m.contextWindow && m.contextWindow > 0 ? m.contextWindow : 32_768
  return {
    id: m.id,
    name: m.id,
    contextWindow: ctx,
    maxTokens: image ? 0 : Math.min(8192, ctx),
    reasoning,
    vision,
    embedding,
    ...(image ? { image: true } : {}),
    contextSource: m.contextWindow ? 'server' : 'guess'
  }
}

export interface LemonadeDeps {
  spawn: RunSpawn
  kill: (child: RunChild) => Promise<void>
  fetch: Fetch
  platform: NodeJS.Platform
  arch: string
  releasesUrl: string
  healthTimeoutMs: number
  healthIntervalMs: number
  findOnPath: (name: string) => string | null
}

export function defaultLemonadeDeps(): LemonadeDeps {
  return {
    spawn: (file, args, opts) =>
      nodeSpawn(file, args, { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' }),
    // Lemonade takes seconds to shut down (longer with models loaded): wait for it, so it doesn't outlive Cloth.
    kill: async (child) => {
      if (child.pid) await stopTree(child.pid, 8000)
      else child.kill()
    },
    fetch: (...a) => fetch(...a),
    platform: process.platform,
    arch: process.arch,
    releasesUrl: LEMONADE_RELEASES_URL,
    healthTimeoutMs: HEALTH_TIMEOUT_MS,
    healthIntervalMs: HEALTH_INTERVAL_MS,
    findOnPath
  }
}

interface RawHealth {
  status?: string
  version?: string
  all_models_loaded?: LemonadeLoadedModel[]
  model_loaded?: string | null
  checkpoint_loaded?: string | null
  max_models?: Record<string, number>
}

interface RawModelEntry {
  id: string
  checkpoint?: string
  recipe?: string
  size?: number
  downloaded?: boolean
  suggested?: boolean
  labels?: string[]
  mmproj?: string
  context_length?: number
  ctx_size?: number
  max_context_window?: number
  recipe_options?: Record<string, unknown>
}

/**
 * Manages Lemonade Server (`lemonade-sdk/lemonade` / `lemond`) for Cloth's Run local models feature:
 * installs the embeddable `lemond` binary, manages its lifecycle (or connects to an already-running
 * external Lemonade Server), wraps `/api/v1/pull`, `/load`, `/unload`, `/delete`, `/models`,
 * `/health`, `/system-info`, and automatically exposes downloaded/loaded models into Cloth's
 * `ProviderService` & `ModelRuntime`.
 */
export class LemonadeService {
  private deps: LemonadeDeps
  private child: RunChild | null = null
  private stopping = false
  private state: LemonadeStatus['state'] = 'stopped'
  private version: string | null = null
  private error: string | undefined
  private loadedModels: LemonadeLoadedModel[] = []
  private maxLoadedModels: Record<string, number> | undefined
  private logs: string[] = []
  private partial = { out: '', err: '' }
  private activeDownloads = new Map<string, AbortController>()
  /** Optional hook invoked once Lemonade transitions into a healthy running/external state. */
  onReady: (() => void) | null = null

  constructor(
    private ctx: Ctx,
    private providers: ProviderService,
    deps: Partial<LemonadeDeps> = {}
  ) {
    this.deps = {
      ...defaultLemonadeDeps(),
      ...(Object.fromEntries(Object.entries(deps).filter(([, v]) => v !== undefined)) as Partial<LemonadeDeps>)
    }
  }

  config(): LemonadeConfig {
    const saved = this.ctx.kv.get<Partial<LemonadeConfig>>(CONFIG_KV_KEY, {})
    return {
      port: typeof saved.port === 'number' && saved.port >= 1 && saved.port <= 65535 ? Math.floor(saved.port) : DEFAULT_LEMONADE_PORT,
      binaryPath: typeof saved.binaryPath === 'string' && saved.binaryPath.trim() ? saved.binaryPath.trim() : null,
      autoStart: saved.autoStart === true,
      ...(typeof saved.ctxSize === 'number' && saved.ctxSize > 0 ? { ctxSize: Math.floor(saved.ctxSize) } : {}),
      ...(typeof saved.maxLoadedModels === 'number' && saved.maxLoadedModels > 0 ? { maxLoadedModels: Math.floor(saved.maxLoadedModels) } : {})
    }
  }

  configure(patch: Partial<LemonadeConfig>): LemonadeConfig {
    const next: LemonadeConfig = {
      ...this.config(),
      ...patch
    }
    if (!Number.isInteger(next.port) || next.port < 1 || next.port > 65535) throw new Error('Port must be a whole number from 1 to 65535')
    this.ctx.kv.set(CONFIG_KV_KEY, next)
    this.emitStatus()
    return this.config()
  }

  baseUrl(): string {
    return `http://127.0.0.1:${this.config().port}/api/v1`
  }

  private runtimesDir(): string {
    return join(this.ctx.dataDir, 'runtimes', 'lemonade')
  }

  /** Locate `lemond` or `lemonade-server` from config, Cloth's runtime folder, or system PATH. */
  detectBinary(): { path: string; version: string | null } | null {
    const cfg = this.config()
    const names = this.deps.platform === 'win32'
      ? ['lemond.exe', 'lemonade-server.exe', 'lemonade.exe']
      : ['lemond', 'lemonade-server', 'lemonade']

    if (cfg.binaryPath) {
      const resolved = resolveBinary(cfg.binaryPath, names)
      if (resolved) return { path: resolved, version: null }
    }

    // Cloth-installed embeddable builds (newest mtime first).
    const root = this.runtimesDir()
    const tags = safeReaddir(root)
      .filter((t) => isDir(join(root, t)))
      .sort((a, b) => statSync(join(root, b)).mtimeMs - statSync(join(root, a)).mtimeMs)
    for (const tag of tags) {
      for (const name of names) {
        const found = findFile(join(root, tag), name, 4)
        if (found) return { path: found, version: tag }
      }
    }

    // System-installed PATH binaries.
    for (const bin of ['lemond', 'lemonade-server']) {
      const found = this.deps.findOnPath(bin)
      if (found) return { path: found, version: null }
    }
    return null
  }

  status(): LemonadeStatus {
    const cfg = this.config()
    const bin = this.detectBinary()
    return {
      state: this.state,
      installed: !!bin,
      binaryPath: bin?.path ?? null,
      version: this.version ?? bin?.version ?? null,
      port: cfg.port,
      url: this.baseUrl(),
      managed: !!this.child,
      ...(this.child?.pid ? { pid: this.child.pid } : {}),
      ...(this.error ? { error: this.error } : {}),
      loadedModels: [...this.loadedModels],
      ...(this.maxLoadedModels ? { maxLoadedModels: this.maxLoadedModels } : {})
    }
  }

  logsOf(): string[] {
    return [...this.logs]
  }

  /** Probe live `/api/v1/health` to update status (including detecting external Lemonade instances) and sync exposed models. */
  async refreshStatus(): Promise<LemonadeStatus> {
    try {
      const h = await this.fetchHealth(2500)
      const wasReady = this.state === 'running' || this.state === 'external'
      this.version = h.version ?? this.version
      this.loadedModels = parseLoadedModels(h)
      this.maxLoadedModels = h.max_models
      this.error = undefined
      this.state = this.child ? 'running' : 'external'
      await this.syncProvider().catch(() => undefined)
      if (!wasReady) this.onReady?.()
    } catch {
      if (!this.child) {
        if (this.state === 'external' || this.state === 'running') {
          this.state = 'stopped'
          this.loadedModels = []
          this.providers.removeTransient(LEMONADE_PROVIDER_ID)
        }
      }
    }
    this.emitStatus()
    return this.status()
  }

  /** Download and unpack the official embeddable Lemonade Server (`lemond`) archive for this machine. */
  async install(): Promise<LemonadeStatus> {
    if (this.activeDownloads.has('install')) throw new Error('Lemonade Server download is already running')
    const ac = new AbortController()
    this.activeDownloads.set('install', ac)
    const emit = (p: Omit<Extract<LemonadeEvent, { type: 'progress' }>, 'type' | 'kind' | 'id'>) =>
      this.ctx.emit('lemonade', { type: 'progress', kind: 'install', id: 'install', ...p } satisfies LemonadeEvent)
    try {
      const res = await this.deps.fetch(this.deps.releasesUrl, {
        signal: AbortSignal.any([ac.signal, AbortSignal.timeout(20_000)]),
        headers: { accept: 'application/vnd.github+json', 'user-agent': USER_AGENT }
      })
      if (!res.ok) throw new Error(`Couldn't read Lemonade releases (HTTP ${res.status})`)
      const releases = (await res.json()) as LemonadeReleaseJson[]
      const asset = pickLemonadeAsset(releases, { platform: this.deps.platform, arch: this.deps.arch })
      if (!asset) throw new Error(`No embeddable Lemonade Server build is available for ${this.deps.platform}/${this.deps.arch}`)

      const safeTag = asset.tag.replace(/[^\w.-]+/g, '_')
      const destDir = join(this.runtimesDir(), safeTag)
      await mkdir(this.runtimesDir(), { recursive: true })
      const archive = join(this.runtimesDir(), asset.name)
      await downloadFile(asset.url, archive, {
        fetch: this.deps.fetch,
        signal: ac.signal,
        expectedSize: asset.size || undefined,
        onProgress: (received, total) => emit({ file: asset.name, received, total: total || asset.size, state: 'downloading' })
      })
      emit({ file: asset.name, received: asset.size, total: asset.size, state: 'extracting' })
      if (isTarGz(asset.name)) await untarGz(archive, destDir, { signal: ac.signal })
      else await unzip(archive, destDir, { signal: ac.signal })
      await rm(archive, { force: true })

      const names = this.deps.platform === 'win32' ? ['lemond.exe', 'lemonade-server.exe'] : ['lemond', 'lemonade-server']
      const exe = names.map((n) => findFile(destDir, n, 4)).find(Boolean)
      if (!exe) throw new Error(`The Lemonade download didn't contain ${names[0]}`)
      if (this.deps.platform !== 'win32') await chmod(exe, 0o755)
      this.version = asset.tag
      this.ctx.log('lemonade', `installed Lemonade Server ${asset.tag} at ${exe}`)
      emit({ file: asset.name, received: asset.size, total: asset.size, state: 'done' })
      this.emitStatus()
      return this.status()
    } catch (err) {
      if (ac.signal.aborted) {
        emit({ received: 0, total: 0, state: 'cancelled' })
        throw new Error('Lemonade download cancelled')
      }
      emit({ received: 0, total: 0, state: 'error', error: errorMessage(err) })
      throw err
    } finally {
      this.activeDownloads.delete('install')
    }
  }

  cancelInstall(): void {
    this.activeDownloads.get('install')?.abort()
  }

  /** Start Lemonade Server (or attach immediately if an external instance is already healthy on the port). */
  async start(): Promise<LemonadeStatus> {
    if (this.child && (this.state === 'running' || this.state === 'starting')) return this.status()

    // Reuse an already-running Lemonade Server on this port if healthy.
    try {
      const h = await this.fetchHealth(1500)
      this.version = h.version ?? this.version
      this.loadedModels = parseLoadedModels(h)
      this.maxLoadedModels = h.max_models
      this.state = 'external'
      this.error = undefined
      await this.syncProvider().catch(() => undefined)
      this.emitStatus()
      this.onReady?.()
      return this.status()
    } catch {
      /* not running yet — proceed to spawn */
    }

    const bin = this.detectBinary()
    if (!bin) {
      this.state = 'error'
      this.error = 'Lemonade Server is not installed yet. Click Install Lemonade Server or point to lemond.'
      this.emitStatus()
      return this.status()
    }

    const cfg = this.config()
    const { file, args, cwd } = buildLemonadeCommand(bin.path, cfg)
    this.logs = []
    this.partial = { out: '', err: '' }
    this.pushLines([`> ${file} ${args.join(' ')}`])

    let child: RunChild
    try {
      child = this.deps.spawn(file, args, { cwd })
    } catch (err) {
      this.state = 'error'
      this.error = `Couldn't start Lemonade Server: ${errorMessage(err)}`
      this.emitStatus()
      return this.status()
    }

    this.child = child
    this.stopping = false
    this.state = 'starting'
    this.error = undefined

    const onData = (key: 'out' | 'err') => (buf: Buffer | string) => {
      const text = this.partial[key] + buf.toString()
      const parts = text.split(/\r?\n/)
      this.partial[key] = parts.pop() ?? ''
      const clean = parts.filter((l) => l.trim())
      if (clean.length) this.pushLines(clean)
    }
    child.stdout?.on('data', onData('out'))
    child.stderr?.on('data', onData('err'))
    let spawnErr: string | null = null
    child.on('error', (err) => {
      spawnErr = `Couldn't start Lemonade Server: ${err.message}`
      if (!child.pid) this.onExit(child, null, spawnErr)
    })
    child.on('exit', (code) => this.onExit(child, code, spawnErr))

    this.ctx.log('lemonade', `starting Lemonade Server on :${cfg.port}`)
    this.emitStatus()
    await this.waitHealthy(child)
    return this.status()
  }

  async stop(): Promise<LemonadeStatus> {
    const c = this.child
    if (!c) {
      if (this.state === 'external') {
        this.state = 'stopped'
        this.loadedModels = []
        this.providers.removeTransient(LEMONADE_PROVIDER_ID)
        this.emitStatus()
      }
      return this.status()
    }
    this.stopping = true
    await this.deps.kill(c)
    if (this.child === c) this.onExit(c, null, null)
    return this.status()
  }

  async stopAll(): Promise<void> {
    for (const ac of this.activeDownloads.values()) ac.abort()
    this.activeDownloads.clear()
    await this.stop()
  }

  // ── Lemonade REST API Client ─────────────────────────────────────────────────

  private async fetchHealth(timeoutMs = 3000): Promise<RawHealth> {
    const res = await this.deps.fetch(`${this.baseUrl()}/health`, { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) throw new Error(`Lemonade health HTTP ${res.status}`)
    return (await res.json()) as RawHealth
  }

  async systemInfo(): Promise<LemonadeSystemInfo> {
    const res = await this.deps.fetch(`${this.baseUrl()}/system-info`, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new Error(`Lemonade system-info failed (HTTP ${res.status})`)
    const raw = (await res.json()) as Record<string, unknown>
    return {
      osVersion: typeof raw['OS Version'] === 'string' ? raw['OS Version'] : typeof raw.os_version === 'string' ? raw.os_version : undefined,
      processor: typeof raw['Processor'] === 'string' ? raw['Processor'] : typeof raw.processor === 'string' ? raw.processor : undefined,
      physicalMemory: typeof raw['Physical Memory'] === 'string' ? raw['Physical Memory'] : typeof raw.physical_memory === 'string' ? raw.physical_memory : undefined,
      devices: typeof raw.devices === 'object' && raw.devices ? (raw.devices as Record<string, unknown>) : undefined,
      recipes: typeof raw.recipes === 'object' && raw.recipes ? (raw.recipes as Record<string, unknown>) : undefined,
      raw
    }
  }

  async models(showAll = true): Promise<LemonadeModel[]> {
    const [modelsRes, health] = await Promise.all([
      this.deps.fetch(`${this.baseUrl()}/models${showAll ? '?show_all=true' : ''}`, { signal: AbortSignal.timeout(10_000) }),
      this.fetchHealth(3000).catch(() => null)
    ])
    if (!modelsRes.ok) throw new Error(`Lemonade models failed (HTTP ${modelsRes.status})`)
    const body = (await modelsRes.json()) as { data?: RawModelEntry[] }
    const loadedSet = new Set(parseLoadedModels(health ?? {}).map((m) => m.model_name))
    if (health) {
      this.loadedModels = parseLoadedModels(health)
      this.maxLoadedModels = health.max_models
      this.version = health.version ?? this.version
    }
    return (body.data ?? []).map((m) => ({
      id: m.id,
      checkpoint: m.checkpoint,
      recipe: m.recipe,
      sizeGB: typeof m.size === 'number' ? m.size : undefined,
      downloaded: m.downloaded === true || loadedSet.has(m.id),
      loaded: loadedSet.has(m.id),
      suggested: m.suggested === true,
      labels: Array.isArray(m.labels) ? m.labels : [],
      mmproj: m.mmproj,
      // context_length is what it runs with (its saved ctx_size), max_context_window the most it takes.
      contextWindow: m.ctx_size || m.context_length,
      maxContextWindow: m.max_context_window && m.max_context_window > 0 ? m.max_context_window : undefined,
      recipeOptions: m.recipe_options && typeof m.recipe_options === 'object' ? m.recipe_options : undefined
    }))
  }

  /** Pull/download a model via `POST /api/v1/pull` (streams SSE/JSON progress events when supported). */
  async pull(input: LemonadePullInput): Promise<void> {
    const name = input.modelName.trim()
    if (!name) throw new Error('Model name is required')
    // Progress and cancelling go by the id Lemonade lists it under, which drops a `user.` prefix.
    const id = lemonadeListId(name)
    if (this.activeDownloads.has(`pull:${id}`)) throw new Error(`${id} is already downloading`)
    const ac = new AbortController()
    this.activeDownloads.set(`pull:${id}`, ac)
    const emit = (p: Omit<Extract<LemonadeEvent, { type: 'progress' }>, 'type' | 'kind' | 'id'>) =>
      this.ctx.emit('lemonade', { type: 'progress', kind: 'pull', id, ...p } satisfies LemonadeEvent)

    const payload: Record<string, unknown> = { model_name: name, stream: true }
    if (input.checkpoint?.trim()) payload.checkpoint = input.checkpoint.trim()
    if (input.recipe?.trim()) payload.recipe = input.recipe.trim()
    if (input.mmproj?.trim()) payload.mmproj = input.mmproj.trim()
    if (input.checkpoints) payload.checkpoints = input.checkpoints
    if (input.source) payload.source = input.source
    if (input.labels?.length) payload.labels = input.labels
    if (input.recipeOptions) payload.recipe_options = input.recipeOptions
    if (input.reasoning) payload.reasoning = true
    if (input.vision) payload.vision = true
    if (input.embedding) payload.embedding = true
    if (input.reranking) payload.reranking = true

    try {
      const res = await this.deps.fetch(`${this.baseUrl()}/pull`, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload)
      })
      if (!res.ok) throw new Error(`Lemonade pull failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`)

      const ct = res.headers.get('content-type') ?? ''
      if (ct.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader()
        const dec = new TextDecoder()
        let buf = ''
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          const lines = buf.split(/\r?\n/)
          buf = lines.pop() ?? ''
          for (const line of lines) {
            if (!line.startsWith('data:')) continue
            const raw = line.slice(5).trim()
            if (!raw || raw === '[DONE]') continue
            try {
              const ev = JSON.parse(raw) as { file?: string; bytes_downloaded?: number; bytes_total?: number; percent?: number; error?: string }
              if (ev.error) throw new Error(ev.error)
              emit({
                file: ev.file ?? id,
                received: ev.bytes_downloaded ?? 0,
                total: ev.bytes_total ?? 0,
                percent: ev.percent,
                state: 'downloading'
              })
            } catch (parseErr) {
              if (parseErr instanceof Error && parseErr.message && !/JSON/i.test(parseErr.message)) throw parseErr
            }
          }
        }
      } else {
        await res.text()
      }
      emit({ file: id, received: 100, total: 100, percent: 100, state: 'done' })
      await this.syncProvider().catch(() => undefined)
      this.emitStatus()
    } catch (err) {
      if (ac.signal.aborted) {
        emit({ received: 0, total: 0, state: 'cancelled' })
        throw new Error('Download cancelled')
      }
      emit({ received: 0, total: 0, state: 'error', error: errorMessage(err) })
      throw err
    } finally {
      this.activeDownloads.delete(`pull:${id}`)
    }
  }

  /** Registers an image model whose files are already on disk (see RunService.setUpImageModel). */
  async registerImageModel(def: { name: string; main: string; textEncoder: string; vae: string; options: Record<string, string | number> }): Promise<string> {
    await this.requireUp()
    const checkpoints = { main: def.main, text_encoder: def.textEncoder, vae: def.vae }
    // Lemonade refuses a name already registered with other files, and deleting it there would delete
    // its files: reuse a registration of these same files, else take the next free name.
    const res = await this.deps.fetch(`${this.baseUrl()}/models?show_all=true`, { signal: AbortSignal.timeout(10_000) })
    const known = res.ok ? (((await res.json()) as { data?: { id: string; checkpoints?: Record<string, string> }[] }).data ?? []) : []
    const same = (c?: Record<string, string>) => !!c && Object.entries(checkpoints).every(([k, v]) => c[k] === v)
    let name = def.name
    for (let n = 2; ; n++) {
      const hit = known.find((m) => m.id === name || `user.${m.id}` === name)
      if (!hit) break
      if (same(hit.checkpoints)) {
        await this.syncProvider().catch(() => undefined)
        this.emitStatus()
        return name
      }
      name = `${def.name}-${n}`
    }
    await this.pull({
      modelName: name,
      recipe: 'sd-cpp',
      source: 'local_path',
      checkpoints,
      labels: ['image'],
      recipeOptions: def.options
    })
    return name
  }

  /**
   * Adds an image model from Hugging Face: registers its denoiser with the text encoder and VAE its family
   * needs, and Lemonade downloads all three (progress arrives as the model's pull). Resolves once the
   * download starts; returns the Lemonade name.
   */
  async addImageModel(input: { repo: string; file: string }): Promise<string> {
    const kit = diffusionKit(input.repo) ?? diffusionKit(input.file)
    if (!kit) throw new Error(`Cloth doesn’t know which text encoder and VAE ${input.repo} needs yet, so it can’t set it up.`)
    await this.requireUp()
    const name = imageModelName(input.file)
    const done = this.pull({
      modelName: name,
      recipe: 'sd-cpp',
      checkpoints: { main: `${input.repo}:${input.file}`, text_encoder: `${kit.textEncoder.repo}:${kit.textEncoder.file}`, vae: `${kit.vae.repo}:${kit.vae.file}` },
      labels: ['image'],
      recipeOptions: kit.options
    })
    done.catch((err) => this.ctx.log('lemonade', `download of ${name} failed: ${errorMessage(err)}`))
    // Lemonade registers the model before it downloads: list it so its row (and progress) shows.
    await new Promise((r) => setTimeout(r, 1500))
    this.emitStatus()
    return name
  }

  /** Ensure Lemonade Server is running (auto-starts it if installed and stopped). */
  async ensureRunning(): Promise<LemonadeStatus> {
    const st = await this.refreshStatus()
    if (st.state === 'running' || st.state === 'external') return st
    if (st.installed) {
      const started = await this.start()
      if (started.state === 'running' || started.state === 'external') return started
      throw new Error(started.error || 'Lemonade Server did not start.')
    }
    throw new Error('Install Lemonade Server first (Models › Local).')
  }

  /**
   * Pulls a Hugging Face GGUF (chat, vision, embedding, reranking, or preset) directly into Lemonade Server
   * under a `user.<name>` entry. Resolves once registered & downloading; returns the Lemonade model name.
   */
  async addHubModel(input: {
    repo: string
    quant?: string
    file?: string
    projector?: string | null
    name?: string
    reasoning?: boolean
    embedding?: boolean
    reranking?: boolean
    recipeOptions?: Record<string, string | number>
  }): Promise<string> {
    await this.ensureRunning()
    const repoName = input.repo.split('/')[1] ?? input.repo
    const rawName = input.name?.trim() || `${repoName.replace(/[-_]?GGUF$/i, '')}${input.quant ? `-${input.quant}` : ''}`
    const baseName = lemonadeUserModelName(rawName)
    const checkpoint = `${input.repo}:${(input.quant || input.file || '').trim()}`
    if (!input.quant?.trim() && !input.file?.trim()) throw new Error('Choose a GGUF file or quantization to download.')

    const res = await this.deps.fetch(`${this.baseUrl()}/models?show_all=true`, { signal: AbortSignal.timeout(10_000) }).catch(() => null)
    const known = res?.ok ? (((await res.json()) as { data?: { id: string; checkpoint?: string }[] }).data ?? []) : []
    let name = baseName
    for (let n = 2; ; n++) {
      const hit = known.find((m) => m.id === name || `user.${m.id}` === name)
      if (!hit) break
      if (hit.checkpoint === checkpoint) {
        name = hit.id.startsWith('user.') ? hit.id : `user.${hit.id}`
        break
      }
      name = `${baseName}-${n}`
    }

    const labels: string[] = []
    if (input.embedding) labels.push('embeddings')
    if (input.reranking) labels.push('reranking')
    if (input.reasoning) labels.push('reasoning')
    if (input.projector) labels.push('vision')

    const defaultArgs = buildLemonadeLlamaArgs({ flashAttention: true, kvQuant: 'q8_0', cacheReuse: 256 })
    const recipeOptions: Record<string, string | number> = {
      ctx_size: 32768,
      ...(defaultArgs ? { llamacpp_args: defaultArgs } : {}),
      ...(input.recipeOptions ?? {})
    }

    const done = this.pull({
      modelName: name,
      checkpoint,
      recipe: 'llamacpp',
      ...(input.projector ? { mmproj: basename(input.projector), vision: true } : {}),
      ...(labels.length ? { labels } : {}),
      ...(input.reasoning ? { reasoning: true } : {}),
      ...(input.embedding ? { embedding: true } : {}),
      ...(input.reranking ? { reranking: true } : {}),
      recipeOptions
    })
    done.catch((err) => this.ctx.log('lemonade', `download of ${name} failed: ${errorMessage(err)}`))
    // Give Lemonade a moment to register the `user.*` entry so it appears in the table right away.
    await new Promise((r) => setTimeout(r, 1200))
    this.emitStatus()
    return name
  }

  /**
   * Registers an existing local `.gguf` file on disk into Lemonade Server (`source: 'local_path'`, zero copy).
   * Idempotent: if the same file path is already registered, returns its existing Lemonade name.
   */
  async registerLocalGguf(input: {
    path: string
    mmprojPath?: string | null
    name?: string
    reasoning?: boolean
    embedding?: boolean
    reranking?: boolean
    recipeOptions?: Record<string, string | number>
  }): Promise<string> {
    await this.ensureRunning()
    const baseName = lemonadeUserModelName(input.name?.trim() || basename(input.path))
    const res = await this.deps.fetch(`${this.baseUrl()}/models?show_all=true`, { signal: AbortSignal.timeout(10_000) }).catch(() => null)
    const known = res?.ok ? (((await res.json()) as { data?: { id: string; checkpoint?: string; checkpoints?: Record<string, string> }[] }).data ?? []) : []
    const existing = known.find((m) => m.checkpoint === input.path || m.checkpoints?.main === input.path)
    if (existing) {
      await this.syncProvider().catch(() => undefined)
      this.emitStatus()
      return existing.id
    }
    let name = baseName
    for (let n = 2; ; n++) {
      const hit = known.find((m) => m.id === name || `user.${m.id}` === name)
      if (!hit) break
      name = `${baseName}-${n}`
    }
    const labels: string[] = []
    if (input.embedding) labels.push('embeddings')
    if (input.reranking) labels.push('reranking')
    if (input.reasoning) labels.push('reasoning')
    if (input.mmprojPath) labels.push('vision')

    await this.pull({
      modelName: name,
      recipe: 'llamacpp',
      source: 'local_path',
      checkpoint: input.path,
      ...(input.mmprojPath ? { mmproj: input.mmprojPath, vision: true } : {}),
      ...(labels.length ? { labels } : {}),
      ...(input.reasoning ? { reasoning: true } : {}),
      ...(input.embedding ? { embedding: true } : {}),
      ...(input.reranking ? { reranking: true } : {}),
      ...(input.recipeOptions ? { recipeOptions: input.recipeOptions } : {})
    })
    return name
  }

  private async requireUp(): Promise<void> {
    await this.ensureRunning()
  }

  cancelPull(modelName: string): void {
    this.activeDownloads.get(`pull:${lemonadeListId(modelName)}`)?.abort()
  }

  async load(input: LemonadeLoadInput): Promise<LemonadeStatus> {
    const payload: Record<string, unknown> = { model_name: input.modelName }
    if (input.ctxSize && input.ctxSize > 0) payload.ctx_size = input.ctxSize
    if (input.llamacppBackend) payload.llamacpp_backend = input.llamacppBackend
    if (input.llamacppArgs) payload.llamacpp_args = input.llamacppArgs
    if (input.steps !== undefined) payload.steps = input.steps
    if (input.cfgScale !== undefined) payload.cfg_scale = input.cfgScale
    if (input.samplingMethod) payload.sampling_method = input.samplingMethod
    if (input.flowShift !== undefined) payload.flow_shift = input.flowShift
    if (input.width !== undefined) payload.width = input.width
    if (input.height !== undefined) payload.height = input.height
    if (input.sdcppArgs !== undefined) payload.sdcpp_args = input.sdcppArgs
    if (input.saveOptions) payload.save_options = true

    const res = await this.deps.fetch(`${this.baseUrl()}/load`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(300_000)
    })
    if (!res.ok) throw new Error(`Lemonade load failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`)
    await res.text()
    return this.refreshStatus()
  }

  async unload(modelName?: string): Promise<LemonadeStatus> {
    const res = await this.deps.fetch(`${this.baseUrl()}/unload`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(modelName ? { model_name: modelName } : {}),
      signal: AbortSignal.timeout(30_000)
    })
    if (!res.ok) throw new Error(`Lemonade unload failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`)
    await res.text()
    return this.refreshStatus()
  }

  async deleteModel(modelName: string): Promise<void> {
    const res = await this.deps.fetch(`${this.baseUrl()}/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model_name: modelName }),
      signal: AbortSignal.timeout(30_000)
    })
    if (!res.ok) throw new Error(`Lemonade delete failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`)
    await res.text()
    await this.syncProvider().catch(() => undefined)
    this.emitStatus()
  }

  /** Expose downloaded/loaded Lemonade models as a transient Cloth provider (visible in Chat, RAG, Images & ModelRuntime). */
  async syncProvider(): Promise<void> {
    if (this.state !== 'running' && this.state !== 'external') {
      this.providers.removeTransient(LEMONADE_PROVIDER_ID)
      return
    }
    const list = await this.models(false)
    // Only models Cloth can offer as chat, embedding or image models: rerankers are used straight from
    // Lemonade (rerankEndpoint), and speech, classification and upscaling models have no use in Cloth yet.
    const available = list.filter((m) => (m.downloaded || m.loaded) && ['chat', 'embedding', 'image'].includes(lemonadeRole(m)))
    const modelInfos = available.map(lemonadeModelToInfo)
    const provider: Provider = {
      id: LEMONADE_PROVIDER_ID,
      name: 'Lemonade Server',
      kind: 'openai-compatible',
      baseUrl: this.baseUrl(),
      hasApiKey: false,
      headers: {},
      models: modelInfos,
      enabled: true,
      createdAt: Date.now(),
      local: true,
      runnerId: 'lemonade',
      authType: 'none'
    }
    this.providers.setTransient(provider)
  }

  /** Running Lemonade reranker endpoint if a reranking model is loaded. */
  rerankEndpoint(): { url: string; model: string } | null {
    if (this.state !== 'running' && this.state !== 'external') return null
    const rr = this.loadedModels.find((m) => m.type === 'reranking' || /rerank/i.test(m.model_name))
    return rr ? { url: `${this.baseUrl()}/reranking`, model: rr.model_name } : null
  }

  // ── Internal process helpers ─────────────────────────────────────────────────

  private async waitHealthy(child: RunChild): Promise<void> {
    const deadline = Date.now() + this.deps.healthTimeoutMs
    while (Date.now() < deadline) {
      if (this.child !== child) return
      try {
        const h = await this.fetchHealth(2000)
        if (this.child !== child) return
        this.version = h.version ?? this.version
        this.loadedModels = parseLoadedModels(h)
        this.maxLoadedModels = h.max_models
        this.state = 'running'
        this.error = undefined
        await this.syncProvider().catch(() => undefined)
        this.ctx.log('lemonade', `Lemonade Server ready at ${this.baseUrl()}`)
        this.emitStatus()
        this.onReady?.()
        return
      } catch {
        /* still starting */
      }
      await new Promise((r) => setTimeout(r, this.deps.healthIntervalMs))
    }
    if (this.child !== child) return
    this.pushLines(['Cloth: Lemonade Server did not report ready in time; stopping it.'])
    this.stopping = true
    await this.deps.kill(child)
    if (this.child === child) this.onExit(child, null, 'Lemonade Server did not become ready in time')
  }

  private onExit(child: RunChild, code: number | null, spawnErr: string | null): void {
    if (this.child !== child) return
    for (const key of ['out', 'err'] as const) {
      if (this.partial[key].trim()) this.pushLines([this.partial[key]])
      this.partial[key] = ''
    }
    this.child = null
    this.loadedModels = []
    this.providers.removeTransient(LEMONADE_PROVIDER_ID)
    if (this.stopping || (code === 0 && !spawnErr)) {
      this.state = 'stopped'
      this.error = undefined
    } else {
      this.state = 'error'
      this.error = spawnErr ?? `Lemonade Server stopped (exit code ${code ?? 'unknown'})`
    }
    this.emitStatus()
  }

  private pushLines(lines: string[]): void {
    this.logs.push(...lines)
    if (this.logs.length > LOG_LINES) this.logs.splice(0, this.logs.length - LOG_LINES)
    this.ctx.emit('lemonade', { type: 'log', lines } satisfies LemonadeEvent)
  }

  private emitStatus(): void {
    this.ctx.emit('lemonade', { type: 'status', status: this.status() } satisfies LemonadeEvent)
  }
}

function parseLoadedModels(h: RawHealth): LemonadeLoadedModel[] {
  if (Array.isArray(h.all_models_loaded)) return h.all_models_loaded
  if (h.model_loaded) return [{ model_name: h.model_loaded, checkpoint: h.checkpoint_loaded ?? undefined }]
  return []
}

function resolveBinary(p: string, names: string[]): string | null {
  try {
    const st = statSync(p)
    if (st.isFile()) return p
    if (st.isDirectory()) {
      for (const n of names) {
        const candidate = join(p, n)
        if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
      }
    }
  } catch {
    /* missing */
  }
  return null
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

function findFile(dir: string, name: string, depth: number): string | null {
  const direct = join(dir, name)
  if (existsSync(direct) && statSync(direct).isFile()) return direct
  if (depth <= 0) return null
  for (const sub of safeReaddir(dir)) {
    const p = join(dir, sub)
    if (isDir(p)) {
      const found = findFile(p, name, depth - 1)
      if (found) return found
    }
  }
  return null
}
