import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { cpus, freemem, homedir, totalmem } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { Readable } from 'node:stream'
import type {
  EngineBackend,
  EngineBuild,
  EngineFlavour,
  EnginesState,
  FeaturedLocalModel,
  Hardware,
  HubFiles,
  HubModel,
  LemonadeMigrationResult,
  LocalImportResult,
  ModelDownloadInfo,
  ModelInfo,
  ModelMeta,
  ReasoningKind,
  Provider,
  RunDetection,
  RunDevice,
  RunEvent,
  Runner,
  RunnerBuiltin,
  RunnerInput,
  RunnerPatch,
  RunnerReasoning,
  RunnerStatus,
  RuntimeBackend,
  RuntimeOptions,
  LocalModelFile,
  SystemUsage
} from '@shared/types'
import { REASONING_LEVELS, RUNNER_LEVELS } from '@shared/types'
import { diffusionKit, IMAGE_MODEL_HINT, imageModelName, isImageArch } from '@shared/diffusion'
import { buildLemonadeLlamaArgs } from '@shared/lemonade'
import { json } from '../core/db'
import { errorMessage, newId, type Ctx } from '../core/context'
import { isReasoningModelId, type ProviderService } from '../providers/providers'
import { killTree, run } from '../web/process'
import { downloadFile, remoteSize, USER_AGENT, type Fetch } from './download'
import { unzip } from './zip'
import { isTarGz, untarGz } from './untar'
import { isPrismTernaryGguf, modelMeta } from './gguf'
import { groupFiles, listRepoFiles, searchHub, HF_BASE } from './hub'
import { fromDevices, hardwareFrom, parseMacSysctl, parseNvidiaSmi, parseWindowsGpus, WINDOWS_GPU_SCRIPT } from './hardware'
import { assetPatterns, ENGINE_BACKENDS, ENGINE_REPOS, isNewer, newestRelease, type EngineAssets, type EngineTarget, type ReleaseJson as EngineReleaseJson } from './engines'
import { BUILTIN_SPECS, builtinRequiresPrism, featuredLocalModels, loadBuiltinPreset, PINNED_BUILTINS, stripMtpArgs, type BuiltinSpec, type RunnerConfig } from './presets'

// ─── Constants ────────────────────────────────────────────────────────────────

export const PRISM_RELEASES_LATEST = 'https://api.github.com/repos/PrismML-Eng/llama.cpp/releases/latest'
export const BONSAI_REPO = BUILTIN_SPECS['bonsai-2-27b'].repo
export const BONSAI_MODEL_FILE = BUILTIN_SPECS['bonsai-2-27b'].modelFiles[0]
export const BONSAI_MMPROJ_FILE = BUILTIN_SPECS['bonsai-2-27b'].mmprojFile!
export const RUNTIME_BACKENDS: RuntimeBackend[] = ['hip-radeon', 'vulkan', 'cuda-12.4', 'cpu']

const LOG_LINES = 2000
const HEALTH_TIMEOUT_MS = 10 * 60_000
const HEALTH_INTERVAL_MS = 500
/** Provider ids for runners exposed to chats. */
const PROVIDER_PREFIX = 'run-'

export const FORMAT_ERROR = "This llama.cpp can't read this model's format. Use the build it needs (e.g. PrismML's for Bonsai)."
export const DEVICE_ERROR = "That GPU isn't available to this llama.cpp build."

function builtinPreset(kind: RunnerBuiltin): { name: string; spec: BuiltinSpec; config: RunnerConfig } {
  return loadBuiltinPreset(kind)
}

const DEFAULTS: RunnerConfig = {
  serverPath: null,
  modelPath: null,
  mmprojPath: null,
  device: null,
  gpuLayers: 99,
  // 32K: Cloth's chat prompt (instructions and tools) alone is ~13K tokens, so 8K can't hold a single turn.
  contextSize: 32768,
  port: 8091,
  flashAttention: true,
  sampling: {},
  extraArgs: '',
  alias: 'local-model',
  useInChats: true,
  reasoning: 'default',
  source: null
}

// ─── Pure helpers (exported for tests) ───────────────────────────────────────

/** Split a command line into arguments; "double" and 'single' quotes group words. Backslashes are literal (Windows paths). */
export function splitArgs(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  let started = false
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      started = true
    } else if (/\s/.test(ch)) {
      if (started) out.push(cur)
      cur = ''
      started = false
    } else {
      cur += ch
      started = true
    }
  }
  if (started) out.push(cur)
  return out
}

const exeName = (platform: NodeJS.Platform) => (platform === 'win32' ? 'llama-server.exe' : 'llama-server')

/** The llama-server executable for a configured path (the file itself, or a folder holding it), or null. */
export function resolveServer(serverPath: string | null, platform: NodeJS.Platform = process.platform): string | null {
  if (!serverPath?.trim()) return null
  const p = serverPath.trim()
  try {
    const st = statSync(p)
    if (st.isFile()) return p
    if (st.isDirectory()) {
      for (const name of [exeName(platform), 'llama-server.exe', 'llama-server']) {
        const f = join(p, name)
        if (existsSync(f) && statSync(f).isFile()) return f
      }
    }
  } catch {
    /* missing */
  }
  return null
}

/**
 * llama-server arguments for a runner's reasoning setting, given what its chat template allows:
 * an effort level goes to the template; turning thinking off sets a zero reasoning budget.
 */
export function reasoningArgs(reasoning: RunnerReasoning | undefined, kind: ReasoningKind, model: Pick<ModelMeta, 'reasoningLevels' | 'thinkingOff'> = {}): string[] {
  if (!reasoning || reasoning === 'default' || !kind) return []
  // Thinking off: llama.cpp turns a zero budget into enable_thinking=false for the template.
  if (reasoning === 'off') return kind === 'toggle' || model.thinkingOff ? ['--reasoning-budget', '0'] : []
  if (kind === 'levels' && reasoning !== 'on') {
    // A level the template doesn't take (it would stop with an error) goes as the nearest one it does, rounding up.
    const allowed = model.reasoningLevels
    const level = allowed?.length && !allowed.includes(reasoning) ? (REASONING_LEVELS.slice(REASONING_LEVELS.indexOf(reasoning)).find((l) => allowed.includes(l)) ?? allowed[allowed.length - 1]) : reasoning
    return ['--chat-template-kwargs', JSON.stringify({ reasoning_effort: level })]
  }
  return []
}

/** What the runner knows about a model's reasoning: just its kind, or the kind with its levels and off switch. */
type ReasoningInfo = ReasoningKind | Pick<ModelMeta, 'reasoning' | 'reasoningLevels' | 'thinkingOff'>

/** The command that starts a runner: always the full path, run from its own folder. */
export function buildCommand(runner: Runner, server: string, info: ReasoningInfo = null): { file: string; args: string[]; cwd: string } {
  const meta = info && typeof info === 'object' ? info : { reasoning: info }
  const kind = meta.reasoning
  if (!runner.modelPath) throw new Error(`${runner.name} has no model file set`)
  const args = ['-m', runner.modelPath]
  if (runner.mmprojPath) args.push('--mmproj', runner.mmprojPath)
  if (runner.device) args.push('--device', runner.device)
  args.push('-ngl', String(runner.gpuLayers), '-fa', runner.flashAttention ? 'on' : 'off', '-c', String(runner.contextSize))
  args.push('--host', '127.0.0.1', '--port', String(runner.port), '--alias', runner.alias)
  if (runner.mode === 'embedding') args.push('--embedding', '--pooling', 'mean')
  else if (runner.mode === 'reranking') args.push('--reranking', '--pooling', 'rank')
  if (runner.parallel === 1) args.push('-np', '1')
  else if (runner.parallel && runner.parallel > 1) args.push('--parallel', String(runner.parallel), '--cont-batching')
  if (runner.kvQuant && runner.kvQuant !== 'f16') args.push('-ctk', runner.kvQuant, '-ctv', runner.kvQuant)
  if (runner.cacheReuse && runner.cacheReuse > 0) args.push('--cache-reuse', String(runner.cacheReuse))
  if (runner.draftModelPath?.trim()) {
    args.push('-md', runner.draftModelPath.trim())
    if (runner.draftMax && runner.draftMax > 0) args.push('--spec-draft-n-max', String(runner.draftMax))
  }
  const s = runner.sampling ?? {}
  if (s.temp !== undefined && s.temp !== null) args.push('--temp', String(s.temp))
  if (s.topP !== undefined && s.topP !== null) args.push('--top-p', String(s.topP))
  if (s.topK !== undefined && s.topK !== null) args.push('--top-k', String(s.topK))
  if (s.minP !== undefined && s.minP !== null) args.push('--min-p', String(s.minP))
  if (runner.threads && runner.threads > 0) args.push('-t', String(runner.threads))
  if (runner.batchSize && runner.batchSize > 0) args.push('-b', String(runner.batchSize))
  // Off already sends a budget of 0; a set budget only applies while thinking is on.
  if (runner.reasoning !== 'off' && runner.reasoningBudget !== undefined && runner.reasoningBudget !== null && runner.reasoningBudget >= 0) args.push('--reasoning-budget', String(runner.reasoningBudget))
  // A built-in with its own levels takes an effort level whatever its header says.
  const builtinLevels = runner.builtin ? RUNNER_LEVELS[runner.builtin] : undefined
  args.push(...reasoningArgs(runner.reasoning, builtinLevels ? 'levels' : kind, builtinLevels ? { reasoningLevels: [...builtinLevels], thinkingOff: meta.thinkingOff } : meta))
  let extra = splitArgs(runner.extraArgs ?? '')
  // If a built-in preset includes MTP drafting for `-mtp.gguf` files, omit those flags when a non-MTP file is loaded.
  const mtpPattern = runner.builtin ? BUILTIN_SPECS[runner.builtin]?.mtpFilePattern : undefined
  if (mtpPattern && !mtpPattern.test(runner.modelPath)) extra = stripMtpArgs(extra)
  args.push(...extra)
  return { file: server, args, cwd: dirname(server) }
}

