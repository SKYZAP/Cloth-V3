import { AsyncLocalStorage } from 'node:async_hooks'
import type { SentEntry, SentFilter, SentKind, SentSummary } from '@shared/types'
import { warn } from '@shared/failures'
import { plural } from '@shared/text'
import type { ApprovalService } from '../agent/workspace'
import { hostOf, isPrivateHost, isThisComputer } from '../web/hosts'
import { watchWebFetch } from '../web/transport'
import { newId, type Ctx } from './context'
import type { SettingsService } from './settings'
import { currentOrigin, type UsageOrigin } from './usage'

const MAX_ROWS = 2000
const KEEP_MS = 90 * 24 * 60 * 60_000
const WEEK_MS = 7 * 24 * 60 * 60_000
const JOIN_MS = 10 * 60_000
const PRUNE_EVERY = 50
const ALLOWED_KV = 'sent.allowed'
const MAX_ALLOWED = 500
export const MANY_SEARCH_ENGINES = 'search-engines'

export interface Sending {
  to: string | URL
  kind: SentKind
  what: string
  why: string
  bytes?: number
}

type Row = {
  id: string
  at: number
  host: string
  what: string
  why: string
  kind: SentKind
  lan: number
  chat_id: string | null
  title: string | null
  times: number
  bytes: number
}

const covered = new AsyncLocalStorage<true>()

export const isCovered = (): boolean => covered.getStore() === true

export class SentLog {
  approvals?: ApprovalService
  private inserts = 0
  private askedThisRun = new WeakMap<UsageOrigin, Set<string>>()

  constructor(
    private ctx: Ctx,
    private settings: SettingsService
  ) {}

  cover<T>(fn: () => T): T {
    return covered.run(true, fn)
  }

  record(s: Sending): void {
    const host = hostOf(s.to)
    if (!host || isThisComputer(host)) return
    const now = Date.now()
    const chatId = this.chat()
    try {
      const last = this.ctx.db
        .prepare('SELECT id FROM sent_log WHERE host = ? AND why = ? AND kind = ? AND chat_id IS ? AND at > ? ORDER BY at DESC LIMIT 1')
        .get(host, s.why, s.kind, chatId, now - JOIN_MS) as { id: string } | undefined
      const bytes = Math.max(0, Math.round(s.bytes ?? 0))
      if (last) this.ctx.db.prepare('UPDATE sent_log SET at = ?, what = ?, times = times + 1, bytes = bytes + ? WHERE id = ?').run(now, s.what, bytes, last.id)
      else {
        this.ctx.db
          .prepare('INSERT INTO sent_log (id, at, first_at, host, what, why, kind, lan, chat_id, bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(newId('sent_'), now, now, host, s.what, s.why, s.kind, isPrivateHost(host) ? 1 : 0, chatId, bytes)
        if (this.inserts++ % PRUNE_EVERY === 0) this.prune(now)
      }
      this.ctx.emit('sent', { type: 'changed' })
    } catch (err) {
      warn('writing what was sent', err)
    }
  }

  async ask(s: Pick<Sending, 'to' | 'kind' | 'what'>, signal?: AbortSignal): Promise<void> {
    const mode = this.settings.get().askBeforeSending
    if (mode === 'never') return
    const host = hostOf(s.to)
    if (!host || isPrivateHost(host)) return
    const chatId = this.chat()
    const origin = currentOrigin()
    if (!chatId || !origin || !this.approvals || !this.chatTitle(chatId)) return
    const key = `${chatId} ${host}`
    if (this.allowed().includes(key)) return
    if (mode === 'each' && s.kind === 'model' && this.askedThisRun.get(origin)?.has(host)) return
    const decision = await this.approvals.request({ sessionId: chatId, toolCallId: null, kind: 'tool', tool: { server: host, name: 'send' }, command: s.what, risk: `This leaves your computer and goes to ${host}.` }, signal)
    if (decision === 'deny') throw new Error(`Nothing was sent: the user did not allow sending to ${host}. Do not try again; ask the user how to proceed.`)
    if (decision === 'always' || mode === 'chat') this.ctx.kv.set(ALLOWED_KV, [...this.allowed().filter((k) => k !== key), key].slice(-MAX_ALLOWED))
    else {
      const set = this.askedThisRun.get(origin) ?? new Set<string>()
      set.add(host)
      this.askedThisRun.set(origin, set)
    }
  }

  async send<T>(s: Sending, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.ask(s, signal)
    this.record(s)
    return this.cover(run)
  }

  list(filter: SentFilter = 'all', limit = 200): SentEntry[] {
    const where = filter === 'chats' ? 'WHERE l.chat_id IS NOT NULL' : filter === 'cloth' ? 'WHERE l.chat_id IS NULL' : ''
    const rows = this.ctx.db.prepare(`SELECT l.*, s.title AS title FROM sent_log l LEFT JOIN sessions s ON s.id = l.chat_id ${where} ORDER BY l.at DESC LIMIT ?`).all(Math.max(1, Math.min(limit, MAX_ROWS))) as Row[]
    return rows.map((r) => ({ id: r.id, at: r.at, host: r.host === MANY_SEARCH_ENGINES ? 'Several search engines' : r.host, what: r.what, why: r.why, kind: r.kind, network: r.lan ? 'lan' : 'internet', chatId: r.chat_id, chatTitle: r.title, times: r.times, bytes: r.bytes }))
  }

  summary(now = Date.now()): SentSummary {
    const chats = this.ctx.db.prepare("SELECT COUNT(DISTINCT chat_id) AS n FROM sent_log WHERE kind = 'model' AND lan = 0 AND chat_id IS NOT NULL AND at > ?").get(now - WEEK_MS) as { n: number }
    const all = this.ctx.db.prepare('SELECT COUNT(*) AS n, MIN(first_at) AS since FROM sent_log').get() as { n: number; since: number | null }
    return { chats: chats.n, total: all.n, since: all.since }
  }

