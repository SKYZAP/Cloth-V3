export interface BlackboardEntry {
  key: string
  value: string
  author: string
  tags: string[]
  updatedAt: number
}

export interface FileClaim {
  path: string
  owner: string
  claimedAt: number
}

interface SessionBoard {
  entries: Map<string, BlackboardEntry>
  claims: Map<string, FileClaim>
}

const MAX_ENTRIES_PER_SESSION = 100
const MAX_VALUE_CHARS = 8000

/**
 * Shared in-memory coordination blackboard scoped to a chat session.
 * Enables parallel subagents and multi-role squads to publish interface contracts,
 * discovered facts, merge conflict handoffs, and advisory file-ownership claims.
 */
export class SwarmBlackboard {
  private boards = new Map<string, SessionBoard>()

  private board(sessionId: string): SessionBoard {
    let b = this.boards.get(sessionId)
    if (!b) {
      b = { entries: new Map(), claims: new Map() }
      this.boards.set(sessionId, b)
    }
    return b
  }

  write(sessionId: string, key: string, value: string, author: string, tags: string[] = []): BlackboardEntry {
    const cleanKey = key.trim().slice(0, 120)
    if (!cleanKey) throw new Error('Blackboard key is required')
    const b = this.board(sessionId)
    const entry: BlackboardEntry = {
      key: cleanKey,
      value: value.slice(0, MAX_VALUE_CHARS),
      author: author.trim() || 'agent',
      tags: tags.map((t) => t.trim()).filter(Boolean).slice(0, 8),
      updatedAt: Date.now()
    }
    b.entries.delete(cleanKey)
    b.entries.set(cleanKey, entry)
    while (b.entries.size > MAX_ENTRIES_PER_SESSION) {
      const oldest = b.entries.keys().next().value
      if (oldest) b.entries.delete(oldest)
    }
    return entry
  }

  read(sessionId: string, opts: { key?: string; prefix?: string; tag?: string } = {}): { entries: BlackboardEntry[]; claims: FileClaim[] } {
    const b = this.boards.get(sessionId)
    if (!b) return { entries: [], claims: [] }
    let entries = [...b.entries.values()]
    if (opts.key) {
      const exact = b.entries.get(opts.key.trim())
      entries = exact ? [exact] : []
    } else {
      if (opts.prefix) {
        const p = opts.prefix.trim().toLowerCase()
        entries = entries.filter((e) => e.key.toLowerCase().startsWith(p))
      }
      if (opts.tag) {
        const tg = opts.tag.trim().toLowerCase()
        entries = entries.filter((e) => e.tags.some((t) => t.toLowerCase() === tg))
      }
    }
    return { entries, claims: [...b.claims.values()] }
  }

  claimFile(sessionId: string, filePath: string, owner: string): { ok: boolean; existing?: FileClaim } {
    const norm = filePath.trim().replace(/\\/g, '/')
    if (!norm) throw new Error('File path is required')
    const b = this.board(sessionId)
    const cur = b.claims.get(norm)
    if (cur && cur.owner !== owner) return { ok: false, existing: cur }
    b.claims.set(norm, { path: norm, owner, claimedAt: Date.now() })
    return { ok: true }
  }

  releaseOwner(sessionId: string, owner: string): number {
    const b = this.boards.get(sessionId)
    if (!b) return 0
    let removed = 0
    for (const [k, v] of b.claims) {
      if (v.owner === owner) {
        b.claims.delete(k)
        removed++
      }
    }
    return removed
  }

  clear(sessionId: string): void {
    this.boards.delete(sessionId)
  }
}
