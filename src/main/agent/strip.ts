import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ToolResultMessage } from '@earendil-works/pi-ai'

export const RESULT_STRIPPED = '(tool result removed to free up context)'

/** Results this short cost less than a re-run would, and often carry the person's own answers (ask_user, plans): kept. */
export const STRIP_MIN_CHARS = 400

/** A tool result whose content was stripped keeps the original here, for the chat to show; it is never sent to the model. */
export type StrippedResult = ToolResultMessage & { stripped?: ToolResultMessage['content'] }

/**
 * The history with every tool result's content replaced by a short note, so the calls stay paired with their
 * results (providers require that) but the output no longer fills the context. Results under `STRIP_MIN_CHARS`
 * with no image are kept. Never mutates what it is given; `count` is how many results were stripped.
 */
export function stripToolResults(messages: AgentMessage[]): { messages: AgentMessage[]; count: number } {
  let count = 0
  const out = messages.map((m) => {
    if (m.role !== 'toolResult') return m
    const r = m as StrippedResult
    if (r.stripped) return m
    const chars = r.content.reduce((n, c) => n + (c.type === 'text' ? c.text.length : Infinity), 0)
    if (chars < STRIP_MIN_CHARS) return m
    count++
    return { ...r, content: [{ type: 'text' as const, text: RESULT_STRIPPED }], stripped: r.content } as AgentMessage
  })
  return { messages: count ? out : messages, count }
}

/**
 * Automatic, zero-cost observation masking before LLM compaction:
 * 1. Elides superseded duplicate `read` results for the same file path (keeping only the latest read).
 * 2. Masks large stale tool outputs older than the latest `keepRecentTools` tool results with a compact stub.
 * Never mutates the input array; preserves user answers (`ask_user`) and plans (`present_plan`).
 */
export function maskStaleObservations(
  messages: AgentMessage[],
  opts: { keepRecentTools?: number; minChars?: number; maskStale?: boolean } = {}
): { messages: AgentMessage[]; masked: number; deduped: number } {
  const keepRecent = opts.keepRecentTools ?? 6
  const minChars = opts.minChars ?? 1200
  const maskStale = opts.maskStale ?? true

  // Map toolCallId -> read file path so duplicate reads of the same file can be elided.
  const readTarget = new Map<string, string>()
  for (const m of messages) {
    if (m.role !== 'assistant' || !Array.isArray(m.content)) continue
    for (const b of m.content) {
      if (b.type !== 'toolCall' || b.name !== 'read') continue
      const args = b.arguments as { path?: unknown; paths?: unknown } | undefined
      if (typeof args?.path === 'string' && !args.paths) readTarget.set(b.id, args.path)
    }
  }

  // Collect toolResult indices and find latest read index per file path.
  const toolIndices: number[] = []
  const latestReadByPath = new Map<string, number>()
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.role !== 'toolResult') continue
    toolIndices.push(i)
    const p = readTarget.get(m.toolCallId)
    if (p) latestReadByPath.set(p, i)
  }

  const protectedStart = toolIndices.length > keepRecent ? toolIndices[toolIndices.length - keepRecent] : 0
  let masked = 0
  let deduped = 0
  let out: AgentMessage[] | null = null

  for (const idx of toolIndices) {
    const r = messages[idx] as StrippedResult
    if (r.stripped) continue
    if (r.toolName === 'ask_user' || r.toolName === 'present_plan' || r.toolName === 'todo_write') continue
    const chars = r.content.reduce((n, c) => n + (c.type === 'text' ? c.text.length : 0), 0)
    if (chars < STRIP_MIN_CHARS) continue

    const readPath = readTarget.get(r.toolCallId)
    if (readPath && latestReadByPath.get(readPath) !== idx) {
      deduped++
      out ??= messages.slice()
      out[idx] = {
        ...r,
        content: [{ type: 'text' as const, text: `(earlier read of "${readPath}" omitted — a newer read appears later in this conversation)` }],
        stripped: r.content
      } as AgentMessage
      continue
    }

    if (maskStale && idx < protectedStart && chars >= minChars) {
      masked++
      out ??= messages.slice()
      out[idx] = {
        ...r,
        content: [{ type: 'text' as const, text: `(earlier ${r.toolName} output omitted — ${chars} chars; re-run if needed)` }],
        stripped: r.content
      } as AgentMessage
    }
  }

  return { messages: out ?? messages, masked, deduped }
}
