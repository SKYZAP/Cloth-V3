import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { newId, type Ctx } from '../core/context'
import { json } from '../core/db'

export type MemoryScopeKind = 'global' | 'project' | 'repo' | 'agent'

export interface MemoryScopeRef {
  scope: MemoryScopeKind
  scopeId: string
}

export interface MemoryRecord {
  id: string
  scope: MemoryScopeKind
  scopeId: string
  content: string
  tags: string[]
  sourceSession: string | null
  createdAt: number
  updatedAt: number
}

export interface SessionSearchHit {
  sessionId: string
  title: string
  snippet: string
  rank: number
}

const MAX_MEMORY_CHARS = 1200
const MAX_SESSION_BODY_CHARS = 40_000

/** Sanitize user/model query into a safe FTS5 MATCH query (OR-joined quoted tokens). */
function ftsQuery(raw: string): string {
  const terms = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 12)
  if (!terms.length) return ''
  return terms.map((t) => `"${t.replace(/"/g, '')}"*`).join(' OR ')
}

function normalizeScopeId(scope: MemoryScopeKind, scopeId: string): string {
  if (scope === 'global') return 'global'
  const clean = scopeId.trim()
  return scope === 'repo' ? clean.replace(/\\/g, '/').toLowerCase() : clean
}

function extractMessageText(m: AgentMessage): string {
  if (m.role !== 'user' && m.role !== 'assistant') return ''
  const c = m.content
  if (typeof c === 'string') return c
  if (!Array.isArray(c)) return ''
  const parts: string[] = []
  for (const b of c) {
    if (b && typeof b === 'object' && b.type === 'text' && typeof b.text === 'string') {
      // Skip large injected XML/attachment blocks to keep the FTS index crisp.
      if (b.text.startsWith('<cloth-')) continue
      parts.push(b.text)
    }
  }
  return parts.join('\n')
}

/**
 * Scoped durable memory store (global / project / repo / agent) backed by SQLite + FTS5.
 */
export class MemoryStore {
  constructor(private ctx: Ctx) {}

