import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import ignore, { type Ignore } from 'ignore'
import { dirname, join, posix, sep } from 'node:path'
import type { ContainerChange, ContainerChanges, ContainerSettings, ContainerStatus } from '@shared/types'
import { imageProblem } from '@shared/container-image'
import type { Ctx } from '../core/context'
import { makeDiff } from './workspace'
import { absent, warned } from '@shared/failures'

export interface DockerResult {
  code: number | null
  stdout: string
  stderr: string
}

export type DockerRun = (args: string[], opts?: { onData?: (chunk: Buffer) => void; signal?: AbortSignal; timeout?: number }) => Promise<DockerResult>

export function dockerCli(bin = 'docker'): DockerRun {
  return (args, opts = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(bin, args, { windowsHide: true })
      let stdout = ''
      let stderr = ''
      let timer: NodeJS.Timeout | null = null
      const kill = () => child.kill()
      child.stdout.on('data', (d: Buffer) => {
        stdout += d.toString()
        opts.onData?.(d)
      })
      child.stderr.on('data', (d: Buffer) => {
        stderr += d.toString()
        opts.onData?.(d)
      })
      child.on('error', reject)
      child.on('close', (code) => {
        if (timer) clearTimeout(timer)
        opts.signal?.removeEventListener('abort', kill)
        resolve({ code, stdout, stderr })
      })
      opts.signal?.addEventListener('abort', kill, { once: true })
      if (opts.timeout) timer = setTimeout(kill, opts.timeout * 1000)
    })
}

const COPY_SKIP = new Set(['node_modules', '.venv', 'venv', '__pycache__', '.next', '.turbo', 'target', '.cache', '.pnpm-store'])
const DIFF_SKIP = new Set([...COPY_SKIP, '.git'])
const DEP_VOLUMES = ['/workspace/node_modules', '/workspace/.venv']
const MAX_FILES = 200_000
const MAX_TEXT = 2_000_000

type StatCache = Record<string, [number, number, string]>
const settled = (mtimeMs: number) => Date.now() - mtimeMs > 2000

interface Manifest {
  folder: string | null
  files: Record<string, string>
}

const sha1 = (b: Buffer) => createHash('sha1').update(b).digest('hex')
const safe = (s: string) => s.replace(/[^\w.-]/g, '_')
const isBinary = (b: Buffer) => b.subarray(0, 8000).includes(0)

interface Walked {
  rel: string
  size: number
  mtimeMs: number
}

type Rules = { base: string; ig: Ignore }[]

async function walk(root: string, skip: Set<string>, rel = '', rules: Rules = [], out: Walked[] = []): Promise<Walked[]> {
  const dir = join(root, ...rel.split('/').filter(Boolean))
  const own = await readFile(join(dir, '.gitignore'), 'utf8').catch(absent(null))
  const here = own ? [...rules, { base: rel, ig: ignore().add(own) }] : rules
  const ignored = (r: string, isDir: boolean) =>
    here.some(({ base, ig }) => {
      const sub = base ? r.slice(base.length + 1) : r
      return !!sub && ig.ignores(isDir ? `${sub}/` : sub)
    })
  const entries = await readdir(dir, { withFileTypes: true }).catch(absent([]))
  for (const e of entries) {
    if (skip.has(e.name)) continue
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) {
      if (!ignored(r, true)) await walk(root, skip, r, here, out)
    } else if (e.isFile() && !ignored(r, false)) {
      const s = await stat(join(dir, e.name)).catch(absent(null))
      if (s) out.push({ rel: r, size: s.size, mtimeMs: s.mtimeMs })
    }
    if (out.length > MAX_FILES) throw new Error(`The folder has more than ${MAX_FILES.toLocaleString()} files — too many to copy into a container`)
  }
  return out
}

async function clear(dir: string, keep: Set<string>, rel = ''): Promise<void> {
  for (const e of await readdir(join(dir, ...rel.split('/').filter(Boolean)), { withFileTypes: true }).catch(absent([]))) {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (!keep.has(r)) await rm(join(dir, ...r.split('/')), { recursive: true, force: true })
    else if (e.isDirectory()) await clear(dir, keep, r)
  }
}

export interface ContainerWatcher {
  started(sessionId: string, name: string, settings: ContainerSettings): void
  ran(sessionId: string): void
  stopped(sessionId?: string): void
  busy(sessionId: string): boolean
}

