import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename } from 'node:path'
import type { IPty, IWindowsPtyForkOptions } from '@lydell/node-pty'
import type { ContainerSettings, TerminalInfo } from '@shared/types'
import { newId, type Ctx } from '../core/context'
import type { ContainerService } from '../agent/containers'

const SCROLLBACK = 256 * 1024
const FLUSH_MS = 24

export type Pty = Pick<IPty, 'onData' | 'onExit' | 'write' | 'resize' | 'kill'>

export type PtySpawn = (file: string, args: string[], options: IWindowsPtyForkOptions) => Pty | Promise<Pty>

const nodePty: PtySpawn = async (file, args, options) => (await import('@lydell/node-pty')).spawn(file, args, options)

interface Term {
  info: TerminalInfo
  n?: number
  pty: Pty | null
  chunks: string[]
  bytes: number
  pendingOut: string
  flushTimer: ReturnType<typeof setTimeout> | null
  stop?: () => void
}

function appendChunk(term: Term, data: string): void {
  if (!data) return
  if (data.length >= SCROLLBACK) {
    term.chunks = [data.slice(-SCROLLBACK)]
    term.bytes = term.chunks[0].length
    return
  }
  term.chunks.push(data)
  term.bytes += data.length
  while (term.bytes > SCROLLBACK && term.chunks.length > 1) {
    const excess = term.bytes - SCROLLBACK
    const head = term.chunks[0]
    if (head.length <= excess) {
      term.chunks.shift()
      term.bytes -= head.length
    } else {
      term.chunks[0] = head.slice(excess)
      term.bytes -= excess
    }
  }
}

export interface TerminalSink {
  data(text: string): void
  exit(code: number | null): void
}

export interface TerminalTarget {
  sessionId: string
  folder: string | null
  container: ContainerSettings | null
}

let shellCache: { file: string; args: string[] } | null = null

function hostShell(): { file: string; args: string[] } {
  if (shellCache) return shellCache
  if (process.platform === 'win32') {
    let pwsh = false
    try {
      execFileSync('where', ['pwsh.exe'], { stdio: 'ignore', windowsHide: true })
      pwsh = true
    } catch {
      pwsh = false
    }
    shellCache = { file: pwsh ? 'pwsh.exe' : 'powershell.exe', args: ['-NoLogo'] }
  } else {
    const sh = process.env.SHELL && existsSync(process.env.SHELL) ? process.env.SHELL : existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/bash'
    shellCache = { file: sh, args: ['-l'] }
  }
  return shellCache
}

export class TerminalService {
  private terms = new Map<string, Term>()

  constructor(
    private ctx: Ctx,
    private containers?: ContainerService,
    private spawn: PtySpawn = nodePty
  ) {}

  list(sessionId: string): TerminalInfo[] {
    return [...this.terms.values()].filter((t) => t.info.sessionId === sessionId).map((t) => t.info)
  }

  async create(target: TerminalTarget, size: { cols: number; rows: number }): Promise<TerminalInfo> {
    const used = new Set([...this.terms.values()].filter((t) => t.info.sessionId === target.sessionId && t.n).map((t) => t.n))
    let n = 1
    while (used.has(n)) n++
    const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Cloth' } as Record<string, string>
    const cols = Math.max(20, Math.min(500, Math.floor(size.cols) || 80))
    const rows = Math.max(5, Math.min(200, Math.floor(size.rows) || 24))
    let file: string
    let args: string[]
    let cwd: string
    let title: string
    if (target.container) {
      if (!this.containers) throw new Error('Containers are not available')
      await this.containers.prepare(target.sessionId, target.folder)
      await this.containers.ensureRunning(target.sessionId, target.container)
      file = this.containers.cliBin()
      args = ['exec', '-it', '-w', '/workspace', '-e', 'TERM=xterm-256color', this.containers.containerName(target.sessionId), 'sh', '-c', 'command -v bash >/dev/null && exec bash || exec sh']
      cwd = homedir()
      title = `container ${n}`
    } else {
      const shell = hostShell()
      file = shell.file
      args = shell.args
      cwd = target.folder && existsSync(target.folder) ? target.folder : homedir()
      title = `${basename(shell.file).replace(/\.exe$/i, '')} ${n}`
    }
    const proc = await this.spawn(file, args, { name: 'xterm-256color', cols, rows, cwd, env, useConpty: true })
    const info: TerminalInfo = { id: newId('term_'), sessionId: target.sessionId, title, cwd: target.container ? '/workspace' : cwd, container: !!target.container, running: true, exitCode: null }
    const term: Term = { info, pty: proc, chunks: [], bytes: 0, pendingOut: '', flushTimer: null, n }
    this.terms.set(info.id, term)
    proc.onData((data) => {
      appendChunk(term, data)
      this.enqueueOut(term, data)
      if (info.container) this.containers?.keepAlive(info.sessionId)
    })
    proc.onExit(({ exitCode }) => {
      this.flushOut(term)
      info.running = false
      info.exitCode = exitCode
      this.ctx.emit('terminal', { type: 'exit', id: info.id, code: exitCode })
    })
    this.ctx.emit('terminal', { type: 'opened', terminal: info })
    return info
  }