  save(input: { scope: MemoryScopeKind; scopeId: string; content: string; tags?: string[]; sourceSession?: string | null }): MemoryRecord {
    const content = input.content.trim().slice(0, MAX_MEMORY_CHARS)
    if (!content) throw new Error('Memory content cannot be empty')
    const scopeId = normalizeScopeId(input.scope, input.scopeId)
    const tags = [...new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 10)
    const now = Date.now()

    // Deduplicate exact matches within the same scope.
    const existing = this.ctx.db
      .prepare('SELECT id, created_at FROM memories WHERE scope = ? AND scope_id = ? AND lower(content) = lower(?) LIMIT 1')
      .get(input.scope, scopeId, content) as { id: string; created_at: number } | undefined

    if (existing) {
      this.ctx.db
        .prepare('UPDATE memories SET content = ?, tags = ?, updated_at = ? WHERE id = ?')
        .run(content, JSON.stringify(tags), now, existing.id)
      this.ctx.db.prepare('DELETE FROM memories_fts WHERE id = ?').run(existing.id)
      this.ctx.db
        .prepare('INSERT INTO memories_fts (id, scope, scope_id, content, tags) VALUES (?, ?, ?, ?, ?)')
        .run(existing.id, input.scope, scopeId, content, tags.join(' '))
      return { id: existing.id, scope: input.scope, scopeId, content, tags, sourceSession: input.sourceSession ?? null, createdAt: existing.created_at, updatedAt: now }
    }

    const id = newId('mem_')
    this.ctx.db
      .prepare('INSERT INTO memories (id, scope, scope_id, content, tags, source_session, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.scope, scopeId, content, JSON.stringify(tags), input.sourceSession ?? null, now, now)
    this.ctx.db
      .prepare('INSERT INTO memories_fts (id, scope, scope_id, content, tags) VALUES (?, ?, ?, ?, ?)')
      .run(id, input.scope, scopeId, content, tags.join(' '))
    return { id, scope: input.scope, scopeId, content, tags, sourceSession: input.sourceSession ?? null, createdAt: now, updatedAt: now }
  }

  delete(id: string): boolean {
    const info = this.ctx.db.prepare('DELETE FROM memories WHERE id = ?').run(id)
    this.ctx.db.prepare('DELETE FROM memories_fts WHERE id = ?').run(id)
    return Number(info.changes) > 0
  }

  list(scope: MemoryScopeKind, scopeId: string, limit = 50): MemoryRecord[] {
    const norm = normalizeScopeId(scope, scopeId)
    const rows = this.ctx.db
      .prepare('SELECT id, scope, scope_id, content, tags, source_session, created_at, updated_at FROM memories WHERE scope = ? AND scope_id = ? ORDER BY updated_at DESC LIMIT ?')
      .all(scope, norm, limit) as Record<string, unknown>[]
    return rows.map(toMemoryRecord)
  }

  /**
   * Recall memories across a hierarchy of scopes (e.g. agent + repo + project + global),
   * or across all memories when `scopes` is omitted (optionally narrowed by `scope`).
   * Uses FTS5 BM25 ranking when `query` is provided, falling back to most-recent items.
   */
  search(opts: { query?: string; scopes?: MemoryScopeRef[]; scope?: MemoryScopeKind; limit?: number }): MemoryRecord[] {
    const limit = Math.max(1, Math.min(opts.limit ?? 12, 100))
    const hasScopes = opts.scopes !== undefined
    const normalized = (opts.scopes ?? [])
      .map((s) => ({ scope: s.scope, scopeId: normalizeScopeId(s.scope, s.scopeId) }))
      .filter((s) => !!s.scopeId)
    if (hasScopes && !normalized.length) return []

    const whereClause = normalized.length
      ? normalized.map(() => '(m.scope = ? AND m.scope_id = ?)').join(' OR ')
      : opts.scope
        ? 'm.scope = ?'
        : '1 = 1'
    const scopeParams = normalized.length ? normalized.flatMap((s) => [s.scope, s.scopeId]) : opts.scope ? [opts.scope] : []
    const q = opts.query ? ftsQuery(opts.query) : ''

    if (q) {
      try {
        const rows = this.ctx.db
          .prepare(
            `SELECT m.id, m.scope, m.scope_id, m.content, m.tags, m.source_session, m.created_at, m.updated_at
             FROM memories_fts f
             JOIN memories m ON m.id = f.id
             WHERE memories_fts MATCH ? AND (${whereClause})
             ORDER BY bm25(memories_fts), m.updated_at DESC
             LIMIT ?`
          )
          .all(q, ...scopeParams, limit) as Record<string, unknown>[]
        if (rows.length || !hasScopes) return rows.map(toMemoryRecord)
      } catch {
        /* fallback to recency if FTS query fails */
      }
    }

    const rows = this.ctx.db
      .prepare(
        `SELECT m.id, m.scope, m.scope_id, m.content, m.tags, m.source_session, m.created_at, m.updated_at
         FROM memories m
         WHERE ${whereClause}
         ORDER BY m.updated_at DESC
         LIMIT ?`
      )
      .all(...scopeParams, limit) as Record<string, unknown>[]
    return rows.map(toMemoryRecord)
  }

  /** Build a compact prompt digest of active scoped memories for the volatile session context tail. */
  forPrompt(scopes: MemoryScopeRef[], maxChars = 1800): string {
    const items = this.search({ scopes, limit: 16 })
    if (!items.length) return ''
    const lines: string[] = []
    let used = 0
    for (const m of items) {
      const line = `- [${m.scope}] ${m.content}`
      if (used + line.length + 1 > maxChars) break
      lines.push(line)
      used += line.length + 1
    }
    return lines.join('\n')
  }

  /**
   * Zero-cost background memory distillation: scans recent user messages for explicit durable
   * directives ("always ...", "prefer ...", "never ...", "remember that ...") and saves them cleanly.
   */
  distillFromMessages(sessionId: string, messages: AgentMessage[], target: MemoryScopeRef): MemoryRecord[] {
    const saved: MemoryRecord[] = []
    const recentUsers = messages.filter((m) => m.role === 'user').slice(-3)
    const DIRECTIVE = /(?:^|[.!?]\s+)((?:please\s+)?(?:always|never|remember(?:\s+that)?|from now on|prefer\s+using|use\s+convention:?)\s+[^.!?\n]{12,180})/gi
    for (const m of recentUsers) {
      const text = extractMessageText(m)
      if (!text || text.length > 4000) continue
      DIRECTIVE.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = DIRECTIVE.exec(text)) !== null && saved.length < 3) {
        const fact = match[1].trim()
        if (fact.length >= 16) {
          saved.push(this.save({ scope: target.scope, scopeId: target.scopeId, content: fact, tags: ['auto-distilled'], sourceSession: sessionId }))
        }
      }
    }
    return saved
  }
}

