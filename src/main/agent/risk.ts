import { publishReason } from './risk-publish'
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { posix, win32 } from 'node:path'
import type { ApprovalRisk } from '@shared/types'
import { describeRisks, RISK, riskId, type RiskReason } from './risk-text'

export { RISK }

export interface RiskContext {
  root: string
  cwd?: string
  shell: 'bash' | 'powershell'
  platform?: 'win32' | 'posix'
  home?: string
  unknownCwd?: boolean
  commits?: boolean
}

type PathMod = typeof posix

const platformOf = (ctx: { platform?: 'win32' | 'posix' }): 'win32' | 'posix' => ctx.platform ?? (process.platform === 'win32' ? 'win32' : 'posix')
const modOf = (platform: 'win32' | 'posix'): PathMod => (platform === 'win32' ? win32 : posix)

function within(mod: PathMod, root: string, p: string, win: boolean): boolean {
  const a = win ? root.toLowerCase() : root
  const b = win ? p.toLowerCase() : p
  const rel = mod.relative(a, b)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${mod.sep}`) && !mod.isAbsolute(rel))
}

const same = (mod: PathMod, a: string, b: string, win: boolean) => {
  const x = mod.resolve(a)
  const y = mod.resolve(b)
  return win ? x.toLowerCase() === y.toLowerCase() : x === y
}

const HOME_VARS = /^(\$HOME|\$\{HOME\}|\$env:USERPROFILE|\$env:HOME|%USERPROFILE%|%HOMEPATH%|\$env:HOMEPATH)(?=$|[\\/])/i
const NULL_TARGETS = /^(\/dev\/(null|stdout|stderr|tty)|\$null|nul)$/i

function resolveArg(raw: string, ctx: RiskContext): string | 'provider' | null {
  const platform = platformOf(ctx)
  const mod = modOf(platform)
  let p = raw.trim()
  if (!p) return null
  if (/^file:\/\//i.test(p)) p = p.replace(/^file:\/\/\/?/i, platform === 'win32' ? '' : '/')
  const home = HOME_VARS.exec(p)
  if (home) {
    if (!ctx.home) return null
    p = ctx.home + p.slice(home[0].length)
  } else if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) {
    if (!ctx.home) return null
    p = ctx.home + p.slice(1)
  } else if (p.startsWith('~')) return null
  if (/[$`%]/.test(p) || p.includes('$(')) return null
  if (/^[a-z]{2,}::?/i.test(p) && !/^[a-z]:/i.test(p)) return 'provider'
  if (ctx.unknownCwd && !mod.isAbsolute(p)) return null
  const glob = p.search(/[*?[]/)
  if (glob >= 0) {
    const head = p.slice(0, glob)
    const cut = Math.max(head.lastIndexOf('/'), platform === 'win32' ? head.lastIndexOf('\\') : -1)
    const dir = cut >= 0 ? head.slice(0, cut + 1) || mod.sep : '.'
    const everything = /^(\*|\*\.\*)[\\/]?$/.test(p.slice(cut + 1))
    return mod.resolve(ctx.cwd ?? ctx.root, dir, everything ? '.' : 'glob-match')
  }
  return mod.resolve(ctx.cwd ?? ctx.root, p)
}

type PathKind = 'delete' | 'move' | 'write'

const OUTSIDE: Record<PathKind, string> = { delete: RISK.deleteOutside, move: RISK.moveOutside, write: RISK.writeOutside }

interface Target {
  abs: string
  kind: PathKind
  recursive: boolean
}

function pathReason(abs: string, kind: PathKind, recursive: boolean, ctx: RiskContext): string | null {
  const win = platformOf(ctx) === 'win32'
  const mod = modOf(platformOf(ctx))
  const root = mod.resolve(ctx.root)
  if (kind === 'delete' && recursive) {
    const fsRoot = mod.parse(abs).root
    const broad = same(mod, abs, fsRoot, win) || (!!ctx.home && same(mod, abs, ctx.home, win)) || (within(mod, abs, root, win) && !same(mod, abs, root, win))
    if (broad) return RISK.deleteBroad(abs)
    if (same(mod, abs, root, win)) return RISK.deleteFolder
  }
  if (within(mod, root, abs, win)) return null
  if (kind === 'write' && !win && (within(mod, '/tmp', abs, false) || within(mod, '/var/tmp', abs, false)) && !same(mod, abs, '/tmp', false)) return null
  return OUTSIDE[kind]
}

