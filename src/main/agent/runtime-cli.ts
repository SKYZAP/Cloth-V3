import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import type { ContainerRuntime } from '@shared/types'
import { dockerCli, type DockerRun } from './containers'

export interface ResolvedRuntime {
  kind: 'docker' | 'nerdctl'
  bin: string
  name: string
}

interface Candidate extends ResolvedRuntime {
  onPath?: boolean
}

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

export const serverCheck = (kind: ResolvedRuntime['kind']): string[] => (kind === 'nerdctl' ? ['info', '--format', '{{.ServerVersion}}'] : ['version', '--format', '{{.Server.Version}}'])

export function forRuntime(kind: ResolvedRuntime['kind'], args: string[]): string[] {
  if (kind === 'nerdctl' && args[0] === 'version' && args.includes('{{.Server.Version}}')) return serverCheck('nerdctl')
  return args
}

export async function resolveRuntime(
  pref: ContainerRuntime,
  exec: (bin: string, args: string[]) => Promise<{ code: number | null; stdout: string }>,
  exists: (p: string) => boolean = existsSync,
  candidates: Candidate[] = runtimeCandidates(pref)
): Promise<ResolvedRuntime> {
  let installed: ResolvedRuntime | null = null
  for (const c of candidates) {
    if (!c.onPath && !exists(c.bin)) continue
    // lint-allow errors/no-swallow: a runtime that is not installed fails this check, and the next candidate is tried
    const r = await exec(c.bin, serverCheck(c.kind)).catch(() => null)
    if (!r) continue
    const found = { kind: c.kind, bin: c.bin, name: c.name }
    if (r.code === 0 && r.stdout.trim()) return found
    installed ??= found
  }
  return installed ?? { kind: 'docker', bin: 'docker', name: 'Docker' }
}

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