  attach(input: { sessionId: string; command: string; cwd: string; container: boolean; stop(): void }): TerminalSink {
    const first = input.command.split('\n')[0].trim()
    const title = first.length > 28 ? `${first.slice(0, 27)}…` : first
    const info: TerminalInfo = { id: newId('term_'), sessionId: input.sessionId, title, cwd: input.cwd, container: input.container, running: true, exitCode: null, background: true, command: input.command }
    const term: Term = { info, pty: null, chunks: [], bytes: 0, pendingOut: '', flushTimer: null, stop: input.stop }
    this.terms.set(info.id, term)
    const push = (text: string) => {
      const data = text.replace(/\r?\n/g, '\r\n')
      appendChunk(term, data)
      if (this.terms.has(info.id)) this.enqueueOut(term, data)
    }
    this.ctx.emit('terminal', { type: 'opened', terminal: info })
    push(`\x1b[90mRunning in the background${input.cwd && input.cwd !== '.' ? ` in ${input.cwd}` : ''}:\x1b[0m\n\x1b[1m$ ${input.command}\x1b[0m\n`)
    return {
      data: push,
      exit: (code) => {
        if (!info.running) return
        this.flushOut(term)
        info.running = false
        info.exitCode = code
        if (this.terms.has(info.id)) this.ctx.emit('terminal', { type: 'exit', id: info.id, code })
      }
    }
  }

  private enqueueOut(term: Term, data: string): void {
    term.pendingOut += data
    if (term.pendingOut.length >= 64 * 1024) {
      this.flushOut(term)
      return
    }
    if (!term.flushTimer) {
      term.flushTimer = setTimeout(() => this.flushOut(term), FLUSH_MS)
      term.flushTimer.unref?.()
    }
  }

  private flushOut(term: Term): void {
    if (term.flushTimer) {
      clearTimeout(term.flushTimer)
      term.flushTimer = null
    }
    if (!term.pendingOut) return
    const data = term.pendingOut
    term.pendingOut = ''
    if (this.terms.has(term.info.id)) this.ctx.emit('terminal', { type: 'data', id: term.info.id, data })
  }

  stop(id: string): void {
    const t = this.terms.get(id)
    if (t?.info.running) t.stop?.()
  }

  buffer(id: string): string {
    const t = this.terms.get(id)
    if (!t || !t.chunks.length) return ''
    if (t.chunks.length > 1) t.chunks = [t.chunks.join('')]
    return t.chunks[0]
  }

  write(id: string, data: string): void {
    const t = this.terms.get(id)
    if (t?.info.running) t.pty?.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const t = this.terms.get(id)
    if (!t?.info.running || !t.pty) return
    try {
      t.pty.resize(Math.max(20, Math.min(500, Math.floor(cols))), Math.max(5, Math.min(200, Math.floor(rows))))
    } catch {} // lint-allow errors/no-swallow: a terminal that just exited cannot be resized, and there is nothing left to resize
  }

  kill(id: string): void {
    const t = this.terms.get(id)
    if (!t) return
    if (t.flushTimer) clearTimeout(t.flushTimer)
    t.flushTimer = null
    t.pendingOut = ''
    this.terms.delete(id)
    if (t.info.running) {
      try {
        if (t.pty) t.pty.kill()
        else t.stop?.()
      } catch {} // lint-allow errors/no-swallow: the shell may already have exited
    }
    this.ctx.emit('terminal', { type: 'closed', id, sessionId: t.info.sessionId })
  }

  killSession(sessionId: string): void {
    for (const t of this.list(sessionId)) this.kill(t.id)
  }

  killAll(): void {
    for (const id of [...this.terms.keys()]) this.kill(id)
  }
}