/** Generation speed from a llama-server log line, or null. */
export function parseTokensPerSecond(line: string): number | null {
  const m =
    /\btg\s*=\s*([\d.]+)\s*t\/s/i.exec(line) ??
    /predicted_per_second["'\s:=]+([\d.]+)/.exec(line) ??
    /(?<!prompt )\beval time\s*=.*?([\d.]+)\s+tokens per second/i.exec(line)
  if (!m) return null
  const n = Number(m[1])
  return Number.isFinite(n) ? n : null
}

/** A plain-language reason a llama-server run failed, from its last log lines. */
export function explainFailure(lines: string[], code: number | null, port?: number): string {
  const text = lines.join('\n')
  if (/invalid ggml type|unknown ggml type|ggml type \d+ .*invalid|unsupported (?:ggml )?type/i.test(text)) return FORMAT_ERROR
  if (/invalid device|unknown device|device .*not found|no device named/i.test(text)) return DEVICE_ERROR
  if (/couldn't bind|could not bind|address already in use|bind.*(failed|error)|EADDRINUSE/i.test(text)) {
    return `${port ? `Port ${port}` : 'The port'} is already in use by another program. Pick a different port.`
  }
  const errs = lines.filter((l) => /error|failed|exception|abort|cannot|can't|unable/i.test(l))
  const tail = (errs.length ? errs : lines).slice(-3).map((l) => l.trim()).filter(Boolean)
  return `llama-server stopped${code !== null ? ` (exit code ${code})` : ''}${tail.length ? `: ${tail.join(' | ')}` : ''}`
}

/** `llama-server --list-devices` output → devices. */
export function parseDevices(text: string): RunDevice[] {
  const out: RunDevice[] = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z][\w-]*?\d+)\s*:\s*(.+?)\s*\(\s*(\d+)\s*MiB\s*,\s*(\d+)\s*MiB free\s*\)\s*$/.exec(line)
    if (m) out.push({ id: m[1], description: m[2], totalMiB: Number(m[3]), freeMiB: Number(m[4]) })
  }
  return out
}

interface ReleaseJson {
  tag_name?: string
  html_url?: string
  assets?: { name: string; size: number; browser_download_url: string }[]
}

/** The Windows build per backend in a PrismML release (`llama-prism-<tag>-bin-win-<backend>-x64.zip`). */
export function pickRuntimeAssets(release: ReleaseJson): RuntimeOptions {
  const tag = release.tag_name ?? ''
  if (!tag) throw new Error('The release has no tag')
  const assets: RuntimeOptions['assets'] = []
  for (const backend of RUNTIME_BACKENDS) {
    const exact = `llama-prism-${tag}-bin-win-${backend}-x64.zip`
    const loose = new RegExp(`^llama-prism-.+-bin-win-${backend.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-x64\\.zip$`)
    const a = release.assets?.find((x) => x.name === exact) ?? release.assets?.find((x) => loose.test(x.name))
    if (a) assets.push({ backend, name: a.name, size: a.size, url: a.browser_download_url })
  }
  return { tag, source: release.html_url ?? `https://github.com/PrismML-Eng/llama.cpp/releases/tag/${tag}`, assets }
}

/** Hugging Face hub cache folder: HF_HUB_CACHE, else HF_HOME/hub, else ~/.cache/huggingface/hub. */
export function hfHubCache(env: NodeJS.ProcessEnv, home: string): string {
  if (env.HF_HUB_CACHE?.trim()) return env.HF_HUB_CACHE.trim()
  if (env.HF_HOME?.trim()) return join(env.HF_HOME.trim(), 'hub')
  return join(home, '.cache', 'huggingface', 'hub')
}

// ─── Process plumbing ────────────────────────────────────────────────────────

/** What RunService needs from a spawned process (a ChildProcess fits). */
export interface RunChild {
  pid?: number
  stdout: Readable | null
  stderr: Readable | null
  on(event: 'exit', fn: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
  on(event: 'error', fn: (err: Error) => void): unknown
  kill(signal?: NodeJS.Signals): boolean
}

export type RunSpawn = (file: string, args: string[], opts: { cwd: string }) => RunChild

export interface RunDeps {
  spawn: RunSpawn
  /** Kill a process tree. */
  kill: (child: RunChild) => Promise<void>
  fetch: Fetch
  /** Runs `<server> --list-devices`. */
  exec: (file: string, args: string[], cwd: string) => Promise<{ stdout: string; stderr: string; code: number }>
  /** Whether nothing listens on 127.0.0.1:port. */
  portFree: (port: number) => Promise<boolean>
  platform: NodeJS.Platform
  /** CPU architecture ('arm64' on Apple silicon), to pick the right download. */
  arch: string
  home: string
  env: NodeJS.ProcessEnv
  releasesUrl: string
  /** Base for model files: `<base>/<repo>/resolve/main/<file>`. */
  hfBase: string
  healthTimeoutMs: number
  healthIntervalMs: number
}

export function defaultRunDeps(): RunDeps {
  return {
    spawn: (file, args, opts) =>
      nodeSpawn(file, args, { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' }),
    kill: async (child) => {
      if (child.pid) await killTree(child.pid)
      else child.kill()
    },
    fetch: (...a) => fetch(...a),
    exec: (file, args, cwd) => run(file, args, { timeoutMs: 60_000, cwd }),
    portFree,
    platform: process.platform,
    arch: process.arch,
    home: homedir(),
    env: process.env,
    releasesUrl: PRISM_RELEASES_LATEST,
    hfBase: 'https://huggingface.co',
    healthTimeoutMs: HEALTH_TIMEOUT_MS,
    healthIntervalMs: HEALTH_INTERVAL_MS
  }
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = createServer()
    srv.once('error', () => resolve(false))
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)))
  })
}

interface Live {
  child: RunChild
  status: RunnerStatus
  stopping: boolean
  partial: { out: string; err: string }
}

interface RunnerRow {
  id: string
  name: string
  builtin: string | null
  config: string
  created_at: number
  updated_at: number
}

// ─── Service ─────────────────────────────────────────────────────────────────

/** Runs local models with llama.cpp's llama-server ("Run" page). */
export class RunService {
  private deps: RunDeps
  private live = new Map<string, Live>()
  /** Last status of runners that aren't running (errors stay visible). */
  private last = new Map<string, RunnerStatus>()
  private logs = new Map<string, string[]>()
  private downloads = new Map<string, AbortController>()
  private lastUsed = new Map<string, number>()
  private reaper: ReturnType<typeof setInterval> | null = null
  private seeded = false

  constructor(
    private ctx: Ctx,
    private providers: ProviderService,
    deps: Partial<RunDeps> = {}
  ) {
    // Leave out undefined overrides so they fall back to the defaults.
    this.deps = { ...defaultRunDeps(), ...(Object.fromEntries(Object.entries(deps).filter(([, v]) => v !== undefined)) as Partial<RunDeps>) }
    providers.missingHint = (id) => this.missingHint(id)
  }

  // ── Runners ──

  list(): Runner[] {
    this.seed()
    this.autofill()
    return (this.ctx.db.prepare('SELECT * FROM runners ORDER BY builtin IS NULL, created_at').all() as unknown as RunnerRow[]).map(toRunner)
  }

  get(id: string): Runner {
    this.seed()
    const row = this.ctx.db.prepare('SELECT * FROM runners WHERE id = ?').get(id) as RunnerRow | undefined
    if (!row) throw new Error(`Unknown runner ${id}`)
    return toRunner(row)
  }

  create(input: RunnerInput): Runner {
    this.seed()
    const taken = new Set(this.list().map((r) => r.port))
    let port = DEFAULTS.port
    while (taken.has(port)) port++
    const name = input.name?.trim() || 'Local model'
    const config = validate({ ...DEFAULTS, port, alias: slug(name) || DEFAULTS.alias, ...pickConfig(input) })
    const id = newId('rnr_')
    const now = Date.now()
    this.ctx.db.prepare('INSERT INTO runners (id, name, builtin, config, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?)').run(id, name, JSON.stringify(config), now, now)
    this.emitStatus(id)
    return this.get(id)
  }

  update(id: string, patch: RunnerPatch): Runner {
    const cur = this.get(id)
    const { id: _i, name: _n, builtin: _b, createdAt: _c, updatedAt: _u, ...config } = cur
    const next = validate({ ...config, ...pickConfig(patch) }, cur.builtin)
    const name = patch.name?.trim() || cur.name
    this.ctx.db.prepare('UPDATE runners SET name = ?, config = ?, updated_at = ? WHERE id = ?').run(name, JSON.stringify(next), Date.now(), id)
    const runner = this.get(id)
    // Name, alias or chat use apply to the picker at once; server settings on the next start.
    if (this.live.get(id)?.status.state === 'running') this.expose(runner)
    this.emitStatus(id)
    return runner
  }

  async remove(id: string): Promise<void> {
    const cur = this.get(id)
    if (cur.builtin) throw new Error(`${cur.name} is built in; you can edit it but not delete it`)
    this.cancelDownload(id)
    await this.stop(id)
    this.ctx.db.prepare('DELETE FROM runners WHERE id = ?').run(id)
    this.last.delete(id)
    this.logs.delete(id)
  }

  // ── Status / logs ──

  status(): RunnerStatus[] {
    return this.list().map((r) => this.statusOf(r.id))
  }