export function pathRisk(root: string, path: string, kind: PathKind = 'write', opts: { platform?: 'win32' | 'posix'; home?: string; recursive?: boolean } = {}): string | null {
  const ctx: RiskContext = { root, shell: 'bash', platform: opts.platform, home: opts.home }
  const abs = resolveArg(path, ctx)
  if (abs === 'provider') return null
  if (abs === null) return OUTSIDE[kind]
  return pathReason(abs, kind, !!opts.recursive, ctx)
}

async function real(abs: string): Promise<string> {
  let probe = abs
  const rest: string[] = []
  while (!existsSync(probe)) {
    const parent = posixOrWin(abs).dirname(probe)
    if (parent === probe) return abs
    rest.unshift(posixOrWin(abs).basename(probe))
    probe = parent
  }
  return posixOrWin(abs).join(await realpath(probe).catch(() => probe), ...rest)
}

const posixOrWin = (p: string): PathMod => (/^[a-z]:[\\/]|^\\\\/i.test(p) ? win32 : posix)

export async function pathRiskResolved(root: string, path: string, kind: PathKind = 'write', opts: { platform?: 'win32' | 'posix'; home?: string; recursive?: boolean } = {}): Promise<string | null> {
  const lexical = pathRisk(root, path, kind, opts)
  if (lexical) return lexical
  const rootReal = await real(root)
  const abs = resolveArg(path, { root, shell: 'bash', platform: opts.platform, home: opts.home })
  if (typeof abs !== 'string') return null
  return pathReason(await real(abs), kind, !!opts.recursive, { root: rootReal, shell: 'bash', platform: opts.platform, home: opts.home })
}

interface Segment {
  words: string[]
  redirects: string[]
  piped: boolean
  text: string
}

export function parseCommand(command: string, shell: 'bash' | 'powershell'): Segment[] {
  const out: Segment[] = []
  let words: string[] = []
  let redirects: string[] = []
  let word = ''
  let quoted = false
  let piped = false
  let redirectNext = false
  let from = 0
  const flushWord = () => {
    if (word || quoted) {
      if (redirectNext) redirects.push(word)
      else words.push(word)
      redirectNext = false
    }
    word = ''
    quoted = false
  }
  const flushSeg = (nextPiped: boolean, at: number) => {
    flushWord()
    if (words.length || redirects.length) out.push({ words, redirects, piped, text: command.slice(from, at).replace(/^[\s;&|()]+/, '').trim() })
    from = at
    words = []
    redirects = []
    redirectNext = false
    piped = nextPiped
  }
  const esc = shell === 'powershell' ? '`' : '\\'
  for (let i = 0; i < command.length; i++) {
    const c = command[i]
    if (c === "'") {
      const end = command.indexOf("'", i + 1)
      word += command.slice(i + 1, end < 0 ? undefined : end)
      quoted = true
      i = end < 0 ? command.length : end
      continue
    }
    if (c === '"') {
      let j = i + 1
      while (j < command.length && command[j] !== '"') {
        if (command[j] === esc && j + 1 < command.length) {
          word += command[j + 1]
          j += 2
          continue
        }
        word += command[j++]
      }
      quoted = true
      i = j
      continue
    }
    if (c === esc && shell === 'bash' && i + 1 < command.length) {
      word += command[++i]
      continue
    }
    if (c === '\n' || c === ';') {
      flushSeg(false, i)
      continue
    }
    if (c === '|') {
      if (command[i + 1] === '|') {
        flushSeg(false, i)
        i++
      } else flushSeg(true, i)
      continue
    }
    if (c === '&') {
      if (command[i + 1] === '&') {
        flushSeg(false, i)
        i++
        continue
      }
      if (shell === 'powershell' && !word) continue
      flushSeg(false, i)
      continue
    }
    if (c === '>') {
      if (/^[0-9*]$/.test(word)) word = ''
      flushWord()
      if (command[i + 1] === '>') i++
      if (command[i + 1] === '&') {
        i++
        while (i + 1 < command.length && /[0-9-]/.test(command[i + 1])) i++
        continue
      }
      redirectNext = true
      continue
    }
    if (c === '<' && shell === 'bash' && command[i + 1] === '(') {
      flushSeg(false, i)
      i++
      continue
    }
    if (/\s/.test(c)) {
      flushWord()
      continue
    }
    if ((c === '(' || c === ')') && !word) {
      flushSeg(false, i)
      continue
    }
    if (c === ')') {
      flushSeg(false, i)
      continue
    }
    word += c
  }
  flushSeg(false, command.length)
  return out
}