const hashOf = async (abs: string): Promise<string | null> => (existsSync(abs) ? sha1(await readFile(abs)) : null)

function startFailure(image: string, output: string): string {
  if (/pull access denied|manifest unknown|manifest for .+ not found|repository does not exist|failed to resolve reference .+not found/i.test(output)) {
    return `Couldn't find the image ${image}. Check its name in the chat's folder menu.`
  }
  const lines = output.split('\n').map((l) => l.trim()).filter((l) => l && !/^(Run|See) '.+--help'/.test(l))
  return `Couldn't start a ${image} container: ${lines.at(-1) ?? 'no reason given'}`
}

export class ContainerService {
  private idle = new Map<string, NodeJS.Timeout>()
  private cached: { at: number; status: ContainerStatus } | null = null
  watcher: ContainerWatcher | null = null

  cliBin: () => string = () => 'docker'

  constructor(
    private ctx: Ctx,
    private docker: DockerRun = dockerCli(),
    private idleMs = 10 * 60_000
  ) {}

  private root(sessionId: string): string {
    return join(this.ctx.dataDir, 'containers', safe(sessionId))
  }
  copyDir(sessionId: string): string {
    return join(this.root(sessionId), 'workspace')
  }
  private name(sessionId: string): string {
    return `cloth-${safe(sessionId).toLowerCase()}`
  }

  async status(force = false): Promise<ContainerStatus> {
    if (!force && this.cached && Date.now() - this.cached.at < 15_000) return this.cached.status
    let status: ContainerStatus
    try {
      const r = await this.docker(['version', '--format', '{{.Server.Version}}'], { timeout: 15 })
      status =
        r.code === 0 && r.stdout.trim()
          ? { available: true, version: r.stdout.trim(), error: null }
          : { available: false, version: null, error: 'The container engine isn’t running. Start Docker Desktop or Rancher Desktop (or the Docker service) and try again.' }
    } catch {
      status = { available: false, version: null, error: 'No container engine is installed. Install Docker Desktop or Rancher Desktop to run agents in a container.' }
    }
    this.cached = { at: Date.now(), status }
    return status
  }

  async prepare(sessionId: string, folder: string | null): Promise<string> {
    return this.serial(sessionId, () => this.copyFrom(sessionId, folder))
  }

  private async copyFrom(sessionId: string, folder: string | null): Promise<string> {
    const copy = this.copyDir(sessionId)
    const current = await this.manifest(sessionId)
    const marker = join(this.root(sessionId), 'moving.json')
    let plan = await readFile(marker, 'utf8').then((t) => JSON.parse(t) as { pending: string[]; keep: string[] }, () => null)
    if (!plan && current && current.folder === folder && existsSync(copy)) return copy
    const listed = folder ? await walk(folder, COPY_SKIP) : []
    if (!plan) {
      plan = { pending: [], keep: [] }
      if (current && existsSync(copy)) {
        const now = await this.scan(sessionId)
        for (const rel of new Set([...Object.keys(current.files), ...now.keys()])) {
          if (current.files[rel] === now.get(rel)) continue
          plan.pending.push(rel)
          const parts = rel.split('/')
          if (now.has(rel)) for (let i = 1; i <= parts.length; i++) plan.keep.push(parts.slice(0, i).join('/'))
        }
      }
      await mkdir(this.root(sessionId), { recursive: true })
      await writeFile(marker, JSON.stringify(plan))
    }
    const pending = new Set(plan.pending)
    await mkdir(copy, { recursive: true })
    await clear(copy, new Set(plan.keep))
    const files: Record<string, string> = {}
    const cache: StatCache = {}
    if (folder) {
      for (const { rel } of listed) {
        const src = join(folder, ...rel.split('/'))
        const dest = join(copy, ...rel.split('/'))
        if (pending.has(rel)) {
          files[rel] = sha1(await readFile(src))
          continue
        }
        await mkdir(dirname(dest), { recursive: true })
        await copyFile(src, dest)
        if (rel.split('/').some((part) => DIFF_SKIP.has(part))) continue
        const hash = sha1(await readFile(dest))
        files[rel] = hash
        const s = await stat(dest)
        if (settled(s.mtimeMs)) cache[rel] = [s.size, s.mtimeMs, hash]
      }
    }
    await this.saveManifest(sessionId, { folder, files })
    await this.saveCache(sessionId, cache)
    await rm(marker, { force: true })
    return copy
  }