  statusOf(id: string): RunnerStatus {
    return { ...(this.live.get(id)?.status ?? this.last.get(id) ?? { id, state: 'stopped' }) }
  }

  logsOf(id: string): string[] {
    return [...(this.logs.get(id) ?? [])]
  }

  // ── Process ──

  async start(id: string): Promise<RunnerStatus> {
    const runner = this.get(id)
    const cur = this.live.get(id)
    if (cur) return { ...cur.status }
    const server = resolveServer(runner.serverPath, this.deps.platform)
    if (!server) {
      return this.fail(id, runner.serverPath ? `llama-server not found at ${runner.serverPath}` : `Choose llama-server for ${runner.name} first (or download PrismML's build)`)
    }
    if (!runner.modelPath) return this.fail(id, `Choose a model file (.gguf) for ${runner.name} first`)
    if (!existsSync(runner.modelPath)) return this.fail(id, `Model file not found: ${runner.modelPath}`)
    if (runner.mmprojPath && !existsSync(runner.mmprojPath)) return this.fail(id, `Vision projector not found: ${runner.mmprojPath}`)
    for (const otherId of this.live.keys()) {
      if (otherId === id) continue
      const o = this.get(otherId)
      if (o.port === runner.port) return this.fail(id, `Port ${runner.port} is used by ${o.name}, which is running. Stop it or pick a different port.`)
    }
    if (!(await this.deps.portFree(runner.port))) return this.fail(id, `Port ${runner.port} is already in use by another program. Pick a different port.`)
    if (this.live.has(id)) return this.statusOf(id)

    let info: ReasoningInfo = null
    try {
      const meta = modelMeta(runner.modelPath)
      if (isImageArch(meta.architecture)) return this.fail(id, `${IMAGE_MODEL_HINT} Open ${runner.name} and choose Set up as an image model.`)
      info = meta
    } catch {
      /* unreadable header: no reasoning flags */
    }
    const { file, args, cwd } = buildCommand(runner, server, info)
    this.logs.set(id, [])
    this.pushLines(id, [`> ${file} ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`])
    let child: RunChild
    try {
      child = this.deps.spawn(file, args, { cwd })
    } catch (err) {
      return this.fail(id, `Couldn't start llama-server: ${errorMessage(err)}`)
    }
    const url = `http://127.0.0.1:${runner.port}`
    const live: Live = { child, stopping: false, partial: { out: '', err: '' }, status: { id, state: 'starting', pid: child.pid, url, startedAt: Date.now() } }
    this.live.set(id, live)
    this.lastUsed.set(id, Date.now())
    this.ensureReaper()
    this.last.delete(id)
    const onData = (key: 'out' | 'err') => (buf: Buffer | string) => {
      const text = live.partial[key] + buf.toString()
      const parts = text.split(/\r?\n/)
      live.partial[key] = parts.pop() ?? ''
      this.onLines(id, live, parts.filter((l) => l.trim()))
    }
    child.stdout?.on('data', onData('out'))
    child.stderr?.on('data', onData('err'))
    let spawnError: string | null = null
    child.on('error', (err) => {
      spawnError = (err as NodeJS.ErrnoException).code === 'ENOENT' ? `llama-server not found at ${file}` : `Couldn't start llama-server: ${err.message}`
      // A process that never started emits no exit.
      if (!child.pid) this.onExit(id, live, null, spawnError)
    })
    child.on('exit', (code) => this.onExit(id, live, code, spawnError))
    this.ctx.log('run', `starting ${runner.name}: ${file}`)
    this.emitStatus(id)
    void this.waitHealthy(id, live, url)
    return { ...live.status }
  }

  async stop(id: string): Promise<RunnerStatus> {
    const live = this.live.get(id)
    if (!live) return this.statusOf(id)
    live.stopping = true
    await this.deps.kill(live.child)
    // The exit handler settles the state; make sure it's settled even if no exit arrives.
    if (this.live.get(id) === live) this.onExit(id, live, null, null)
    return this.statusOf(id)
  }

  async stopAll(): Promise<void> {
    if (this.reaper) {
      clearInterval(this.reaper)
      this.reaper = null
    }
    for (const id of [...this.downloads.keys()]) this.cancelDownload(id)
    await Promise.allSettled([...this.live.keys()].map((id) => this.stop(id)))
  }

  /** Record activity on a runner so idle VRAM eviction resets its timer. */
  touch(id: string, at = Date.now()): void {
    this.lastUsed.set(id, at)
  }

  private ensureReaper(): void {
    if (this.reaper) return
    this.reaper = setInterval(() => void this.reapIdle().catch(() => undefined), 60_000)
    this.reaper.unref()
  }

  /** Stop any running runners whose `idleMinutes` threshold has elapsed, reclaiming GPU VRAM. */
  async reapIdle(now = Date.now()): Promise<string[]> {
    const evicted: string[] = []
    for (const [id, live] of [...this.live.entries()]) {
      if (live.status.state !== 'running') continue
      let runner: Runner
      try {
        runner = this.get(id)
      } catch {
        continue
      }
      const idleMin = runner.idleMinutes ?? 0
      if (idleMin <= 0) continue
      const last = this.lastUsed.get(id) ?? live.status.startedAt ?? now
      if (now - last >= idleMin * 60_000) {
        this.ctx.log('run', `evicting idle runner ${runner.name} after ${idleMin}m to reclaim VRAM`)
        await this.stop(id)
        evicted.push(id)
      }
    }
    return evicted
  }

  /**
   * Ensure a runner is started on demand. When `exclusiveVram` is true, stops any other running
   * chat runners first so the incoming model fits cleanly in GPU VRAM.
   */
  async ensureRunning(id: string, opts: { exclusiveVram?: boolean } = {}): Promise<RunnerStatus> {
    this.touch(id)
    const cur = this.live.get(id)
    if (cur && (cur.status.state === 'running' || cur.status.state === 'starting')) return { ...cur.status }
    const target = this.get(id)
    if (opts.exclusiveVram && (target.mode ?? 'chat') === 'chat') {
      for (const otherId of [...this.live.keys()]) {
        if (otherId === id) continue
        try {
          if ((this.get(otherId).mode ?? 'chat') === 'chat') await this.stop(otherId)
        } catch {
          /* ignore */
        }
      }
    }
    return this.start(id)
  }

  /** Devices this runner's llama-server can use. */
  async devices(id: string): Promise<RunDevice[]> {
    const runner = this.get(id)
    const server = resolveServer(runner.serverPath, this.deps.platform)
    if (!server) throw new Error(runner.serverPath ? `llama-server not found at ${runner.serverPath}` : `Choose llama-server for ${runner.name} first`)
    const { stdout, stderr } = await this.deps.exec(server, ['--list-devices'], dirname(server))
    return parseDevices(`${stdout}\n${stderr}`)
  }

  private onLines(id: string, live: Live, lines: string[]): void {
    if (!lines.length) return
    this.pushLines(id, lines)
    for (const l of lines) {
      const tps = parseTokensPerSecond(l)
      if (tps !== null) {
        this.touch(id)
        live.status.lastTokensPerSecond = tps
        if (this.live.get(id) === live) this.emitStatus(id)
      }
    }
  }

  private pushLines(id: string, lines: string[]): void {
    const buf = this.logs.get(id) ?? []
    buf.push(...lines)
    if (buf.length > LOG_LINES) buf.splice(0, buf.length - LOG_LINES)
    this.logs.set(id, buf)
    this.ctx.emit('runs', { type: 'log', id, lines } satisfies RunEvent)
  }

  private onExit(id: string, live: Live, code: number | null, spawnError: string | null): void {
    if (this.live.get(id) !== live) return
    for (const key of ['out', 'err'] as const) {
      if (live.partial[key].trim()) this.onLines(id, live, [live.partial[key]])
      live.partial[key] = ''
    }
    this.live.delete(id)
    this.unexpose(id)
    const base = { id, lastTokensPerSecond: live.status.lastTokensPerSecond }
    if (live.stopping || (code === 0 && !spawnError)) {
      this.last.set(id, { ...base, state: 'stopped' })
    } else {
      let port: number | undefined
      try {
        port = this.get(id).port
      } catch {
        /* removed */
      }
      this.last.set(id, { ...base, state: 'error', error: spawnError ?? explainFailure((this.logs.get(id) ?? []).slice(-40), code, port) })
    }
    this.ctx.log('run', `runner ${id} exited (${code ?? 'killed'})`)
    this.emitStatus(id)
  }