  clear(): void {
    this.ctx.db.exec('DELETE FROM sent_log')
    this.ctx.emit('sent', { type: 'changed' })
  }

  csv(): string {
    const rows = this.list('all', MAX_ROWS).map((e) => [new Date(e.at).toISOString(), e.host, e.what, e.why, e.chatTitle ?? '', String(e.times), String(e.bytes)])
    return [['When', 'Went to', 'What was sent', 'Why', 'Chat', 'Times', 'About how many bytes'], ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
  }

  private chat(): string | null {
    const o = currentOrigin()
    return o?.source === 'chat' && o.ref ? o.ref : null
  }

  private chatTitle(id: string): string | null {
    const row = this.ctx.db.prepare('SELECT title FROM sessions WHERE id = ?').get(id) as { title: string } | undefined
    return row ? row.title || 'Chat' : null
  }

  private allowed(): string[] {
    return this.ctx.kv.get<string[]>(ALLOWED_KV, [])
  }

  private prune(now: number): void {
    this.ctx.db.prepare('DELETE FROM sent_log WHERE at < ?').run(now - KEEP_MS)
    this.ctx.db.prepare('DELETE FROM sent_log WHERE id IN (SELECT id FROM sent_log ORDER BY at DESC LIMIT -1 OFFSET ?)').run(MAX_ROWS)
  }
}

function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function contextSize(context: { systemPrompt?: string; messages: { content: unknown }[]; tools?: unknown }): { bytes: number; what: string } {
  let bytes = context.systemPrompt?.length ?? 0
  let images = 0
  for (const m of context.messages) {
    if (typeof m.content === 'string') bytes += m.content.length
    else if (Array.isArray(m.content))
      for (const part of m.content as { type?: string; text?: string; data?: string; thinking?: string; arguments?: unknown }[]) {
        if (part.type === 'image') images++
        bytes += part.text?.length ?? part.data?.length ?? part.thinking?.length ?? (part.arguments ? JSON.stringify(part.arguments).length : 0)
      }
  }
  if (context.tools) bytes += JSON.stringify(context.tools).length
  return { bytes, what: `${plural(context.messages.length, 'message')}${images ? ` and ${plural(images, 'image')}` : ''}` }
}

type Reason = Pick<Sending, 'kind' | 'what' | 'why'>

const ADDON_HOSTS = /(^|\.)(github\.com|githubusercontent\.com|eclipse\.org)$/
const MODEL_HOSTS = /(^|\.)(huggingface\.co|hf\.co)$/

export function reasonFor(url: URL, method: string, providerHosts: Set<string>, origin: UsageOrigin | null): Reason {
  const host = url.hostname.toLowerCase()
  const reads = method === 'GET' || method === 'HEAD'
  if (providerHosts.has(host)) return reads ? { kind: 'cloth', what: 'A request for its list of models', why: 'Checking a model provider' } : { kind: 'model', what: 'A request to a model', why: 'Cloud model' }
  if (MODEL_HOSTS.test(host)) return { kind: 'cloth', what: url.pathname.includes('/resolve/') ? 'A download request' : 'A model search or lookup', why: 'Models' }
  if (host.endsWith('.hf.space')) return { kind: 'app', what: 'A 3D or audio request', why: '3D and audio tools' }
  if (host === 'skills.sh') return { kind: 'cloth', what: 'A skill search or lookup', why: 'Skills' }
  if (host === 'registry.modelcontextprotocol.io') return { kind: 'cloth', what: 'An app search', why: 'Finding apps to connect' }
  if (origin?.source === 'workflow') return { kind: 'app', what: reads ? 'A web request' : 'A web request with data', why: 'A step in an automation' }
  if (ADDON_HOSTS.test(host) && reads) return { kind: 'cloth', what: 'A download or version check', why: 'Add-ons and engines' }
  if (origin?.source === 'chat' || origin?.source === 'tools') return { kind: 'web', what: reads ? 'A web request' : 'A web request with data', why: 'A tool' }
  return { kind: 'cloth', what: reads ? 'A web request' : 'A web request with data', why: 'Cloth' }
}

function logOne(log: SentLog, address: string | URL, init: { method?: string; body?: unknown }, providerHosts: () => Set<string>): void {
  if (isCovered() || !URL.canParse(address)) return
  const url = new URL(address)
  if (!/^https?:$/.test(url.protocol)) return
  const { body } = init
  const bytes = typeof body === 'string' ? body.length : body instanceof Uint8Array ? body.byteLength : 0
  log.record({ to: url, ...reasonFor(url, (init.method ?? 'GET').toUpperCase(), providerHosts(), currentOrigin()), bytes })
}

export function loggedFetch(base: typeof fetch, log: SentLog, providerHosts: () => Set<string>): typeof fetch {
  return (input, init) => {
    const from = input instanceof Request ? input : null
    logOne(log, from ? from.url : (input as string | URL), { method: init?.method ?? from?.method, body: init?.body }, providerHosts)
    return base(input, init)
  }
}

export function watchSending(s: { ctx: Ctx; sent: SentLog }): void {
  const providerHosts = () => new Set((s.ctx.db.prepare('SELECT base_url FROM providers').all() as { base_url: string }[]).map((p) => hostOf(p.base_url)))
  globalThis.fetch = loggedFetch(globalThis.fetch, s.sent, providerHosts)
  watchWebFetch((input, init) => logOne(s.sent, input, init, providerHosts))
}