function toMemoryRecord(r: Record<string, unknown>): MemoryRecord {
  return {
    id: String(r.id),
    scope: r.scope as MemoryScopeKind,
    scopeId: String(r.scope_id),
    content: String(r.content),
    tags: json<string[]>(r.tags, []),
    sourceSession: r.source_session ? String(r.source_session) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at)
  }
}

/**
 * FTS5 full-text cross-chat search index over `sessions` titles and conversation transcripts.
 */
export class SessionSearchIndex {
  private backfilled = false

  constructor(private ctx: Ctx) {}

  indexSession(sessionId: string, title: string, messages: AgentMessage[]): void {
    const chunks: string[] = []
    let chars = 0
    for (const m of messages) {
      const text = extractMessageText(m).trim()
      if (!text) continue
      const remaining = MAX_SESSION_BODY_CHARS - chars
      if (remaining <= 0) break
      chunks.push(text.length > remaining ? text.slice(0, remaining) : text)
      chars += text.length + 1
    }
    const body = chunks.join('\n')
    try {
      this.ctx.db.prepare('DELETE FROM session_search_fts WHERE session_id = ?').run(sessionId)
      if (title.trim() || body.trim()) {
        this.ctx.db.prepare('INSERT INTO session_search_fts (session_id, title, body) VALUES (?, ?, ?)').run(sessionId, title, body)
      }
    } catch {
      /* never fail chat persistence because of FTS */
    }
  }

  removeSession(sessionId: string): void {
    try {
      this.ctx.db.prepare('DELETE FROM session_search_fts WHERE session_id = ?').run(sessionId)
    } catch {
      /* ignore */
    }
  }

  /** Lazily backfill existing sessions once if the FTS table is empty. */
  ensureIndexed(): void {
    if (this.backfilled) return
    this.backfilled = true
    try {
      const count = (this.ctx.db.prepare('SELECT COUNT(*) AS n FROM session_search_fts').get() as { n: number } | undefined)?.n ?? 0
      if (count > 0) return
      const rows = this.ctx.db.prepare('SELECT id, title, messages FROM sessions ORDER BY updated_at DESC LIMIT 250').all() as { id: string; title: string; messages: string }[]
      for (const r of rows) {
        this.indexSession(r.id, r.title, json<AgentMessage[]>(r.messages, []))
      }
    } catch {
      /* ignore */
    }
  }

  search(query: string, opts: { excludeSessionId?: string; limit?: number } = {}): SessionSearchHit[] {
    this.ensureIndexed()
    const q = ftsQuery(query)
    if (!q) return []
    const limit = Math.max(1, Math.min(opts.limit ?? 10, 30))
    try {
      const rows = opts.excludeSessionId
        ? (this.ctx.db
            .prepare(
              `SELECT session_id, title, snippet(session_search_fts, 2, '«', '»', '…', 22) AS snippet, bm25(session_search_fts) AS rank
               FROM session_search_fts
               WHERE session_search_fts MATCH ? AND session_id != ?
               ORDER BY rank
               LIMIT ?`
            )
            .all(q, opts.excludeSessionId, limit) as { session_id: string; title: string; snippet: string; rank: number }[])
        : (this.ctx.db
            .prepare(
              `SELECT session_id, title, snippet(session_search_fts, 2, '«', '»', '…', 22) AS snippet, bm25(session_search_fts) AS rank
               FROM session_search_fts
               WHERE session_search_fts MATCH ?
               ORDER BY rank
               LIMIT ?`
            )
            .all(q, limit) as { session_id: string; title: string; snippet: string; rank: number }[])
      return rows.map((r) => ({ sessionId: r.session_id, title: r.title, snippet: r.snippet, rank: r.rank }))
    } catch {
      return []
    }
  }
}