  private async waitHealthy(id: string, live: Live, url: string): Promise<void> {
    const deadline = Date.now() + this.deps.healthTimeoutMs
    while (Date.now() < deadline) {
      if (this.live.get(id) !== live) return
      try {
        const res = await this.deps.fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) })
        if (res.ok) {
          const body = (await res.json().catch(() => ({}))) as { status?: string }
          if (body.status === 'ok') {
            if (this.live.get(id) !== live) return
            live.status.state = 'running'
            this.ctx.log('run', `${id} ready on ${url}`)
            try {
              this.expose(this.get(id))
            } catch {
              /* removed meanwhile */
            }
            this.emitStatus(id)
            return
          }
        } else await res.body?.cancel()
      } catch {
        /* not listening yet */
      }
      await new Promise((r) => setTimeout(r, this.deps.healthIntervalMs))
    }
    if (this.live.get(id) !== live) return
    this.pushLines(id, [`Cloth: llama-server did not report ready within ${Math.round(this.deps.healthTimeoutMs / 1000)}s; stopping it.`])
    live.stopping = true
    await this.deps.kill(live.child)
    if (this.live.get(id) === live) this.onExit(id, live, null, null)
    this.last.set(id, { id, state: 'error', error: `llama-server did not become ready within ${Math.round(this.deps.healthTimeoutMs / 60_000) || 1} min` })
    this.emitStatus(id)
  }

  private fail(id: string, error: string): RunnerStatus {
    this.last.set(id, { id, state: 'error', error })
    this.emitStatus(id)
    return this.statusOf(id)
  }

  private emitStatus(id: string): void {
    this.ctx.emit('runs', { type: 'status', status: this.statusOf(id) } satisfies RunEvent)
  }

  // ── Chats ──

  static providerId(runnerId: string): string {
    return PROVIDER_PREFIX + runnerId
  }

  private expose(runner: Runner): void {
    const pid = RunService.providerId(runner.id)
    if (!runner.useInChats) return this.providers.removeTransient(pid)
    const model: ModelInfo = {
      id: runner.alias,
      name: runner.name,
      contextWindow: runner.contextSize,
      maxTokens: Math.min(8192, runner.contextSize),
      reasoning: runner.reasoning === 'off' ? false : this.reasoningKindOf(runner) !== null || isReasoningModelId(runner.alias),
      vision: !!runner.mmprojPath,
      embedding: runner.mode === 'embedding',
      contextSource: 'server',
      // A model that takes only some levels (Bonsai 2 and 2.5): chats offer just those.
      ...((): Pick<ModelInfo, 'efforts'> => {
        const levels = runner.builtin && RUNNER_LEVELS[runner.builtin] ? RUNNER_LEVELS[runner.builtin] : this.metaOf(runner)?.reasoningLevels
        return levels && levels.length < REASONING_LEVELS.length ? { efforts: [...levels] } : {}
      })()
    }
    const provider: Provider = {
      id: pid,
      name: runner.name,
      kind: 'openai-compatible',
      baseUrl: `http://127.0.0.1:${runner.port}/v1`,
      hasApiKey: false,
      headers: {},
      models: [model],
      enabled: true,
      createdAt: this.live.get(runner.id)?.status.startedAt ?? Date.now(),
      local: true,
      runnerId: runner.id
    }
    this.providers.setTransient(provider)
  }

  private unexpose(runnerId: string): void {
    this.providers.removeTransient(RunService.providerId(runnerId))
  }

  /** Running local cross-encoder reranker endpoint (llama-server --reranking), if one is active. */
  rerankEndpoint(): { url: string; model: string } | null {
    for (const [id, entry] of this.live) {
      if (entry.status.state !== 'running') continue
      try {
        const r = this.get(id)
        if (r.mode === 'reranking') return { url: `http://127.0.0.1:${r.port}/v1/rerank`, model: r.alias }
      } catch {
        /* removed */
      }
    }
    return null
  }

  private missingHint(providerId: string): string | null {
    if (!providerId.startsWith(PROVIDER_PREFIX)) return null
    const id = providerId.slice(PROVIDER_PREFIX.length)
    try {
      return `Start ${this.get(id).name} on the Run page first.`
    } catch {
      return 'That local model was removed from the Run page. Pick another model.'
    }
  }

  // ── Detection ──

  detect(): RunDetection {
    return { runtime: this.detectRuntime(), model: this.detectModel() }
  }

  private runtimesDir(): string {
    return join(this.ctx.dataDir, 'runtimes', 'prism-llama')
  }

  private modelsDir(): string {
    return join(this.ctx.dataDir, 'models')
  }

  private detectRuntime(): RunDetection['runtime'] {
    const exe = exeName(this.deps.platform)
    // Cloth's own downloads, newest first.
    const root = this.runtimesDir()
    const tags = safeReaddir(root)
      .filter((t) => isDir(join(root, t)))
      .sort((a, b) => statSync(join(root, b)).mtimeMs - statSync(join(root, a)).mtimeMs)
    for (const tag of tags) {
      const found = findFile(join(root, tag), exe, 2)
      if (found) return { found: true, path: found, version: tag }
    }
    const prism = join(this.deps.home, 'llama-prism', exe)
    if (existsSync(prism)) return { found: true, path: prism }
    return { found: false, path: null }
  }

  private detectModel(): RunDetection['model'] {
    return this.detectModelFor('bonsai-2-27b')
  }

  private detectModelFor(builtin: RunnerBuiltin): RunDetection['model'] {
    const spec = BUILTIN_SPECS[builtin]
    const snapshots = join(hfHubCache(this.deps.env, this.deps.home), `models--${spec.repo.replace('/', '--')}`, 'snapshots')
    const repoDir = join(this.modelsDir(), safeName(spec.repo.replace('/', '__')))
    const dirs = [repoDir, ...safeReaddir(snapshots).map((s) => join(snapshots, s)), this.modelsDir()]
    for (const candidate of spec.detectModelFiles) {
      for (const dir of dirs) {
        const model = join(dir, ...candidate.split('/'))
        if (!existsSync(model)) continue
        const mm =
          spec.detectMmprojFiles
            .flatMap((m) => [dir, ...dirs].map((d) => join(d, ...m.split('/'))))
            .find((p) => existsSync(p)) ?? null
        return { found: true, path: model, mmprojPath: mm }
      }
    }
    return { found: false, path: null, mmprojPath: null }
  }

  private bestEngineFor(builtin: RunnerBuiltin): string | null {
    const spec = BUILTIN_SPECS[builtin]
    const installed = this.installedEngines()
    const preferred = installed.filter((b) => b.flavour === spec.engine).sort((a, b) => (isNewer(a.tag, b.tag) ? -1 : isNewer(b.tag, a.tag) ? 1 : b.installedAt - a.installedAt))[0]
    if (preferred) return preferred.path
    if (spec.engine === 'prism') return this.detectRuntime().path
    return this.currentBuild()?.path ?? this.detectRuntime().path
  }

  /**
   * Fill built-in runners' empty paths from what's on disk, and self-heal stale missing
   * model/projector/server paths (e.g. when a Hugging Face cache snapshot was deleted).
   */
  private autofill(): void {
    const rows = this.ctx.db.prepare('SELECT * FROM runners WHERE builtin IS NOT NULL').all() as unknown as RunnerRow[]
    for (const row of rows) {
      const r = toRunner(row)
      if (!r.builtin || !BUILTIN_SPECS[r.builtin]) continue
      const patch: RunnerPatch = {}
      const serverMissing = !r.serverPath || !resolveServer(r.serverPath, this.deps.platform)
      if (serverMissing) {
        const eng = this.bestEngineFor(r.builtin)
        if (eng) patch.serverPath = eng
        else if (r.serverPath) patch.serverPath = null
      }
      const modelMissing = !r.modelPath || !existsSync(r.modelPath)
      const mmprojMissing = !!r.mmprojPath && !existsSync(r.mmprojPath)
      if (modelMissing || !r.mmprojPath || mmprojMissing) {
        const d = this.detectModelFor(r.builtin)
        if (modelMissing) {
          if (d.path) patch.modelPath = d.path
          else if (r.modelPath) patch.modelPath = null
        }
        const effectiveModel = patch.modelPath !== undefined ? patch.modelPath : r.modelPath
        if (!effectiveModel) {
          if (r.mmprojPath) patch.mmprojPath = null
        } else if ((!r.mmprojPath || mmprojMissing) && d.mmprojPath) {
          patch.mmprojPath = d.mmprojPath
        } else if (mmprojMissing) {
          patch.mmprojPath = null
        }
      }
      if (!Object.keys(patch).length) continue
      const { id: _i, name: _n, builtin: _b, createdAt: _c, updatedAt: _u, ...config } = r
      this.ctx.db.prepare('UPDATE runners SET config = ?, updated_at = ? WHERE id = ?').run(JSON.stringify({ ...config, ...patch }), Date.now(), r.id)
    }
  }

  private seed(): void {
    if (this.seeded) return
    this.seeded = true
    const existingRows = this.ctx.db.prepare('SELECT id, builtin, config FROM runners').all() as unknown as { id: string; builtin: string | null; config: string }[]
    // Clean up legacy un-downloaded Qwen 4 placeholder rows: Qwen 4 now lives in Add local model › Featured (via Lemonade).
    for (const row of existingRows) {
      if (row.builtin === 'qwen4-35b-a3b') {
        const cfg = json<Partial<RunnerConfig>>(row.config, {})
        if (!cfg.modelPath || !existsSync(cfg.modelPath)) {
          this.ctx.db.prepare('DELETE FROM runners WHERE id = ?').run(row.id)
        }
      }
    }
    const freshRows = this.ctx.db.prepare('SELECT builtin, config FROM runners').all() as unknown as { builtin: string | null; config: string }[]
    const haveBuiltins = new Set(freshRows.map((r) => r.builtin).filter(Boolean))
    const takenPorts = new Set(freshRows.map((r) => json<Partial<RunnerConfig>>(r.config, {}).port).filter((p): p is number => typeof p === 'number'))
    for (const kind of PINNED_BUILTINS) {
      if (haveBuiltins.has(kind)) continue
      const b = builtinPreset(kind)
      let port = b.config.port
      while (takenPorts.has(port)) port++
      takenPorts.add(port)
      const now = Date.now()
      this.ctx.db
        .prepare('INSERT INTO runners (id, name, builtin, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(newId('rnr_'), b.name, kind, JSON.stringify({ ...b.config, port }), now, now)
    }
  }

  /** Curated local models for Add local model › Featured (Bonsai 2/2.5 on PrismML, Qwen 4 on Lemonade). */
  featuredModels(): FeaturedLocalModel[] {
    return featuredLocalModels()
  }

  /** Re-apply Cloth's packaged optimized llama.cpp preset (.ini) to a built-in runner without losing paths/device/port. */
  applyPreset(id: string): Runner {
    const cur = this.get(id)
    if (!cur.builtin || !BUILTIN_SPECS[cur.builtin]) throw new Error(`${cur.name} does not have a packaged Cloth preset`)
    const preset = builtinPreset(cur.builtin).config
    return this.update(id, {
      gpuLayers: preset.gpuLayers,
      contextSize: preset.contextSize,
      flashAttention: preset.flashAttention,
      sampling: preset.sampling,
      extraArgs: preset.extraArgs,
      reasoning: preset.reasoning,
      parallel: preset.parallel,
      kvQuant: preset.kvQuant,
      cacheReuse: preset.cacheReuse,
      batchSize: preset.batchSize,
      source: preset.source
    })
  }

  // ── Downloads ──

  async runtimeOptions(): Promise<RuntimeOptions> {
    this.requireWindows()
    const res = await this.deps.fetch(this.deps.releasesUrl, { signal: AbortSignal.timeout(20_000), headers: { accept: 'application/vnd.github+json', 'user-agent': USER_AGENT } })
    if (!res.ok) throw new Error(`Couldn't read PrismML's releases (HTTP ${res.status})`)
    return pickRuntimeAssets((await res.json()) as ReleaseJson)
  }

  async downloadRuntime(id: string, backend: RuntimeBackend): Promise<Runner> {
    this.requireWindows()
    if (!RUNTIME_BACKENDS.includes(backend)) throw new Error(`Unknown build ${backend}`)
    this.get(id)
    return this.download(id, 'runtime', async (signal, progress) => {
      const opts = await this.runtimeOptions()
      const asset = opts.assets.find((a) => a.backend === backend)
      if (!asset) throw new Error(`PrismML's ${opts.tag} release has no ${backend} build for Windows`)
      const dir = join(this.runtimesDir(), safeName(opts.tag))
      const zip = join(this.runtimesDir(), `${safeName(opts.tag)}-${backend}.zip`)
      await downloadFile(asset.url, zip, { fetch: this.deps.fetch, signal, expectedSize: asset.size, onProgress: (r, t) => progress({ file: asset.name, received: r, total: t || asset.size, state: 'downloading' }) })
      progress({ file: asset.name, received: asset.size, total: asset.size, state: 'extracting' })
      await unzip(zip, dir, { signal })
      await rm(zip, { force: true })
      const exe = findFile(dir, exeName(this.deps.platform), 3)
      if (!exe) throw new Error(`The download didn't contain ${exeName(this.deps.platform)}`)
      return this.update(id, { serverPath: exe })
    })
  }

  private modelFiles(builtin: RunnerBuiltin = 'bonsai-2-27b'): { name: string; url: string; optional: boolean }[] {
    const spec = BUILTIN_SPECS[builtin]
    const base = `${this.deps.hfBase.replace(/\/+$/, '')}/${spec.repo}/resolve/main`
    const files = spec.modelFiles.map((path) => ({
      name: path,
      url: `${base}/${path.split('/').map(encodeURIComponent).join('/')}`,
      optional: false
    }))
    if (spec.mmprojFile) {
      files.push({
        name: spec.mmprojFile,
        url: `${base}/${spec.mmprojFile.split('/').map(encodeURIComponent).join('/')}`,
        optional: true
      })
    }
    return files
  }

  private builtinFor(id?: string): RunnerBuiltin {
    if (!id) return 'bonsai-2-27b'
    if (id in BUILTIN_SPECS) return id as RunnerBuiltin
    const r = this.get(id)
    if (!r.builtin || !(r.builtin in BUILTIN_SPECS)) throw new Error(`${r.name} is not a built-in downloadable preset`)
    return r.builtin
  }

  async modelDownloadInfo(id?: string): Promise<ModelDownloadInfo> {
    const builtin = this.builtinFor(id)
    const spec = BUILTIN_SPECS[builtin]
    const dir = join(this.modelsDir(), safeName(spec.repo.replace('/', '__')))
    const files: ModelDownloadInfo['files'] = []
    for (const f of this.modelFiles(builtin)) {
      const size = await remoteSize(f.url, this.deps.fetch)
      if (size === null) {
        if (f.optional) continue
        throw new Error(`${f.name} isn't available on Hugging Face`)
      }
      const done = join(dir, ...f.name.split('/'))
      const present = existsSync(done) ? statSync(done).size : existsSync(`${done}.part`) ? statSync(`${done}.part`).size : 0
      files.push({ ...f, size, present })
    }
    return { dir, source: `https://huggingface.co/${spec.repo}`, files }
  }

  async downloadModel(id: string): Promise<Runner> {
    const r = this.get(id)
    const builtin = this.builtinFor(id)
    const spec = BUILTIN_SPECS[builtin]
    // Best-effort: if this is a PrismML ternary preset and no PrismML runtime is installed yet, fetch it automatically.
    if (builtinRequiresPrism(builtin) && !resolveServer(r.serverPath, this.deps.platform)) {
      const existing = this.bestEngineFor(builtin)
      if (existing) {
        this.update(r.id, { serverPath: existing })
      } else if (Object.keys(assetPatterns(this.target())).length > 0) {
        const hw = await this.hardware().catch(() => null)
        const backend = hw?.recommendedBackend ?? (this.deps.platform === 'darwin' ? 'metal' : 'vulkan')
        await this.installEngine('prism', backend).catch((err) => this.ctx.log('run', `auto-install PrismML runtime skipped: ${errorMessage(err)}`))
      }
    }
    return this.download(id, 'model', async (signal, progress) => {
      const info = await this.modelDownloadInfo(id)
      const total = info.files.reduce((n, f) => n + f.size, 0)
      let before = 0
      const paths: Record<string, string> = {}
      for (const f of info.files) {
        const dest = join(info.dir, ...f.name.split('/'))
        if (!(existsSync(dest) && (!f.size || statSync(dest).size === f.size))) {
          await downloadFile(f.url, dest, {
            fetch: this.deps.fetch,
            signal,
            expectedSize: f.size || undefined,
            onProgress: (rec) => progress({ file: f.name, received: before + rec, total, state: 'downloading' })
          })
        }
        before += f.size || statSync(dest).size
        paths[f.name] = dest
      }
      const firstModel = paths[spec.modelFiles[0]]
      const mmproj = spec.mmprojFile ? paths[spec.mmprojFile] : undefined
      return this.update(r.id, {
        modelPath: firstModel,
        ...(mmproj ? { mmprojPath: mmproj } : {}),
        source: { repo: spec.repo, quant: spec.quant }
      })
    })
  }

  cancelDownload(id: string): void {
    this.downloads.get(id)?.abort()
  }

  // ── Model file details ──

  private metaCache = new Map<string, { key: string; meta: ModelMeta }>()

  /** What a runner's model file says about itself (cached until the file changes). */
  modelMeta(id: string): ModelMeta | null {
    const r = this.get(id)
    if (!r.modelPath || !existsSync(r.modelPath)) return null
    const key = `${r.modelPath}|${statSync(r.modelPath).mtimeMs}|${r.mmprojPath ?? ''}`
    const hit = this.metaCache.get(id)
    if (hit?.key === key) return hit.meta
    const meta = modelMeta(r.modelPath, r.mmprojPath)
    this.metaCache.set(id, { key, meta })
    return meta
  }

  private metaOf(r: Runner): ModelMeta | null {
    try {
      return this.modelMeta(r.id)
    } catch {
      return null
    }
  }

  private reasoningKindOf(r: Runner): ReasoningKind {
    return this.metaOf(r)?.reasoning ?? null
  }

  // ── Hardware ──

  private hw: Hardware | null = null

  /** This PC's GPUs and memory: from the current llama.cpp's device list, else from Windows. */
  async hardware(refresh = false): Promise<Hardware> {
    if (this.hw && !refresh) return this.hw
    const build = this.currentBuild()
    if (build) {
      try {
        const { stdout, stderr } = await this.deps.exec(build.path, ['--list-devices'], dirname(build.path))
        const gpus = fromDevices(parseDevices(`${stdout}\n${stderr}`))
        if (gpus.length) return (this.hw = hardwareFrom(gpus, 'llama', undefined, this.deps.platform))
      } catch {
        /* fall back to the system's view */
      }
    }
    if (this.deps.platform === 'win32') {
      try {
        const { stdout } = await this.deps.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_GPU_SCRIPT], this.deps.home)
        return (this.hw = hardwareFrom(parseWindowsGpus(stdout), 'system'))
      } catch {
        /* none found */
      }
    }
    if (this.deps.platform === 'darwin') {
      try {
        const { stdout } = await this.deps.exec('sysctl', ['-n', 'hw.memsize', 'machdep.cpu.brand_string'], this.deps.home)
        return (this.hw = hardwareFrom(parseMacSysctl(stdout), 'system', undefined, 'darwin'))
      } catch {
        /* none found */
      }
    }
    if (this.deps.platform === 'linux') {
      try {
        const { stdout } = await this.deps.exec('nvidia-smi', ['--query-gpu=name,memory.total,memory.free', '--format=csv,noheader,nounits'], this.deps.home)
        const gpus = parseNvidiaSmi(stdout)
        if (gpus.length) return (this.hw = hardwareFrom(gpus, 'system', undefined, 'linux'))
      } catch {
        /* no NVIDIA GPU or nvidia-smi */
      }
    }
    return (this.hw = hardwareFrom([], 'none', undefined, this.deps.platform))
  }

  // ── Engines (llama.cpp builds) ──

  private enginesDir(flavour: EngineFlavour): string {
    return join(this.ctx.dataDir, 'runtimes', flavour)
  }

  /** Every llama.cpp build Cloth installed, plus older PrismML downloads and ~/llama-prism. */
  installedEngines(): EngineBuild[] {
    const exe = exeName(this.deps.platform)
    const out: EngineBuild[] = []
    for (const flavour of Object.keys(ENGINE_REPOS) as EngineFlavour[]) {
      const root = this.enginesDir(flavour)
      for (const dir of safeReaddir(root)) {
        const m = /^(.+)-(vulkan|rocm|cuda|cpu|metal)$/.exec(dir)
        const path = m && findFile(join(root, dir), exe, 2)
        if (m && path) out.push({ flavour, tag: m[1], backend: m[2] as EngineBackend, path, installedAt: statSync(path).mtimeMs })
      }
    }
    // Builds from before engines were tracked: PrismML's, backend unknown (assume Vulkan).
    const legacy = join(this.ctx.dataDir, 'runtimes', 'prism-llama')
    for (const tag of safeReaddir(legacy)) {
      const path = findFile(join(legacy, tag), exe, 2)
      if (path) out.push({ flavour: 'prism', tag, backend: /hip|rocm/i.test(path) ? 'rocm' : /cuda/i.test(path) ? 'cuda' : 'vulkan', path, installedAt: statSync(path).mtimeMs })
    }
    const home = join(this.deps.home, 'llama-prism', exe)
    if (existsSync(home)) out.push({ flavour: 'prism', tag: 'local', backend: 'rocm', path: home, installedAt: statSync(home).mtimeMs })
    return out.sort((a, b) => b.installedAt - a.installedAt)
  }

  /** The build new models use: the one last installed or chosen. */
  currentBuild(): EngineBuild | null {
    const all = this.installedEngines()
    const cur = this.ctx.kv.get<{ flavour: EngineFlavour; backend: EngineBackend } | null>('run.engine', null)
    const same = cur ? all.filter((b) => b.flavour === cur.flavour && b.backend === cur.backend) : []
    return (same.length ? same : all).sort((a, b) => (isNewer(a.tag, b.tag) ? -1 : isNewer(b.tag, a.tag) ? 1 : b.installedAt - a.installedAt))[0] ?? null
  }

  engines(): EnginesState {
    const cached = this.ctx.kv.get<{ latest: EnginesState['latest']; checkedAt: number; error?: string | null } | null>('run.engineLatest', null)
    const cur = this.currentBuild()
    return {
      installed: this.installedEngines(),
      current: cur ? { flavour: cur.flavour, backend: cur.backend } : null,
      latest: cached?.latest ?? null,
      checkedAt: cached?.checkedAt ?? null,
      checkError: cached?.error ?? null,
      autoCheck: this.ctx.kv.get<boolean>('run.engineAutoCheck', true)
    }
  }

  setEngineAutoCheck(on: boolean): EnginesState {
    this.ctx.kv.set('run.engineAutoCheck', on)
    return this.engines()
  }

  private async engineAssets(flavour: EngineFlavour): Promise<EngineAssets | null> {
    const res = await this.deps.fetch(`https://api.github.com/repos/${ENGINE_REPOS[flavour]}/releases?per_page=15`, {
      signal: AbortSignal.timeout(20_000),
      headers: { accept: 'application/vnd.github+json', 'user-agent': USER_AGENT }
    })
    if (!res.ok) throw new Error(`Couldn't read ${flavour === 'prism' ? "PrismML's" : 'llama.cpp'} releases (HTTP ${res.status})`)
    return newestRelease(flavour, (await res.json()) as EngineReleaseJson[], this.target())
  }

  /** Look up the newest build of each llama.cpp (GitHub). */
  async checkEngines(): Promise<EnginesState> {
    const latest: NonNullable<EnginesState['latest']> = {}
    let error: string | null = null
    for (const flavour of Object.keys(ENGINE_REPOS) as EngineFlavour[]) {
      const a = await this.engineAssets(flavour).catch((err: unknown) => {
        error ??= errorMessage(err)
        return null
      })
      if (a) latest[flavour] = a.release
    }
    // Keep the reason when a check finds nothing (GitHub's hourly limit, offline), so the dialog can say so.
    this.ctx.kv.set('run.engineLatest', { latest, checkedAt: Date.now(), error: Object.keys(latest).length ? null : error })
    return this.engines()
  }

  /**
   * Download and unpack the newest build of a llama.cpp for a backend, make it the one new models use,
   * and move runners on an older build of the same kind to it (they pick it up on their next start).
   */
  async installEngine(flavour: EngineFlavour, backend: EngineBackend): Promise<EnginesState> {
    if (!Object.keys(assetPatterns(this.target())).length) throw new Error('Installing llama.cpp is supported on Windows and macOS. Build it yourself and choose llama-server under Advanced.')
    if (!ENGINE_BACKENDS.includes(backend) || !assetPatterns(this.target())[backend]) throw new Error(`There's no ${backend} build of llama.cpp for this computer`)
    await this.download(`engine-${flavour}`, 'engine', async (signal, progress) => {
      const assets = await this.engineAssets(flavour)
      const file = assets?.files[backend]
      if (!assets || !file) throw new Error(`${flavour === 'prism' ? "PrismML's" : 'The official'} latest build has no ${backend} version for this computer`)
      const dir = join(this.enginesDir(flavour), `${safeName(assets.release.tag)}-${backend}`)
      const parts = [file, ...(file.extra ? [file.extra] : [])]
      const total = parts.reduce((n, f) => n + f.size, 0)
      let before = 0
      for (const part of parts) {
        const zip = join(this.enginesDir(flavour), part.name)
        await downloadFile(part.url, zip, { fetch: this.deps.fetch, signal, expectedSize: part.size, onProgress: (r) => progress({ file: part.name, received: before + r, total, state: 'downloading' }) })
        progress({ file: part.name, received: before + part.size, total, state: 'extracting' })
        // macOS builds come as .tar.gz (keeping the executable bit and library links), Windows ones as .zip.
        if (isTarGz(part.name)) await untarGz(zip, dir, { signal })
        else await unzip(zip, dir, { signal })
        await rm(zip, { force: true })
        before += part.size
      }
      const exe = findFile(dir, exeName(this.deps.platform), 4)
      if (!exe) throw new Error(`The download didn't contain ${exeName(this.deps.platform)}`)
      this.ctx.kv.set('run.engine', { flavour, backend })
      const root = this.enginesDir(flavour)
      for (const r of this.list()) {
        const onOlder = r.serverPath && r.serverPath.startsWith(root) && r.serverPath.includes(`-${backend}`) && r.serverPath !== exe
        const wantsThis = !r.serverPath && (!r.builtin || BUILTIN_SPECS[r.builtin]?.engine === flavour)
        if (onOlder || wantsThis) this.update(r.id, { serverPath: exe })
      }
      this.hw = null
      return this.list()[0]
    })
    return this.engines()
  }

  /** This computer, for picking downloads. */
  private target(): EngineTarget {
    return { platform: this.deps.platform, arch: this.deps.arch }
  }

  /**
   * Delete a build Cloth downloaded: its whole `<tag>-<backend>` folder. Refused for the build in use, for one a
   * running model uses, and for anything outside Cloth's runtimes folder (your own builds stay yours).
   */
  async removeEngine(path: string): Promise<EnginesState> {
    const build = this.installedEngines().find((b) => b.path === path)
    if (!build) throw new Error('That llama.cpp build is not installed')
    const root = this.enginesDir(build.flavour)
    if (!path.startsWith(root)) throw new Error('Only builds Cloth downloaded can be removed here')
    if (this.currentBuild()?.path === path) throw new Error('This build is in use. Use another one first.')
    const busy = this.list().filter((r) => r.serverPath === path && this.live.has(r.id))
    if (busy.length) throw new Error(`${busy.map((r) => r.name).join(', ')} ${busy.length === 1 ? 'runs' : 'run'} on this build. Stop ${busy.length === 1 ? 'it' : 'them'} first.`)
    const top = path.slice(root.length).split(/[\\/]/).filter(Boolean)[0]
    if (!top) throw new Error('Could not find the build folder')
    await rm(join(root, top), { recursive: true, force: true })
    // Models that pointed at it move to the build in use.
    const next = this.currentBuild()?.path ?? null
    for (const r of this.list()) if (r.serverPath === path) this.update(r.id, { serverPath: next })
    return this.engines()
  }

  private cpuSample: { idle: number; total: number } | null = null

  /** CPU load since the last call, memory in use, and about how much GPU memory the running models take. */
  async usage(): Promise<SystemUsage> {
    const all = cpus()
    const idle = all.reduce((n, c) => n + c.times.idle, 0)
    const total = all.reduce((n, c) => n + c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq, 0)
    const prev = this.cpuSample
    this.cpuSample = { idle, total }
    const cpuPct = prev && total > prev.total ? Math.round((1 - (idle - prev.idle) / (total - prev.total)) * 100) : 0
    const hw = await this.hardware()
    const loaded = this.list()
      .filter((r) => this.live.has(r.id))
      .map((r) => {
        const meta = this.metaOf(r)
        const bytes = meta ? meta.fileBytes + meta.projectorBytes + (meta.kvBytesPerToken ?? 0) * r.contextSize + 0.45 * 1024 ** 3 : 0
        return { id: r.id, name: r.name, aboutMiB: Math.round(bytes / 1024 / 1024), onGpu: r.gpuLayers > 0 }
      })
    const gpu = hw.gpus[0]
    return {
      cpuPct: Math.max(0, Math.min(100, cpuPct)),
      cores: all.length,
      ramUsedMiB: Math.round((totalmem() - freemem()) / 1024 / 1024),
      ramTotalMiB: Math.round(totalmem() / 1024 / 1024),
      gpu: gpu ? { name: gpu.name, totalMiB: gpu.totalMiB, usedMiB: Math.min(gpu.totalMiB, loaded.filter((l) => l.onGpu).reduce((n, l) => n + l.aboutMiB, 0)) } : null,
      loaded: loaded.map(({ id, name, aboutMiB }) => ({ id, name, aboutMiB }))
    }
  }

  /** A runner's output so far, written to `<data>/logs/llama-<name>.log`. */
  async saveLog(id: string): Promise<string> {
    const r = this.get(id)
    const dir = join(this.ctx.dataDir, 'logs')
    await mkdir(dir, { recursive: true })
    const file = join(dir, `llama-${safeName(r.name)}.log`)
    await writeFile(file, this.logsOf(id).join('\n') + '\n', 'utf8')
    return file
  }

  /** .gguf files under Cloth's models folder, by name, a few folders deep. */
  localModelFiles(): LocalModelFile[] {
    const out: LocalModelFile[] = []
    const walk = (dir: string, depth: number) => {
      for (const name of safeReaddir(dir)) {
        const path = join(dir, name)
        let st
        try {
          st = statSync(path)
        } catch {
          continue
        }
        if (st.isDirectory()) {
          if (depth > 0) walk(path, depth - 1)
        } else if (/\.gguf$/i.test(name) && !/\.part$/i.test(name)) {
          // Only the first shard of a split model is opened.
          if (/-0*(?:[2-9]|\d{2,})-of-\d+\.gguf$/i.test(name)) continue
          out.push({ path, name, size: st.size, projector: /mmproj/i.test(name) })
        }
      }
    }
    walk(this.modelsDir(), 3)
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }

  /** Make an installed build the one new models use. */
  useEngine(flavour: EngineFlavour, backend: EngineBackend): EnginesState {
    this.ctx.kv.set('run.engine', { flavour, backend })
    this.hw = null
    return this.engines()
  }

  // ── Hugging Face ──

  private hfToken(): string | undefined {
    return this.deps.env.HF_TOKEN?.trim() || this.deps.env.HUGGING_FACE_HUB_TOKEN?.trim() || undefined
  }

  async searchModels(query: string): Promise<HubModel[]> {
    return searchHub(query, this.deps.fetch, this.deps.hfBase || HF_BASE, this.hfToken())
  }

  async hubFiles(repo: string, params: number | null): Promise<HubFiles> {
    const [entries, hw] = await Promise.all([listRepoFiles(repo, this.deps.fetch, this.deps.hfBase || HF_BASE, this.hfToken()), this.hardware()])
    return groupFiles(repo, entries, hw, params)
  }

  /**
   * Add a model from Hugging Face: a runner appears at once (on the current llama.cpp build) and its
   * files download in the background; progress arrives as 'model' events for the runner.
   */
  async addHubModel(input: { repo: string; quant: string; projector?: string | null; name?: string; params?: number | null }): Promise<Runner> {
    if (diffusionKit(input.repo)) throw new Error(`${IMAGE_MODEL_HINT} Add it from Models › Local with Lemonade running.`)
    const files = await this.hubFiles(input.repo, input.params ?? null)
    const group = files.groups.find((g) => g.quant === input.quant)
    if (!group) throw new Error(`${input.repo} has no ${input.quant} files`)
    const projector = input.projector ? files.projectors.find((p) => p.path === input.projector) ?? null : null
    const repoName = input.repo.split('/')[1] ?? input.repo
    const name = input.name?.trim() || repoName.replace(/[-_]?GGUF$/i, '').replace(/[-_]+/g, ' ').trim()
    const dir = join(this.modelsDir(), safeName(input.repo.replace('/', '__')))
    const runner = this.create({ name, serverPath: this.currentBuild()?.path ?? null, source: { repo: input.repo, quant: group.quant }, contextSize: 32768 })
    const parts = [...group.files, ...(projector ? [projector] : [])]
    const total = parts.reduce((n, f) => n + f.size, 0)
    const base = `${(this.deps.hfBase || HF_BASE).replace(/\/+$/, '')}/${input.repo}/resolve/main`
    void this.download(runner.id, 'model', async (signal, progress) => {
      let before = 0
      for (const f of parts) {
        const dest = join(dir, ...f.path.split('/'))
        if (!(existsSync(dest) && statSync(dest).size === f.size)) {
          await downloadFile(`${base}/${f.path.split('/').map(encodeURIComponent).join('/')}`, dest, {
            fetch: this.deps.fetch,
            signal,
            expectedSize: f.size || undefined,
            onProgress: (r) => progress({ file: f.path, received: before + r, total, state: 'downloading' })
          })
        }
        before += f.size
      }
      return this.update(runner.id, {
        modelPath: join(dir, ...group.files[0].path.split('/')),
        ...(projector ? { mmprojPath: join(dir, ...projector.path.split('/')) } : {})
      })
    }).catch((err) => this.ctx.log('run', `download for ${runner.name} failed: ${errorMessage(err)}`))
    return runner
  }

  /** Registers an image model's files in Lemonade (set by the services wiring; absent without Lemonade). */
  imageRegistrar: ((def: { name: string; main: string; textEncoder: string; vae: string; options: Record<string, string | number> }) => Promise<string>) | null = null

  /** Registers a standard local GGUF file in Lemonade via `source: 'local_path'` (set by services wiring). */
  localGgufRegistrar:
    | ((def: {
        path: string
        mmprojPath?: string | null
        name?: string
        reasoning?: boolean
        embedding?: boolean
        reranking?: boolean
        recipeOptions?: Record<string, string | number>
      }) => Promise<string>)
    | null = null

  private migrating = false

  /**
   * Automatically registers existing downloaded non-PrismML `llama.cpp` runners into Lemonade Server
   * (`source: 'local_path'`, keeping model files in place) and cleans up their legacy runner rows.
   */
  async migrateStandardRunnersToLemonade(): Promise<LemonadeMigrationResult> {
    if (!this.localGgufRegistrar || this.migrating) return { migrated: [], skipped: 0 }
    this.migrating = true
    const migrated: { runnerName: string; lemonadeName: string }[] = []
    let skipped = 0
    try {
      const all = this.list()
      for (const r of all) {
        if (builtinRequiresPrism(r.builtin)) continue
        if (!r.modelPath || !existsSync(r.modelPath)) continue
        if (this.downloads.has(r.id)) {
          skipped++
          continue
        }
        if (isPrismTernaryGguf(r.modelPath)) {
          skipped++
          continue
        }
        const meta = this.metaOf(r)
        if (isImageArch(meta?.architecture) || diffusionKit(r.source?.repo) || diffusionKit(basename(r.modelPath))) {
          skipped++
          continue
        }
        try {
          if (this.live.has(r.id)) await this.stop(r.id)
          const args = buildLemonadeLlamaArgs({
            flashAttention: r.flashAttention,
            kvQuant: r.kvQuant ?? 'q8_0',
            cacheReuse: r.cacheReuse,
            temp: r.sampling?.temp,
            topP: r.sampling?.topP,
            topK: r.sampling?.topK,
            minP: r.sampling?.minP,
            reasoningPreserve: /--reasoning-preserve\b/i.test(r.extraArgs ?? ''),
            extra: r.extraArgs
          })
          const recipeOptions: Record<string, string | number> = {
            ctx_size: r.contextSize > 0 ? r.contextSize : 32768,
            ...(args ? { llamacpp_args: args } : {})
          }
          const lemonadeName = await this.localGgufRegistrar({
            path: r.modelPath,
            mmprojPath: r.mmprojPath && existsSync(r.mmprojPath) ? r.mmprojPath : null,
            name: r.name,
            reasoning: !!meta?.reasoning || (r.reasoning !== 'off' && r.reasoning !== 'default'),
            embedding: r.mode === 'embedding',
            reranking: r.mode === 'reranking',
            recipeOptions
          })
          this.ctx.db.prepare('DELETE FROM runners WHERE id = ?').run(r.id)
          this.last.delete(r.id)
          this.logs.delete(r.id)
          migrated.push({ runnerName: r.name, lemonadeName })
          this.ctx.log('run', `auto-migrated ${r.name} to Lemonade as ${lemonadeName}`)
        } catch (err) {
          skipped++
          this.ctx.log('run', `couldn't migrate ${r.name} to Lemonade: ${errorMessage(err)}`)
        }
      }
      if (migrated.length) {
        const prev = this.ctx.kv.get<{ runnerName: string; lemonadeName: string }[]>('run.lemonadeMigrated', [])
        const merged = [...prev, ...migrated].filter((x, i, arr) => arr.findIndex((y) => y.lemonadeName === x.lemonadeName) === i)
        this.ctx.kv.set('run.lemonadeMigrated', merged)
      }
      return { migrated, skipped }
    } finally {
      this.migrating = false
    }
  }

  /** Models recently auto-migrated from legacy llama.cpp runners to Lemonade (for the dismissible notice). */
  migratedNotice(): { runnerName: string; lemonadeName: string }[] {
    return this.ctx.kv.get<{ runnerName: string; lemonadeName: string }[]>('run.lemonadeMigrated', [])
  }

  dismissMigratedNotice(): void {
    this.ctx.kv.set('run.lemonadeMigrated', [])
  }

  /**
   * Smart disk import: inspects the `.gguf` header and routes it automatically:
   * - PrismML ternary (`PTQ1_0` / `PQ2_0`) → managed PrismML runner
   * - Diffusion / image GGUF → Lemonade `sd-cpp` (downloads text encoder & VAE if kit is known)
   * - Standard LLM / embedding / reranker GGUF → Lemonade `llamacpp` (`source: 'local_path'`, zero copy)
   */
  async addLocalFile(input: { path: string; mmprojPath?: string | null; name?: string }): Promise<LocalImportResult> {
    const filePath = input.path.trim()
    if (!filePath || !existsSync(filePath)) throw new Error(`Model file not found: ${filePath || '(none chosen)'}`)
    const mmprojPath = input.mmprojPath?.trim() || null
    if (mmprojPath && !existsSync(mmprojPath)) throw new Error(`Vision projector not found: ${mmprojPath}`)
    const cleanName = input.name?.trim() || basename(filePath).replace(/\.gguf$/i, '').replace(/[-_]+/g, ' ').trim()

    if (isPrismTernaryGguf(filePath)) {
      const serverPath = this.bestEngineFor('bonsai-2-27b') ?? this.currentBuild()?.path ?? null
      const runner = this.create({
        name: cleanName,
        modelPath: filePath,
        mmprojPath,
        serverPath,
        gpuLayers: 99,
        contextSize: 32768,
        flashAttention: true,
        kvQuant: 'q8_0',
        useInChats: true
      })
      return { backend: 'prism', runner }
    }

    const meta = modelMeta(filePath, mmprojPath)
    const isImage = isImageArch(meta.architecture) || !!diffusionKit(basename(filePath))
    if (isImage) {
      const runner = this.create({ name: cleanName, modelPath: filePath, mmprojPath: null, serverPath: null, useInChats: false })
      try {
        const name = await this.setUpImageModel(runner.id)
        return { backend: 'lemonade', name }
      } catch (err) {
        await this.remove(runner.id).catch(() => undefined)
        throw err
      }
    }

    if (!this.localGgufRegistrar) throw new Error('Lemonade Server isn’t available here.')
    const defaultArgs = buildLemonadeLlamaArgs({ flashAttention: true, kvQuant: 'q8_0', cacheReuse: 256 })
    const lower = basename(filePath).toLowerCase()
    const name = await this.localGgufRegistrar({
      path: filePath,
      mmprojPath,
      name: cleanName,
      reasoning: !!meta.reasoning,
      embedding: /embed|bge-|e5-|nomic-embed/i.test(lower),
      reranking: /rerank/i.test(lower),
      recipeOptions: {
        ctx_size: Math.min(meta.trainedContext ?? 32768, 32768),
        ...(defaultArgs ? { llamacpp_args: defaultArgs } : {})
      }
    })
    return { backend: 'lemonade', name }
  }

  /**
   * An image model that was added as a llama.cpp runner (which can't run it): downloads the text encoder
   * and VAE it needs beside it, registers all three in Lemonade from disk, then removes the runner. The
   * model file stays where it is. Progress arrives as the runner's 'model' download. Returns the Lemonade name.
   */
  async setUpImageModel(id: string): Promise<string> {
    const runner = this.get(id)
    if (!this.imageRegistrar) throw new Error('Lemonade isn’t available here, and it runs image models.')
    if (!runner.modelPath || !existsSync(runner.modelPath)) throw new Error(`Model file not found: ${runner.modelPath ?? '(none chosen)'}`)
    const kit = diffusionKit(runner.source?.repo) ?? diffusionKit(basename(runner.modelPath))
    if (!kit) throw new Error(`Cloth doesn’t know which text encoder and VAE ${runner.name} needs yet, so it can’t set it up.`)
    await this.stop(id)
    const hf = (this.deps.hfBase || HF_BASE).replace(/\/+$/, '')
    const parts = [kit.textEncoder, kit.vae].map((p) => ({
      ...p,
      url: `${hf}/${p.repo}/resolve/main/${p.file.split('/').map(encodeURIComponent).join('/')}`,
      dest: join(this.modelsDir(), safeName(p.repo.replace('/', '__')), ...p.file.split('/'))
    }))
    await this.download(id, 'model', async (signal, progress) => {
      const sizes = await Promise.all(parts.map((p) => remoteSize(p.url, this.deps.fetch, signal).then((n) => n ?? 0)))
      const total = sizes.reduce((a, b) => a + b, 0)
      let before = 0
      for (const [i, p] of parts.entries()) {
        if (!(existsSync(p.dest) && (!sizes[i] || statSync(p.dest).size === sizes[i]))) {
          await downloadFile(p.url, p.dest, {
            fetch: this.deps.fetch,
            signal,
            expectedSize: sizes[i] || undefined,
            onProgress: (r) => progress({ file: p.file.split('/').pop(), received: before + r, total, state: 'downloading' })
          })
        }
        before += sizes[i]
      }
      return runner
    })
    const name = await this.imageRegistrar({ name: imageModelName(runner.modelPath), main: runner.modelPath, textEncoder: parts[0].dest, vae: parts[1].dest, options: kit.options })
    await this.remove(id)
    return name
  }

  private async download(
    id: string,
    kind: 'runtime' | 'model' | 'engine',
    work: (signal: AbortSignal, progress: (p: { file?: string; received: number; total: number; state: 'downloading' | 'extracting' }) => void) => Promise<Runner>
  ): Promise<Runner> {
    if (this.downloads.has(id)) throw new Error('A download for this runner is already running')
    const ac = new AbortController()
    this.downloads.set(id, ac)
    let last = { file: undefined as string | undefined, received: 0, total: 0 }
    const emit = (e: Omit<Extract<RunEvent, { type: 'progress' }>, 'type' | 'kind' | 'id'>) => this.ctx.emit('runs', { type: 'progress', kind, id, ...e } satisfies RunEvent)
    try {
      const runner = await work(ac.signal, (p) => {
        last = { file: p.file, received: p.received, total: p.total }
        emit(p)
      })
      emit({ ...last, received: last.total || last.received, state: 'done' })
      return runner
    } catch (err) {
      if (ac.signal.aborted) {
        emit({ ...last, state: 'cancelled' })
        throw new Error('Download cancelled')
      }
      emit({ ...last, state: 'error', error: errorMessage(err) })
      throw err
    } finally {
      this.downloads.delete(id)
    }
  }

  private requireWindows(): void {
    if (this.deps.platform !== 'win32') throw new Error("Downloading PrismML's llama.cpp is only supported on Windows here yet. Build it yourself and choose llama-server.")
  }
}