const prog = (w: string) =>
  w
    .split(/[\\/]/)
    .pop()!
    .toLowerCase()
    .replace(/\.(exe|cmd|bat|ps1)$/, '')

const isUrl = (w: string) => /^(https?|ftp):\/\//i.test(w)
const LOCAL_HOST = /^(https?:\/\/)?(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|::1|host\.docker\.internal)([:/]|$)/i
const remoteUrl = (w: string) => (isUrl(w) || /^www\./i.test(w) || /^[\w-]+(\.[\w-]+)*\.(com|org|net|io|dev|co|app|ai|gov|edu|xyz|me|info|cloud)(:\d+)?(\/|$)/i.test(w)) && !LOCAL_HOST.test(w)

const DELETE = new Set(['rm', 'rmdir', 'unlink', 'shred', 'srm', 'trash', 'trash-put', 'remove-item', 'ri', 'del', 'erase', 'rd'])
const MOVE = new Set(['mv', 'move-item', 'mi', 'move', 'ren', 'rename', 'rename-item', 'rni'])
const COPY = new Set(['cp', 'copy-item', 'cpi', 'copy', 'xcopy', 'robocopy', 'rsync', 'scp'])
const WRITE = new Set(['touch', 'mkdir', 'md', 'new-item', 'ni', 'set-content', 'sc', 'add-content', 'ac', 'out-file', 'tee', 'tee-object', 'clear-content', 'clc', 'ln', 'chmod', 'chown', 'chgrp', 'truncate', 'set-acl', 'icacls', 'takeown', 'attrib'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'python', 'python3', 'py', 'node', 'perl', 'ruby', 'pwsh', 'powershell', 'cmd', 'iex', 'invoke-expression'])
const DOWNLOAD = new Set(['curl', 'wget', 'invoke-webrequest', 'iwr', 'invoke-restmethod', 'irm', 'start-bitstransfer', 'aria2c', 'http', 'xh'])
const ELEVATE = new Set(['sudo', 'doas', 'su', 'pkexec', 'runas', 'gsudo'])
const SHUTDOWN = new Set(['shutdown', 'reboot', 'poweroff', 'halt', 'restart-computer', 'stop-computer'])
const DISK = new Set(['fdisk', 'sfdisk', 'gdisk', 'cfdisk', 'parted', 'diskpart', 'wipefs', 'format-volume', 'clear-disk', 'initialize-disk', 'new-partition', 'remove-partition', 'resize-partition', 'set-disk', 'set-partition', 'diskutil', 'mkswap'])
const SYS_PKG = new Set(['apt', 'apt-get', 'aptitude', 'dnf', 'yum', 'zypper', 'brew', 'port', 'snap', 'flatpak', 'winget', 'choco', 'scoop', 'pipx', 'conda', 'mamba', 'gem'])
const SYSTEM = new Set(['setx', 'regedit', 'set-executionpolicy', 'bcdedit', 'netsh', 'new-service', 'set-service', 'remove-service', 'launchctl', 'chsh', 'update-alternatives', 'set-mppreference', 'add-mppreference', 'new-netfirewallrule', 'set-netfirewallprofile', 'set-netfirewallrule', 'ufw', 'iptables', 'sysctl', 'visudo', 'usermod', 'useradd', 'userdel', 'passwd', 'net'])
const PATH_PARAMS = new Set(['-path', '-literalpath', '-lp', '-pspath', '-destination', '-filepath', '-target', '-name', '-newname'])
const VALUE_PARAMS = new Set(['-erroraction', '-ea', '-filter', '-include', '-exclude', '-value', '-encoding', '-itemtype', '-type', '-credential', '-stream', '-verb', '-argumentlist', '-workingdirectory', '-propertytype', '-scope', '-depth', '-outvariable', '-warningaction', '-informationaction', '-inputobject', '-delimiter', '-width'])

interface Args {
  flags: string[]
  paths: string[]
}