  private queue = new Map<string, Promise<void>>()

  private serial<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const next = (this.queue.get(sessionId) ?? Promise.resolve()).then(fn)
    const done = next.then(() => undefined, () => undefined)
    this.queue.set(sessionId, done)
    void done.then(() => this.queue.get(sessionId) === done && this.queue.delete(sessionId))
    return next
  }

  private async follow(sessionId: string, folder: string | null | undefined): Promise<void> {
    if (folder !== undefined && (await this.manifest(sessionId))) await this.copyFrom(sessionId, folder)
  }

  async ensureRunning(sessionId: string, settings: ContainerSettings): Promise<void> {
    const prev = this.starting.get(sessionId) ?? Promise.resolve()
    // lint-allow errors/no-swallow: the caller of next gets the error; this copy only keeps the queue going
    const next = prev.catch(() => undefined).then(() => this.startOne(sessionId, settings))
    this.starting.set(sessionId, next)
    try {
      await next
    } finally {
      if (this.starting.get(sessionId) === next) this.starting.delete(sessionId)
    }
  }

  private starting = new Map<string, Promise<void>>()

  private async startOne(sessionId: string, settings: ContainerSettings): Promise<void> {
    const problem = imageProblem(settings.image)
    if (problem) throw new Error(problem)
    const status = await this.status()
    if (!status.available) throw new Error(status.error ?? 'Docker is not available')
    const name = this.name(sessionId)
    const want = JSON.stringify({ image: settings.image, network: settings.network })
    const settingsFile = join(this.root(sessionId), 'container.json')
    const had = existsSync(settingsFile) ? await readFile(settingsFile, 'utf8') : null
    const inspect = await this.docker(['inspect', '-f', '{{.State.Running}}', name])
    if (inspect.code === 0 && had === want) {
      if (inspect.stdout.trim() !== 'true') {
        const started = await this.docker(['start', name])
        if (started.code !== 0) throw new Error(`Couldn't start the container: ${started.stderr.trim()}`)
      }
    } else {
      this.watcher?.stopped(sessionId)
      if (inspect.code === 0) await this.docker(['rm', '-f', '-v', name])
      const args = ['run', '-d', '--init', '--name', name, '--label', `cloth.session=${sessionId}`, '-v', `${this.copyDir(sessionId)}:/workspace`]
      for (const v of DEP_VOLUMES) args.push('-v', v)
      if (!settings.network) args.push('--network', 'none')
      args.push('-w', '/workspace', settings.image, 'sleep', 'infinity')
      const run = await this.docker(args, { timeout: 15 * 60 })
      if (run.code !== 0) throw new Error(startFailure(settings.image, run.stderr || run.stdout))
      await mkdir(this.root(sessionId), { recursive: true })
      await writeFile(settingsFile, want)
    }
    this.touch(sessionId)
    this.watcher?.started(sessionId, name, settings)
  }

  async exec(
    sessionId: string,
    settings: ContainerSettings,
    command: string,
    cwd: string,
    opts: { onData: (chunk: Buffer) => void; signal?: AbortSignal; timeout?: number }
  ): Promise<{ exitCode: number | null }> {
    if (opts.signal?.aborted) throw new Error('aborted')
    await this.ensureRunning(sessionId, settings)
    const name = this.name(sessionId)
    const wd = posix.join('/workspace', cwd.split(sep).join('/'))
    const pidFile = `/tmp/.cloth-cmd-${randomBytes(6).toString('hex')}`
    const shell = 'echo $$ > "$1"; if command -v bash >/dev/null 2>&1; then bash -lc "$2"; else sh -lc "$2"; fi; c=$?; rm -f "$1"; exit $c'
    const ctl = new AbortController()
    let timedOut = false
    let stopping: Promise<void> | null = null
    const stop = () => {
      if (stopping) return
      ctl.abort()
      stopping = this.stopCommand(name, pidFile)
    }
    opts.signal?.addEventListener('abort', stop, { once: true })
    const timer = opts.timeout ? setTimeout(() => ((timedOut = true), stop()), opts.timeout * 1000) : null
    try {
      const r = await this.docker(['exec', '-i', '-w', wd, name, 'sh', '-c', shell, 'sh', pidFile, command], { onData: opts.onData, signal: ctl.signal })
      if (stopping) await stopping
      if (opts.signal?.aborted) throw new Error('aborted')
      if (timedOut) throw new Error(`timeout:${opts.timeout}`)
      return { exitCode: r.code }
    } finally {
      if (timer) clearTimeout(timer)
      opts.signal?.removeEventListener('abort', stop)
      this.touch(sessionId)
      this.watcher?.ran(sessionId)
    }
  }

  private async stopCommand(name: string, pidFile: string): Promise<void> {
    const script =
      'i=0; while [ ! -s "$1" ] && [ $i -lt 3 ]; do sleep 1; i=$((i+1)); done; p=$(cat "$1" 2>/dev/null); [ -n "$p" ] || exit 0; ' +
      'grp() { for s in /proc/[0-9]*/stat; do set -- $(cat "$s" 2>/dev/null); [ "$5" = "$p" ] && [ "$3" != Z ] && echo "$1"; done; }; ' +
      'for x in $(grp); do kill -TERM "$x" 2>/dev/null; done; sleep 2; for x in $(grp); do kill -KILL "$x" 2>/dev/null; done; rm -f "$1"'
    await this.docker(['exec', name, 'sh', '-c', script, 'sh', pidFile], { timeout: 30 }).catch(warned('stopping the command in the container'))
  }

  async changes(sessionId: string, folder?: string | null): Promise<ContainerChanges> {
    return this.serial(sessionId, async () => {
      await this.follow(sessionId, folder)
      return this.diff(sessionId)
    })
  }

  private async scan(sessionId: string): Promise<Map<string, string>> {
    const copy = this.copyDir(sessionId)
    const cache = await this.cache(sessionId)
    const fresh: StatCache = {}
    const now = new Map<string, string>()
    for (const f of await walk(copy, DIFF_SKIP)) {
      const hit = cache[f.rel]
      const hash = hit && hit[0] === f.size && hit[1] === f.mtimeMs ? hit[2] : sha1(await readFile(join(copy, ...f.rel.split('/'))))
      if (settled(f.mtimeMs)) fresh[f.rel] = [f.size, f.mtimeMs, hash]
      now.set(f.rel, hash)
    }
    await this.saveCache(sessionId, fresh)
    return now
  }

  private async diff(sessionId: string): Promise<ContainerChanges> {
    const m = await this.manifest(sessionId)
    if (!m) return { folder: null, changes: [] }
    const copy = this.copyDir(sessionId)
    const now = await this.scan(sessionId)
    const paths = [...new Set([...Object.keys(m.files), ...now.keys()])].sort()
    const out: ContainerChange[] = []
    for (const rel of paths) {
      const base = m.files[rel]
      const cur = now.get(rel)
      if (base === cur) continue
      const kind: ContainerChange['kind'] = base === undefined ? 'create' : cur === undefined ? 'delete' : 'modify'
      const realAbs = m.folder ? join(m.folder, ...rel.split('/')) : null
      const realHash = realAbs ? await hashOf(realAbs) : null
      const conflict = !!realAbs && realHash !== (base ?? null) && realHash !== (cur ?? null)
      const before = realAbs && existsSync(realAbs) ? await readFile(realAbs) : null
      const after = cur !== undefined ? await readFile(join(copy, ...rel.split('/'))) : null
      if ((before && isBinary(before)) || (after && isBinary(after)) || (before?.length ?? 0) > MAX_TEXT || (after?.length ?? 0) > MAX_TEXT) {
        out.push({ path: rel, kind, diff: '', added: 0, removed: 0, conflict, binary: true })
        continue
      }
      const d = makeDiff(rel, before === null ? null : before.toString('utf8'), after === null ? '' : after.toString('utf8'))
      out.push({ path: rel, kind, conflict, ...d })
    }
    return { folder: m.folder, changes: out }
  }

  async apply(sessionId: string, paths?: string[], folder?: string | null): Promise<ContainerChanges> {
    return this.serial(sessionId, async () => {
      await this.follow(sessionId, folder)
      const m = await this.manifest(sessionId)
      if (!m?.folder) throw new Error('This chat has no folder to apply changes to')
      const { changes } = await this.diff(sessionId)
      for (const c of changes.filter((x) => !paths || paths.includes(x.path))) {
        const real = join(m.folder, ...c.path.split('/'))
        const copied = join(this.copyDir(sessionId), ...c.path.split('/'))
        if (c.kind === 'delete') {
          await rm(real, { force: true })
          delete m.files[c.path]
        } else {
          await mkdir(dirname(real), { recursive: true })
          await copyFile(copied, real)
          m.files[c.path] = sha1(await readFile(copied))
        }
      }
      await this.saveManifest(sessionId, m)
      return this.diff(sessionId)
    })
  }

  async discard(sessionId: string, paths?: string[], folder?: string | null): Promise<ContainerChanges> {
    return this.serial(sessionId, async () => {
      await this.follow(sessionId, folder)
      const m = await this.manifest(sessionId)
      if (!m) return { folder: null, changes: [] }
      const { changes } = await this.diff(sessionId)
      for (const c of changes.filter((x) => !paths || paths.includes(x.path))) {
        const copied = join(this.copyDir(sessionId), ...c.path.split('/'))
        const real = m.folder ? join(m.folder, ...c.path.split('/')) : null
        if (real && existsSync(real)) {
          await mkdir(dirname(copied), { recursive: true })
          await copyFile(real, copied)
          m.files[c.path] = sha1(await readFile(copied))
        } else {
          await rm(copied, { force: true })
          delete m.files[c.path]
        }
      }
      await this.saveManifest(sessionId, m)
      return this.diff(sessionId)
    })
  }

  async reset(sessionId: string): Promise<void> {
    this.watcher?.stopped(sessionId)
    await this.docker(['rm', '-f', '-v', this.name(sessionId)]).catch(warned('stopping a container'))
    await rm(join(this.root(sessionId), 'container.json'), { force: true })
  }

  async remove(sessionId: string): Promise<void> {
    this.clearIdle(sessionId)
    this.watcher?.stopped(sessionId)
    if (existsSync(this.root(sessionId))) await this.docker(['rm', '-f', '-v', this.name(sessionId)]).catch(warned('stopping a container'))
    await rm(this.root(sessionId), { recursive: true, force: true })
  }

  async stopAll(): Promise<void> {
    for (const t of this.idle.values()) clearTimeout(t)
    this.idle.clear()
    this.watcher?.stopped()
    const r = await this.docker(['ps', '-q', '--filter', 'label=cloth.session']).catch(warned('listing the chat containers', null))
    const ids = r?.stdout.split(/\s+/).filter(Boolean) ?? []
    if (ids.length) await this.docker(['stop', '-t', '2', ...ids]).catch(warned('stopping a container'))
  }

  containerName(sessionId: string): string {
    return this.name(sessionId)
  }

  keepAlive(sessionId: string): void {
    this.touch(sessionId)
  }

  private touch(sessionId: string): void {
    this.clearIdle(sessionId)
    const t = setTimeout(() => {
      this.idle.delete(sessionId)
      if (this.watcher?.busy(sessionId)) return this.touch(sessionId)
      this.watcher?.stopped(sessionId)
      void this.docker(['stop', '-t', '2', this.name(sessionId)]).catch(warned('stopping a container'))
    }, this.idleMs)
    t.unref?.()
    this.idle.set(sessionId, t)
  }

  private clearIdle(sessionId: string): void {
    const t = this.idle.get(sessionId)
    if (t) clearTimeout(t)
    this.idle.delete(sessionId)
  }

  private async manifest(sessionId: string): Promise<Manifest | null> {
    try {
      return JSON.parse(await readFile(join(this.root(sessionId), 'manifest.json'), 'utf8')) as Manifest
    } catch {
      return null
    }
  }

  private async cache(sessionId: string): Promise<StatCache> {
    try {
      return JSON.parse(await readFile(join(this.root(sessionId), 'stat-cache.json'), 'utf8')) as StatCache
    } catch {
      return {}
    }
  }

  private async saveCache(sessionId: string, c: StatCache): Promise<void> {
    await mkdir(this.root(sessionId), { recursive: true })
    await writeFile(join(this.root(sessionId), 'stat-cache.json'), JSON.stringify(c))
  }

  private async saveManifest(sessionId: string, m: Manifest): Promise<void> {
    await mkdir(this.root(sessionId), { recursive: true })
    await writeFile(join(this.root(sessionId), 'manifest.json'), JSON.stringify(m))
  }
}