// ─── Row mapping & utils ─────────────────────────────────────────────────────

function toRunner(r: RunnerRow): Runner {
  const builtin = (r.builtin as RunnerBuiltin | null) ?? null
  const base = builtin && BUILTIN_SPECS[builtin] ? builtinPreset(builtin).config : DEFAULTS
  const config = { ...base, ...json<Partial<RunnerConfig>>(r.config, {}) }
  // Saved before the model's levels were known (Bonsai's was 'default'): it starts on its top level.
  const levels = builtin ? RUNNER_LEVELS[builtin] : undefined
  if (levels && !(levels as RunnerReasoning[]).includes(config.reasoning)) config.reasoning = levels[levels.length - 1]
  return { id: r.id, name: r.name, builtin, ...config, sampling: { ...(config.sampling ?? {}) }, createdAt: r.created_at, updatedAt: r.updated_at }
}

const CONFIG_KEYS: (keyof RunnerConfig)[] = [
  'serverPath',
  'modelPath',
  'mmprojPath',
  'device',
  'gpuLayers',
  'contextSize',
  'port',
  'flashAttention',
  'sampling',
  'extraArgs',
  'alias',
  'useInChats',
  'reasoning',
  'source',
  'mode',
  'parallel',
  'kvQuant',
  'cacheReuse',
  'draftModelPath',
  'draftMax',
  'idleMinutes',
  'threads',
  'batchSize',
  'reasoningBudget'
]
const REASONING: RunnerReasoning[] = ['default', 'off', 'on', 'low', 'medium', 'high', 'xhigh']

