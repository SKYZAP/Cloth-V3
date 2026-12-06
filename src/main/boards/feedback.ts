/*
 * What people said on a board ticket's pull request: top-level comments, reviews and inline review comments, as
 * one list the implementer reads to decide, comment by comment, whether the PR needs a change.
 */

/** Marks Cloth's own replies on a PR, so they're never read back as feedback. */
export const CLOTH_REPLY_MARK = '<!-- cloth:pr-reply -->'

/** Only people who can write to the repository are read: anyone else's comment could steer the agent. */
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])

export interface PrFeedback {
  id: string
  kind: 'comment' | 'review' | 'inline'
  author: string
  body: string
  /** When it was written (ms). */
  at: number
  /** Reviews: APPROVED, CHANGES_REQUESTED, COMMENTED. */
  state?: string
  path?: string
  line?: number | null
  url?: string
}

type Who = { login?: string } | null | undefined
export interface GhPrView {
  comments?: { id?: string; author?: Who; authorAssociation?: string; body?: string; createdAt?: string; url?: string }[]
  reviews?: { id?: string; author?: Who; authorAssociation?: string; body?: string; state?: string; submittedAt?: string }[]
}
export interface GhInlineComment {
  id?: number
  user?: Who
  author_association?: string
  body?: string
  path?: string
  line?: number | null
  original_line?: number | null
  created_at?: string
  html_url?: string
}

const time = (s: string | undefined) => (s ? Date.parse(s) || 0 : 0)

/** Every trusted comment and review on the PR, oldest first (Cloth's own replies and empty approvals left out). */
export function prFeedback(view: GhPrView, inline: GhInlineComment[] = []): PrFeedback[] {
  const out: PrFeedback[] = []
  for (const c of view.comments ?? []) {
    if (!TRUSTED.has(c.authorAssociation ?? '') || !c.body?.trim() || c.body.includes(CLOTH_REPLY_MARK)) continue
    out.push({ id: `c:${c.id ?? c.url ?? c.createdAt}`, kind: 'comment', author: c.author?.login ?? 'someone', body: c.body.trim(), at: time(c.createdAt), url: c.url })
  }
  for (const r of view.reviews ?? []) {
    if (!TRUSTED.has(r.authorAssociation ?? '')) continue
    const body = r.body?.trim() ?? ''
    // An approval or an inline-only review says nothing on its own; its inline comments are read below.
    if (!body && r.state !== 'CHANGES_REQUESTED') continue
    out.push({ id: `r:${r.id ?? r.submittedAt}`, kind: 'review', author: r.author?.login ?? 'someone', body: body || '(Requested changes without a summary: see the inline comments.)', at: time(r.submittedAt), state: r.state })
  }
  for (const c of inline) {
    if (!TRUSTED.has(c.author_association ?? '') || !c.body?.trim() || c.body.includes(CLOTH_REPLY_MARK)) continue
    out.push({ id: `i:${c.id}`, kind: 'inline', author: c.user?.login ?? 'someone', body: c.body.trim(), at: time(c.created_at), path: c.path, line: c.line ?? c.original_line ?? null, url: c.html_url })
  }
  return out.sort((a, b) => a.at - b.at)
}

/** Feedback written after `since` (ms). */
export const newSince = (items: PrFeedback[], since: number) => items.filter((f) => f.at > since)

/** A review was submitted after `since`: its inline comments are worth fetching. */
export const reviewedSince = (view: GhPrView, since: number) => (view.reviews ?? []).some((r) => TRUSTED.has(r.authorAssociation ?? '') && time(r.submittedAt) > since)

function line(f: PrFeedback): string {
  const where = f.kind === 'inline' ? ` on ${f.path}${f.line ? `:${f.line}` : ''}` : f.kind === 'review' ? ` (review: ${(f.state ?? '').toLowerCase().replace(/_/g, ' ')})` : ''
  return `[${f.id}] ${f.author}${where}:\n${f.body.split('\n').map((l) => `  ${l}`).join('\n')}`
}

/** The feedback as the agent reads it: what's new to act on, and what came before for context. */
export function feedbackPrompt(items: PrFeedback[], since: number): string {
  const fresh = newSince(items, since)
  const earlier = items.filter((f) => f.at <= since)
  return [
    `New comments to answer (${fresh.length}):\n\n${fresh.map(line).join('\n\n')}`,
    earlier.length ? `Earlier comments, already handled (for context only):\n\n${earlier.slice(-15).map(line).join('\n\n')}` : ''
  ]
    .filter(Boolean)
    .join('\n\n')
}

export interface FeedbackReply {
  id: string
  action: 'changed' | 'no change' | 'answered' | 'needs you'
  reply: string
}

const ACTIONS = new Set<FeedbackReply['action']>(['changed', 'no change', 'answered', 'needs you'])

/** The agent's verdict per comment, from its closing JSON block (unknown ids and actions dropped). */
export function parseReplies(found: { replies?: unknown } | null, items: PrFeedback[]): FeedbackReply[] {
  const ids = new Set(items.map((f) => f.id))
  const list = Array.isArray(found?.replies) ? found.replies : []
  return list.flatMap((r) => {
    const x = r as Partial<FeedbackReply>
    const id = String(x?.id ?? '')
    const action = String(x?.action ?? '').toLowerCase() as FeedbackReply['action']
    const reply = String(x?.reply ?? '').trim()
    return ids.has(id) && ACTIONS.has(action) && reply ? [{ id, action, reply }] : []
  })
}

const LABEL: Record<FeedbackReply['action'], string> = { changed: 'Changed', 'no change': 'No change', answered: 'Answer', 'needs you': 'Needs a person' }

/** Cloth's reply on the PR: one line per comment it read. */
export function replyBody(replies: FeedbackReply[], items: PrFeedback[], commit: string | null): string {
  const byId = new Map(items.map((f) => [f.id, f]))
  const quote = (f: PrFeedback | undefined) => {
    if (!f) return ''
    const first = f.body.split('\n')[0].slice(0, 90)
    return `@${f.author}${f.path ? ` on \`${f.path}${f.line ? `:${f.line}` : ''}\`` : ''}: “${first}${f.body.length > first.length ? '…' : ''}”`
  }
  return [
    CLOTH_REPLY_MARK,
    commit ? `Cloth read the new review comments and pushed ${commit}.` : 'Cloth read the new review comments. No code change was needed.',
    '',
    ...replies.map((r) => `- ${quote(byId.get(r.id))}\n  **${LABEL[r.action]}:** ${r.reply}`)
  ].join('\n')
}