function splitArgs(words: string[], ctx: RiskContext): Args {
  const flags: string[] = []
  const paths: string[] = []
  const ps = ctx.shell === 'powershell'
  const win = platformOf(ctx) === 'win32'
  let rest = false
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    if (rest) {
      paths.push(w)
      continue
    }
    if (w === '--') {
      rest = true
      continue
    }
    if (ps && /^-[a-z]/i.test(w)) {
      const name = w.toLowerCase().replace(/:.*$/, '')
      flags.push(name)
      const inline = w.includes(':') ? w.slice(w.indexOf(':') + 1) : null
      if (PATH_PARAMS.has(name)) {
        if (inline) paths.push(inline)
        else if (i + 1 < words.length) paths.push(words[++i])
      } else if (VALUE_PARAMS.has(name) && !inline) i++
      continue
    }
    if (!ps && w.startsWith('-') && w.length > 1) {
      flags.push(w)
      continue
    }
    if (win && /^\/[a-z?]{1,2}(:\S*)?$/i.test(w)) {
      flags.push(w.toLowerCase())
      continue
    }
    paths.push(w)
  }
  return { flags, paths }
}

const recursiveFlag = (flags: string[], ps: boolean) =>
  flags.some((f) => (ps ? /^-r/i.test(f) : /^-[a-z]*r/i.test(f) || f === '--recursive') || /^\/s$/i.test(f))

function* pathsReasons(paths: string[], kind: PathKind, recursive: boolean, ctx: RiskContext, targets: Target[]): Generator<string> {
  for (const raw of paths) {
    if (NULL_TARGETS.test(raw)) continue
    const abs = resolveArg(raw, ctx)
    if (abs === 'provider') continue
    const why = abs === null ? OUTSIDE[kind] : pathReason(abs, kind, recursive, ctx)
    if (why) yield why
    else if (abs !== null) targets.push({ abs, kind, recursive })
  }
}

function gitArgs(words: string[]): string[] {
  let i = 1
  while (i < words.length && words[i].startsWith('-')) i += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(words[i]) ? 2 : 1
  return words.slice(i)
}

function gitReason(words: string[], commits = false): string | null {
  const [sub, ...rest] = gitArgs(words)
  const lower = rest.map((w) => w.toLowerCase())
  switch (sub?.toLowerCase()) {
    case 'commit':
    case 'cherry-pick':
    case 'revert':
      return commits && !lower.includes('--no-commit') && !lower.includes('-n') ? RISK.commit : null
    case 'push':
      return lower.some((w) => /^(-f|--force|--force-with-lease(=.*)?|--force-if-includes|--mirror|--delete|-d)$/.test(w) || /^-[a-z]*f[a-z]*$/.test(w) || w.startsWith('+') || /^:[^\s]/.test(w)) ? RISK.forcePush : RISK.push
    case 'reset':
      return lower.includes('--hard') || lower.includes('--merge') || lower.includes('--keep') ? RISK.resetHard : null
    case 'clean':
      return lower.some((w) => w === '--force' || /^-[a-z]*f/.test(w)) ? RISK.clean : null
    case 'checkout':
      return lower.some((w) => w === '--' || w === '.' || w === '-f' || w === '--force') ? RISK.discard : null
    case 'restore':
      return lower.includes('--staged') && !lower.includes('--worktree') && !lower.includes('-w') ? null : RISK.discard
    case 'stash':
      return lower[0] === 'drop' || lower[0] === 'clear' ? RISK.discard : null
    case 'config':
      return lower.some((w) => w === '--global' || w === '--system') ? RISK.gitGlobal : null
    default:
      return null
  }
}

const NODE_PM = new Set(['npm', 'pnpm', 'yarn', 'bun', 'cnpm'])
const NODE_INSTALL = new Set(['install', 'i', 'in', 'ins', 'inst', 'add', 'isntall'])

