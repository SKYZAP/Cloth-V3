import { describe, expect, it } from 'vitest'
import { posix, win32 } from 'node:path'
import { forRuntime, resolveRuntime, runtimeCandidates } from '../src/main/agent/runtime-cli'

const join = posix.join

const home = '/home/me'

describe('container runtime', () => {
  it('looks where Rancher Desktop installs docker and nerdctl, on each system', () => {
    const mac = runtimeCandidates('rancher', 'darwin', {}, home).map((c) => c.bin)
    expect(mac).toContain(join(home, '.rd', 'bin', 'docker'))
    expect(mac).toContain(join(home, '.rd', 'bin', 'nerdctl'))
    const win = runtimeCandidates('rancher', 'win32', { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, home).map((c) => c.bin)
    expect(win[0]).toBe(win32.join('C:\\Users\\me\\AppData\\Local', 'Programs', 'Rancher Desktop', 'resources', 'resources', 'win32', 'bin', 'docker.exe'))
    expect(win).toContain(win32.join('C:\\Users\\me\\AppData\\Local', 'Programs', 'Rancher Desktop', 'resources', 'resources', 'win32', 'bin', 'nerdctl.exe'))
    // Docker Desktop's own places are tried after the PATH, and never when Rancher is picked.
    expect(runtimeCandidates('docker', 'darwin', {}, home).map((c) => c.bin)).toEqual(['docker', '/usr/local/bin/docker', '/opt/homebrew/bin/docker', join(home, '.docker', 'bin', 'docker'), '/Applications/Docker.app/Contents/Resources/bin/docker'])
    expect(runtimeCandidates('rancher', 'darwin', {}, home).some((c) => c.bin === 'docker')).toBe(false)
  })

  it('picks the first engine that answers, else one that is installed, else plain docker', async () => {
    const rdNerdctl = join(home, '.rd', 'bin', 'nerdctl')
    const answers = async (bin: string, args: string[]) =>
      bin === rdNerdctl && args[0] === 'info' ? { code: 0, stdout: '1.7.6' } : bin === 'docker' ? { code: 1, stdout: '' } : { code: 1, stdout: '' }
    const exists = (p: string) => p === rdNerdctl
    const mac = runtimeCandidates('auto', 'darwin', {}, home)
    // Rancher in containerd mode: docker on the PATH doesn't answer, Rancher's nerdctl does.
    expect(await resolveRuntime('auto', answers, exists, mac)).toEqual({ kind: 'nerdctl', bin: rdNerdctl, name: 'Rancher Desktop' })
    // A docker on the PATH that answers wins (Docker Desktop's, or Rancher's in dockerd mode).
    const viaPath = await resolveRuntime('auto', async (bin) => (bin === 'docker' ? { code: 0, stdout: '27.3.1' } : { code: 1, stdout: '' }), exists, mac)
    expect(viaPath).toEqual({ kind: 'docker', bin: 'docker', name: 'Docker' })
    // Nothing installed and nothing answering: docker, so the error says it isn't installed.
    expect(await resolveRuntime('auto', async () => Promise.reject(new Error('ENOENT')), () => false)).toEqual({ kind: 'docker', bin: 'docker', name: 'Docker' })
    // Installed but not running: that program, so the error says to start it.
    expect((await resolveRuntime('docker', async () => ({ code: 1, stdout: '' }), () => false)).bin).toBe('docker')
  })

  it('asks nerdctl for its engine version the way it understands', () => {
    expect(forRuntime('nerdctl', ['version', '--format', '{{.Server.Version}}'])).toEqual(['info', '--format', '{{.ServerVersion}}'])
    expect(forRuntime('nerdctl', ['exec', '-i', 'c', 'sh'])).toEqual(['exec', '-i', 'c', 'sh'])
    expect(forRuntime('docker', ['version', '--format', '{{.Server.Version}}'])).toEqual(['version', '--format', '{{.Server.Version}}'])
  })
})
