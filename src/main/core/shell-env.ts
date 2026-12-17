import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

const MARK = '__CLOTH_PATH__'

const COMMON_DIRS = ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/usr/local/sbin', '/opt/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']

export function loginShell(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SHELL && existsSync(env.SHELL)) return env.SHELL
  return existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/bash'
}

export function hostShellNote(platform: NodeJS.Platform = process.platform): string | null {
  if (platform === 'darwin')
    return "This computer runs macOS. Commands run in /bin/bash (version 3.2: no associative arrays, mapfile or ${var,,}); the user's own terminal is zsh. The tools are BSD, not GNU: `sed -i ''` (not `sed -i`), no `grep -P`, `readlink -f` only on macOS 12.3+, `stat -f` instead of `stat -c`, `date -v` instead of `date -d`. Install packages with Homebrew (`brew install …`); use `open` to open files or URLs and `pbcopy`/`pbpaste` for the clipboard."
  if (platform === 'linux') return 'This computer runs Linux; commands run in bash with GNU tools.'
  return null
}

export function parseMarkedPath(stdout: string): string | null {
  const start = stdout.indexOf(MARK)
  const end = stdout.lastIndexOf(MARK)
  if (start < 0 || end <= start) return null
  const path = stdout.slice(start + MARK.length, end).trim()
  return path || null
}

export function mergePath(primary: string | null | undefined, fallback: string | null | undefined, exists: (p: string) => boolean = existsSync): string {
  const DELIM = ':'
  const out: string[] = []
  const add = (p: string) => {
    if (p && !out.includes(p)) out.push(p)
  }
  for (const p of (primary ?? '').split(DELIM)) add(p)
  for (const p of (fallback ?? '').split(DELIM)) add(p)
  for (const p of COMMON_DIRS) if (exists(p)) add(p)
  return out.join(DELIM)
}

export async function loadLoginShellPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, timeoutMs = 5000): Promise<void> {
  if (platform === 'win32') return
  const shell = loginShell(env)
  const stdout = await new Promise<string>((resolve) => {
    execFile(
      shell,
      ['-ilc', `printf '%s%s%s' '${MARK}' "$PATH" '${MARK}'`],
      { timeout: timeoutMs, encoding: 'utf8', env: { ...env, TERM: 'dumb', CLOTH_SHELL_ENV: '1' }, maxBuffer: 4 * 1024 * 1024 },
      (_err, out) => resolve(String(out ?? ''))
    )
  })
  env.PATH = mergePath(parseMarkedPath(stdout), env.PATH)
  if (!env.SHELL) env.SHELL = shell
}