function installReason(p: string, words: string[], ctx: RiskContext): string | null {
  const { flags, paths } = splitArgs(words.slice(1), { ...ctx, shell: 'bash' })
  const sub = paths[0]?.toLowerCase()
  const global = flags.some((f) => f === '-g' || f === '--global' || f === '--location=global')
  if (NODE_PM.has(p)) {
    if (p === 'yarn' && sub === 'global' && paths[1]?.toLowerCase() === 'add') return RISK.installGlobal
    if (sub === 'config' && paths[1]?.toLowerCase() === 'set') return RISK.system
    if (p === 'npm' && sub === 'set') return RISK.system
    if (!sub || !NODE_INSTALL.has(sub)) return null
    if (global) return RISK.installGlobal
    return paths.length > 1 ? RISK.install : null
  }
  if (p === 'pip' || p === 'pip3') return sub === 'install' ? RISK.install : sub === 'config' && paths[1] === 'set' ? RISK.system : null
  if (p === 'python' || p === 'python3' || p === 'py') {
    const m = words.indexOf('-m')
    return m >= 0 && /^pip3?$/.test(words[m + 1] ?? '') && words[m + 2] === 'install' ? RISK.install : null
  }
  if (p === 'uv') return (sub === 'pip' && paths[1] === 'install') || sub === 'add' || (sub === 'tool' && paths[1] === 'install') ? RISK.install : null
  if (p === 'poetry') return sub === 'add' ? RISK.install : null
  if (p === 'cargo') return sub === 'install' ? RISK.install : null
  if (p === 'go') return sub === 'install' || sub === 'get' ? RISK.install : null
  if (p === 'composer') return sub === 'require' || (sub === 'global' && paths[1] === 'require') ? RISK.install : null
  if (p === 'dotnet') return (sub === 'tool' && paths[1] === 'install') || (sub === 'add' && paths[2] === 'package') ? RISK.install : null
  if (p === 'apk') return sub === 'add' ? RISK.install : null
  if (p === 'pacman') return flags.some((f) => /^-S/.test(f)) ? RISK.install : null
  if (p === 'install-module' || p === 'install-package' || p === 'install-script') return RISK.install
  if (SYS_PKG.has(p)) return sub === 'install' || sub === 'reinstall' || sub === 'upgrade' || (p === 'snap' && sub === 'refresh') ? RISK.install : null
  return null
}

const INNER: Record<string, { flag: RegExp; shell: 'bash' | 'powershell' }> = {
  bash: { flag: /^-[a-z]*c$/i, shell: 'bash' },
  sh: { flag: /^-[a-z]*c$/i, shell: 'bash' },
  zsh: { flag: /^-[a-z]*c$/i, shell: 'bash' },
  dash: { flag: /^-[a-z]*c$/i, shell: 'bash' },
  cmd: { flag: /^\/[ck]$/i, shell: 'powershell' },
  powershell: { flag: /^-(c|command|encodedcommand|e|ec)$/i, shell: 'powershell' },
  pwsh: { flag: /^-(c|command|encodedcommand|e|ec)$/i, shell: 'powershell' }
}

interface Found {
  reasons: RiskReason[]
  targets: (Target & { part: string })[]
}