function pickConfig(input: RunnerPatch): Partial<RunnerConfig> {
  const out: Partial<RunnerConfig> = {}
  for (const k of CONFIG_KEYS) if (input[k] !== undefined) (out as Record<string, unknown>)[k] = input[k]
  return out
}

function validate(c: RunnerConfig, builtin: RunnerBuiltin | null = null): RunnerConfig {
  const blank = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null)
  const out: RunnerConfig = {
    ...c,
    serverPath: blank(c.serverPath),
    modelPath: blank(c.modelPath),
    mmprojPath: blank(c.mmprojPath),
    device: blank(c.device),
    extraArgs: (c.extraArgs ?? '').trim(),
    alias: (c.alias ?? '').trim(),
    sampling: Object.fromEntries(Object.entries(c.sampling ?? {}).filter(([, v]) => typeof v === 'number' && Number.isFinite(v)))
  }
  if (!Number.isInteger(out.port) || out.port < 1 || out.port > 65535) throw new Error('Port must be a whole number from 1 to 65535')
  if (!Number.isInteger(out.contextSize) || out.contextSize < 0) throw new Error('Context size must be a whole number (0 = the model’s own)')
  if (!Number.isInteger(out.gpuLayers) || out.gpuLayers < -1) throw new Error('GPU layers must be a whole number (-1 = auto)')
  if (!REASONING.includes(out.reasoning)) throw new Error(`Unknown reasoning setting ${out.reasoning}`)
  const levels = builtin ? RUNNER_LEVELS[builtin] : undefined
  if (levels && !(levels as RunnerReasoning[]).includes(out.reasoning)) throw new Error(`This model takes only these reasoning levels: ${levels.join(', ')}`)
  if (!out.alias) throw new Error('Give the model an alias (the id chats use)')
  if (/\s/.test(out.alias)) throw new Error('The alias can’t contain spaces')
  return out
}

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function safeName(s: string): string {
  return s.replace(/[^\w.-]+/g, '_')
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

/** A file by name in a folder or its subfolders (up to `depth` levels). */
function findFile(dir: string, name: string, depth: number): string | null {
  const direct = join(dir, name)
  if (existsSync(direct)) return direct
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
