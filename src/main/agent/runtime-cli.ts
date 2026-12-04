import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import type { ContainerRuntime } from '@shared/types'
import { dockerCli, type DockerRun } from './containers'

/*
 * Which container program Cloth drives: Docker Desktop's `docker`, or Rancher Desktop's. Rancher runs either dockerd
 * (moby), with its own `docker`, or containerd, with `nerdctl`, whose commands match docker's for everything Cloth
 * uses except the server-version check. Both apps install their programs outside the PATH a desktop app gets
 * (especially on macOS, where an app opened from Finder doesn't see the shell's PATH), so the usual places are tried.
 */

export interface ResolvedRuntime {
  kind: 'docker' | 'nerdctl'
  /** The program to run: a full path, or a bare name found on the PATH. */
  bin: string
  /** Docker Desktop, Rancher Desktop, or Docker for one found on the PATH (either app may have put it there). */
  name: string
}

interface Candidate extends ResolvedRuntime {
  /** Run it even when no file is found there (a bare name on the PATH). */
  onPath?: boolean
}

/** Where each app puts its programs on this system, in the order they're tried. */
export function runtimeCandidates(pref: ContainerRuntime, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): Candidate[] {
  const exe = platform === 'win32' ? '.exe' : ''
  const join = platform === 'win32' ? win32.join : posix.join
  const at = (dir: string, prog: 'docker' | 'nerdctl', name: string): Candidate => ({ kind: prog, bin: join(dir, prog + exe), name })
  const rdDirs =
    platform === 'win32'
      ? [env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'Rancher Desktop', 'resources', 'resources', 'win32', 'bin'), env.ProgramFiles && join(env.ProgramFiles, 'Rancher Desktop', 'resources', 'resources', 'win32', 'bin')]
      : platform === 'darwin'
        ? [join(home, '.rd', 'bin'), '/Applications/Rancher Desktop.app/Contents/Resources/resources/darwin/bin']
        : [join(home, '.rd', 'bin'), '/opt/rancher-desktop/resources/resources/linux/bin']
  const rancher = rdDirs.filter((d): d is string => !!d).flatMap((d) => [at(d, 'docker', 'Rancher Desktop'), at(d, 'nerdctl', 'Rancher Desktop')])
  const dockerDirs =
    platform === 'win32'
      ? [env.ProgramFiles && join(env.ProgramFiles, 'Docker', 'Docker', 'resources', 'bin')]
      : platform === 'darwin'
        ? ['/usr/local/bin', '/opt/homebrew/bin', join(home, '.docker', 'bin'), '/Applications/Docker.app/Contents/Resources/bin']
        : ['/usr/bin', '/usr/local/bin']
  const docker = dockerDirs.filter((d): d is string => !!d).map((d) => at(d, 'docker', 'Docker Desktop'))
  const onPath: Candidate = { kind: 'docker', bin: 'docker', name: 'Docker', onPath: true }
  if (pref === 'rancher') return rancher
  if (pref === 'docker') return [onPath, ...docker]
  return [onPath, ...rancher, ...docker]
}

/** The command that says whether the program's engine is running (prints its version). */
export const serverCheck = (kind: ResolvedRuntime['kind']): string[] => (kind === 'nerdctl' ? ['info', '--format', '{{.ServerVersion}}'] : ['version', '--format', '{{.Server.Version}}'])

/** docker's arguments as `nerdctl` takes them: only the version check differs. */
export function forRuntime(kind: ResolvedRuntime['kind'], args: string[]): string[] {
  if (kind === 'nerdctl' && args[0] === 'version' && args.includes('{{.Server.Version}}')) return serverCheck('nerdctl')
  return args
}

/**
 * The first candidate whose engine answers; else the first that's installed (so errors say it isn't running);
 * else plain `docker` (so they say nothing is installed).
 */
export async function resolveRuntime(
  pref: ContainerRuntime,
  exec: (bin: string, args: string[]) => Promise<{ code: number | null; stdout: string }>,
  exists: (p: string) => boolean = existsSync,
  candidates: Candidate[] = runtimeCandidates(pref)
): Promise<ResolvedRuntime> {
  let installed: ResolvedRuntime | null = null
  for (const c of candidates) {
    if (!c.onPath && !exists(c.bin)) continue
    const r = await exec(c.bin, serverCheck(c.kind)).catch(() => null)
    if (!r) continue
    const found = { kind: c.kind, bin: c.bin, name: c.name }
    if (r.code === 0 && r.stdout.trim()) return found
    installed ??= found
  }
  return installed ?? { kind: 'docker', bin: 'docker', name: 'Docker' }
}

/**
 * A DockerRun that drives whichever runtime the setting picks, found again when the setting changes (and, until
 * one answers, at most once a minute). `current()` is the last one found, for code that must start a program at once.
 */
export function runtimeCli(pref: () => ContainerRuntime): { run: DockerRun; current: () => ResolvedRuntime; resolve: () => Promise<ResolvedRuntime> } {
  let cache: { pref: ContainerRuntime; at: number; rt: ResolvedRuntime; ok: boolean } | null = null
  let last: ResolvedRuntime = { kind: 'docker', bin: 'docker', name: 'Docker' }
  const resolve = async (): Promise<ResolvedRuntime> => {
    const p = pref()
    if (cache && cache.pref === p && (cache.ok || Date.now() - cache.at < 60_000)) return cache.rt
    let ok = false
    const rt = await resolveRuntime(p, async (bin, args) => {
      const r = await dockerCli(bin)(args, { timeout: 10 })
      if (r.code === 0 && r.stdout.trim()) ok = true
      return r
    })
    cache = { pref: p, at: Date.now(), rt, ok }
    last = rt
    return rt
  }
  const run: DockerRun = async (args, opts) => {
    const rt = await resolve()
    return dockerCli(rt.bin)(forRuntime(rt.kind, args), opts)
  }
  return { run, current: () => last, resolve }
}