const CD = new Set(['cd', 'chdir', 'set-location', 'sl', 'pushd', 'push-location'])
const BLOCK_WORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{'])
const MAX_DEPTH = 4

function closingParen(text: string, from: number): number {
  let depth = 1
  for (let i = from; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') i++
    else if (c === "'") {
      const end = text.indexOf("'", i + 1)
      if (end < 0) return text.length
      i = end
    } else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
  }
  return text.length
}

const QUOTED_DOCUMENT = /(\bcat[ \t]+<<-?[ \t]*(['"])(\w+)\2)[ \t]*\n[\s\S]*?\n[ \t]*\3(?=[\s)]|$)/g

export function substitutions(command: string, shell: 'bash' | 'powershell'): string[] {
  const text = shell === 'bash' ? command.replace(QUOTED_DOCUMENT, '$1') : command
  const out: string[] = []
  let double = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === (shell === 'bash' ? '\\' : '`')) {
      i++
      continue
    }
    if (c === '"') double = !double
    else if (c === "'" && !double) {
      const end = text.indexOf("'", i + 1)
      if (end < 0) break
      i = end
    } else if (c === '`' && shell === 'bash') {
      const end = text.indexOf('`', i + 1)
      out.push(text.slice(i + 1, end < 0 ? undefined : end))
      if (end < 0) break
      i = end
    } else if (text[i + 1] === '(' && (c === '$' || (shell === 'bash' && !double && (c === '<' || c === '>')))) {
      const end = closingParen(text, i + 2)
      out.push(text.slice(i + 2, end))
      i = end
    }
  }
  return out.filter((t) => t.trim())
}

function analyze(command: string, ctx: RiskContext, depth = 0): Found {
  const reasons: RiskReason[] = []
  const targets: Found['targets'] = []
  const text = command.toLowerCase()
  const segments = parseCommand(command, ctx.shell)
  const webClient = /\b(downloadstring|downloadfile|net\.webclient)\b/.test(text) || /certutil(\.exe)?\s+.*-urlcache/.test(text)
  const fetcher = /(^|[\s(|;&$"'])(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)(\.exe)?\s/.test(text)
  const remote = webClient || (fetcher && command.split(/[\s"'()|;&]+/).some(remoteUrl))
  const interpreter = (words: string[]) => SHELLS.has(prog(words.find((w) => !ELEVATE.has(prog(w)) && !w.startsWith('-')) ?? ''))
  const interpreted = segments.some((s, i) => i > 0 && s.piped && interpreter(s.words)) || /\b(iex|invoke-expression)\b/.test(text) || /<\(\s*(curl|wget)/.test(text) || /\$\(\s*(curl|wget|irm|iwr)/.test(text)
  const whole = command.trim()
  if (remote && interpreted) reasons.push({ why: RISK.runDownload, part: whole })
  let cur = ctx
  for (const seg of segments) {
    const found: Target[] = []
    for (const why of segmentReasons(seg, cur, found, depth)) reasons.push({ why, part: seg.text })
    targets.push(...found.map((t) => ({ ...t, part: seg.text })))
    const words = plainWords(seg.words, ctx.shell === 'powershell')
    if (words[0] && CD.has(prog(words[0]))) {
      const arg = words.slice(1).find((w) => !w.startsWith('-'))
      const to = arg === undefined ? (ctx.home ?? null) : arg === '-' ? null : resolveArg(arg, cur)
      cur = typeof to === 'string' && to !== 'provider' ? { ...cur, cwd: to, unknownCwd: false } : { ...cur, unknownCwd: true }
    }
  }
  if (/\[(system\.)?environment\]::setenvironmentvariable\(.*(machine|user)/.test(text)) reasons.push({ why: RISK.system, part: whole })
  if (webClient) reasons.push({ why: RISK.download, part: whole })
  if (depth < MAX_DEPTH) {
    for (const inner of substitutions(command, ctx.shell)) {
      const found = analyze(inner, { ...cur, unknownCwd: cur.unknownCwd || cur.cwd !== ctx.cwd }, depth + 1)
      reasons.push(...found.reasons)
      targets.push(...found.targets)
    }
  }
  const runs = reasons.some((r) => r.why === RISK.runDownload)
  return { reasons: runs ? reasons.filter((r) => r.why !== RISK.download) : reasons, targets }
}

function plainWords(words: string[], ps: boolean): string[] {
  let i = 0
  while (i < words.length && (words[i] === '{' || (!ps && (BLOCK_WORDS.has(words[i]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]))))) i++
  return words.slice(i)
}

function* inside(command: string, ctx: RiskContext, targets: Target[], depth: number): Generator<string> {
  if (depth >= MAX_DEPTH) return
  const found = analyze(command, ctx, depth + 1)
  targets.push(...found.targets)
  for (const r of found.reasons) yield r.why
}

const ELEVATE_VALUE = /^-(u|g|h|p|C|D|R|T|U|r|t)$/

function elevatedWords(words: string[]): string[] {
  let i = 1
  while (i < words.length && (/^[-/]/.test(words[i]) || /^[A-Za-z_]\w*=/.test(words[i]))) i += ELEVATE_VALUE.test(words[i]) ? 2 : 1
  return words.slice(i)
}

function* segmentReasons(seg: Segment, ctx: RiskContext, targets: Target[], depth: number): Generator<string> {
  const ps = ctx.shell === 'powershell'
  yield* pathsReasons(seg.redirects, 'write', false, ctx, targets)
  let words = plainWords(seg.words, ps)
  if (!words.length) return
  let p = prog(words[0])
  if (ELEVATE.has(p)) {
    yield RISK.elevated
    const at = p === 'su' ? words.indexOf('-c') : -1
    if (at > 0) yield* inside(words.slice(at + 1).join(' '), ctx, targets, depth)
    else yield* segmentReasons({ ...seg, words: elevatedWords(words), redirects: [] }, ctx, targets, depth)
    return
  }
  while (['env', 'nohup', 'time', 'command', 'exec', 'nice', 'timeout', 'xargs', 'stdbuf', 'npx', 'call'].includes(p) && words.length > 1) {
    let i = 1
    while (i < words.length && (words[i].startsWith('-') || /^\d+[smhd]?$/.test(words[i]) || /^[A-Za-z_]\w*=/.test(words[i]))) i++
    if (p === 'xargs' && i < words.length && (DELETE.has(prog(words[i])) || MOVE.has(prog(words[i])))) {
      yield RISK.deleteOutside
      return
    }
    if (p === 'npx') {
      const why = i < words.length ? publishReason(prog(words[i]), words.slice(i)) : null
      if (why) yield why
      return
    }
    words = words.slice(i)
    if (!words.length) return
    p = prog(words[0])
    if (ELEVATE.has(p)) {
      yield* segmentReasons({ ...seg, words, redirects: [] }, ctx, targets, depth)
      return
    }
  }
  const lower = words.map((w) => w.toLowerCase())

  const inner = INNER[p]
  if (inner) {
    const at = lower.findIndex((w, i) => i > 0 && inner.flag.test(w))
    if (at > 0 && at + 1 < words.length) {
      yield* inside(words.slice(at + 1).join(' '), { ...ctx, shell: inner.shell }, targets, depth)
      return
    }
  }
  if (p === 'iex' || p === 'invoke-expression' || (!ps && p === 'eval')) {
    yield* inside(words.slice(1).join(' '), ctx, targets, depth)
    return
  }
  if (!ps && p === 'trap' && words.length > 2) {
    yield* inside(words[1], ctx, targets, depth)
    return
  }
  if (!ps && p === 'find') {
    const until = words.findIndex((w, i) => i > 0 && w.startsWith('-'))
    const roots = words.slice(1, until < 0 ? undefined : until)
    const from = roots.length ? roots : ['.']
    if (lower.includes('-delete')) yield* pathsReasons(from, 'delete', false, ctx, targets)
    for (const [i, w] of lower.entries()) {
      if (!/^-(exec|execdir|ok|okdir)$/.test(w)) continue
      const end = words.findIndex((x, j) => j > i && (x === ';' || x === '+'))
      const run = words.slice(i + 1, end < 0 ? undefined : end)
      yield* segmentReasons({ ...seg, words: run.flatMap((x) => (x === '{}' ? from : [x])), redirects: [] }, ctx, targets, depth)
    }
    return
  }

  if (p === 'start-process' || p === 'saps' || (p === 'start' && ps)) {
    const verb = lower.indexOf('-verb')
    if (verb >= 0 && lower[verb + 1] === 'runas') {
      yield RISK.elevated
      return
    }
    if (lower.some((w) => w === '-verb:runas')) {
      yield RISK.elevated
      return
    }
  }
  if (SHUTDOWN.has(p)) {
    yield RISK.shutdown
    return
  }
  if (p === 'systemctl' && /^(reboot|poweroff|halt|suspend|hibernate|kexec)$/.test(lower[1] ?? '')) {
    yield RISK.shutdown
    return
  }
  if (p === 'init' && /^[06]$/.test(lower[1] ?? '')) {
    yield RISK.shutdown
    return
  }
  if (p === 'systemctl' && /^(enable|disable|mask|unmask|stop|start|restart|daemon-reload|set-default)$/.test(lower[1] ?? '')) {
    yield RISK.system
    return
  }
  if (DISK.has(p) || p.startsWith('mkfs')) {
    yield RISK.disk
    return
  }
  if (p === 'format' && words.slice(1).some((w) => /^[a-z]:\\?$/i.test(w))) {
    yield RISK.disk
    return
  }
  if (p === 'dd') {
    const of = words.find((w) => w.toLowerCase().startsWith('of='))
    if (of && /^of=\/dev\//i.test(of) && !NULL_TARGETS.test(of.slice(3))) {
      yield RISK.disk
      return
    }
    if (of) yield* pathsReasons([of.slice(3)], 'write', false, ctx, targets)
    return
  }
  if (p === 'reg' && /^(add|delete|import|copy|restore|load|unload)$/.test(lower[1] ?? '')) {
    yield RISK.registry
    return
  }
  if (/-itemproperty$|^(sp|rp)$/.test(p) || ['set-item', 'si', 'new-item', 'ni', 'remove-item', 'ri', 'rm', 'del', 'rd', 'rmdir', 'erase'].includes(p)) {
    if (words.slice(1).some((w) => /^(hklm|hkcu|hkcr|hku|hkcc):|^registry::/i.test(w))) {
      yield RISK.registry
      return
    }
  }
  if (SYSTEM.has(p)) {
    if (p === 'net' && !/^(user|localgroup|share|use|start|stop)$/.test(lower[1] ?? '')) return
    yield RISK.system
    return
  }
  if (p === 'crontab' && words.length > 1 && !lower.includes('-l')) {
    yield RISK.system
    return
  }
  if (p === 'defaults' && lower[1] === 'write') {
    yield RISK.system
    return
  }
  if (p === 'git') {
    const why = gitReason(words, ctx.commits)
    if (why) yield why
    return
  }
  const publish = publishReason(p, words)
  if (publish) {
    yield publish
    return
  }
  const install = installReason(p, words, ctx)
  if (install) {
    yield install
    return
  }
  if (DOWNLOAD.has(p) || p === 'certutil') {
    const saveTo = p === 'curl' ? /^(-[a-zA-Z]*o|--output)$/ : p === 'wget' ? /^(-[a-zA-Z]*O|--output-document|-P|--directory-prefix)$/ : null
    if (saveTo) yield* pathsReasons(words.filter((w, i) => i > 0 && w !== '-' && saveTo.test(words[i - 1])), 'write', false, ctx, targets)
    if (words.slice(1).some(remoteUrl)) {
      yield RISK.download
      return
    }
    if (p === 'certutil' && lower.includes('-urlcache')) {
      yield RISK.download
      return
    }
    if (p !== 'curl' && p !== 'wget' && words.slice(1).some((w) => /^\$/.test(w))) {
      yield RISK.download
      return
    }
  }

  const { flags, paths } = splitArgs(words.slice(1), ctx)
  if (DELETE.has(p)) return yield* pathsReasons(paths, 'delete', recursiveFlag(flags, ps), ctx, targets)
  if (MOVE.has(p)) return yield* pathsReasons(paths, 'move', false, ctx, targets)
  if (COPY.has(p)) {
    const named = ps ? lower.findIndex((w) => w === '-destination') : -1
    const dest = named >= 0 && named + 1 < words.length ? [words[named + 1]] : p === 'robocopy' ? paths.slice(1, 2) : paths.slice(-1)
    return yield* pathsReasons(dest, 'write', false, ctx, targets)
  }
  if (WRITE.has(p)) {
    const files = ['chmod', 'chown', 'chgrp'].includes(p) ? paths.slice(1) : ['ln'].includes(p) ? paths.slice(-1) : paths
    return yield* pathsReasons(files, 'write', false, ctx, targets)
  }
  if ((p === 'sed' || p === 'perl') && flags.some((f) => /^-[a-z]*i/.test(f) || f.startsWith('--in-place'))) {
    const hasScriptFlag = lower.includes('-e')
    return yield* pathsReasons(hasScriptFlag ? paths : paths.slice(1), 'write', false, ctx, targets)
  }
}

function reasonsOf(found: Found): RiskReason[] {
  const seen = new Set<string>()
  return found.reasons.filter((r) => {
    const key = `${riskId(r.why)}\n${r.part}`
    return !seen.has(key) && !!seen.add(key)
  })
}

const SAVES = new Set<string>([RISK.commit, RISK.push, RISK.forcePush, RISK.github])

export function savesToGit(command: string, ctx: RiskContext): boolean {
  if (/\bgit\s+init\b/.test(command)) return false
  return analyze(command, { ...ctx, commits: true }).reasons.some((r) => SAVES.has(r.why))
}

export function commandRisk(command: string, ctx: RiskContext): string | null {
  return analyze(command, ctx).reasons[0]?.why ?? null
}

export function commandRisks(command: string, ctx: RiskContext): ApprovalRisk[] {
  return describeRisks(reasonsOf(analyze(command, ctx)))
}

async function resolvedReasons(command: string, ctx: RiskContext): Promise<RiskReason[]> {
  const found = analyze(command, ctx)
  if (found.targets.length) {
    const rootReal = await real(modOf(platformOf(ctx)).resolve(ctx.root))
    for (const t of found.targets) {
      const why = pathReason(await real(t.abs), t.kind, t.recursive, { ...ctx, root: rootReal })
      if (why) found.reasons.push({ why, part: t.part })
    }
  }
  return reasonsOf(found)
}

export async function commandRiskResolved(command: string, ctx: RiskContext): Promise<string | null> {
  return (await resolvedReasons(command, ctx))[0]?.why ?? null
}

export interface CommandRisks {
  text: string | null
  risks: ApprovalRisk[]
}

export async function commandRisksResolved(command: string, ctx: RiskContext): Promise<CommandRisks> {
  const reasons = await resolvedReasons(command, ctx)
  return { text: reasons[0]?.why ?? null, risks: describeRisks(reasons) }
}
