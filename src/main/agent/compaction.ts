import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ImageContent, Message, TextContent, UserMessage } from '@earendil-works/pi-ai'
import { estimateTokens, serializeConversation } from '@earendil-works/pi-coding-agent'
import type { ModelRef } from '@shared/types'
import type { ProviderService } from '../providers/providers'

export const SUMMARY_OPEN = '<conversation-summary>'
export const SUMMARY_CLOSE = '</conversation-summary>'
const PREAMBLE = 'The conversation so far was summarised to save context. Summary of everything before this message:'
const PREAMBLE_IN_TURN = 'The conversation so far was summarised to save context, including the work already done on the request in this message. Carry on with that work from where it stopped (see In Progress and Next Steps); the summarising was automatic, so do not stop to report it or ask whether to continue. Summary:'

export const AUTO_COMPACT_AT = 0.75

export function budget(contextWindow: number): { reserve: number; keep: number; threshold: number } {
  const threshold = Math.round(contextWindow * AUTO_COMPACT_AT)
  const keep = Math.min(20_000, Math.round(contextWindow * 0.3))
  return { reserve: contextWindow - threshold, keep, threshold }
}

export function cutOffEmpty(m: AgentMessage | undefined): boolean {
  if (!m || m.role !== 'assistant' || m.stopReason !== 'length') return false
  return !m.content.some((c) => (c.type === 'text' && c.text.trim()) || c.type === 'toolCall')
}

export function silentEmptyReply(m: AgentMessage | undefined): boolean {
  if (!m || m.role !== 'assistant' || (m.stopReason !== 'length' && m.stopReason !== 'stop')) return false
  return !m.content.some((c) => (c.type === 'text' && c.text.trim()) || c.type === 'toolCall')
}

export function latestResults(messages: AgentMessage[]): AgentMessage[] {
  let i = messages.length
  while (i > 0 && messages[i - 1]!.role === 'toolResult') i--
  return messages.slice(i)
}

export function fitToolResults(messages: AgentMessage[], room: number): AgentMessage[] {
  const latest = latestResults(messages)
  const sizes = latest.map((m) => estimateTokens(m))
  if (!latest.length || sizes.reduce((a, b) => a + b, 0) <= room) return messages
  let cap = Math.max(500, room / latest.length)
  for (let pass = 0; pass < latest.length; pass++) {
    const small = sizes.filter((s) => s <= cap)
    const big = sizes.length - small.length
    if (!big) break
    const next = Math.max(500, (room - small.reduce((a, b) => a + b, 0)) / big)
    if (Math.abs(next - cap) < 1) break
    cap = next
  }
  const first = messages.length - latest.length
  let changed = false
  const out = messages.map((m, i) => {
    if (i < first || m.role !== 'toolResult') return m
    const tokens = sizes[i - first]!
    if (tokens <= cap) return m
    const chars = m.content.reduce((n, c) => n + (c.type === 'text' ? c.text.length : 0), 0)
    if (!chars) return m
    const keepChars = Math.max(2000, Math.floor((chars * cap) / tokens))
    changed = true
    const content = m.content.map((c) => {
      if (c.type !== 'text') return c
      const keep = Math.min(c.text.length, Math.floor((keepChars * c.text.length) / chars))
      if (keep >= c.text.length) return c
      const head = c.text.slice(0, Math.floor(keep * 0.7))
      const tail = c.text.slice(c.text.length - (keep - head.length))
      const cut = c.text.length - head.length - tail.length
      return { ...c, text: `${head}\n\n[… ${cut.toLocaleString('en')} characters left out here: this result was too long for the model's context window. If the missing part matters, ask for less at a time (a narrower query, fewer fields, one page or file at a time).]\n\n${tail}` }
    })
    return { ...m, content }
  })
  return changed ? out : messages
}

export function estimateHistory(messages: AgentMessage[], notBefore = 0): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'assistant' || m.stopReason === 'error' || m.stopReason === 'aborted' || !m.usage) continue
    if (m.timestamp < notBefore) break
    const u = m.usage
    const reported = u.input + u.output + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0)
    if (!reported) break
    return reported + messages.slice(i + 1).reduce((n, x) => n + estimateTokens(x), 0)
  }
  return messages.reduce((n, x) => n + estimateTokens(x), 0)
}

export function findCut(messages: AgentMessage[], keep: number, opts: { steps?: boolean } = {}): number | null {
  const start = messages.findIndex((m) => m.role !== 'system')
  if (start < 0) return null
  const boundary: boolean[] = []
  let inTurn = false
  let stepped = false
  for (const m of messages) {
    if (m.role === 'user') {
      inTurn = true
      stepped = false
      boundary.push(true)
    } else if (m.role === 'assistant') {
      boundary.push(!!opts.steps && inTurn && stepped)
      stepped = true
    } else boundary.push(false)
  }
  let tail = 0
  let latest: number | null = null
  for (let i = messages.length - 1; i > start; i--) {
    tail += estimateTokens(messages[i])
    if (!boundary[i]) continue
    latest ??= i
    if (tail >= keep) return i
  }
  return latest
}

export interface CompactionPlan {
  system: AgentMessage[]
  older: AgentMessage[]
  previous: string | null
  carrier: UserMessage
  rest: AgentMessage[]
  inTurn: boolean
  todos: AgentMessage[]
}

export function planCompaction(messages: AgentMessage[], keep: number, opts: { steps?: boolean } = {}): CompactionPlan | null {
  const cut = findCut(messages, keep, opts)
  if (cut === null) return null
  const head = messages.slice(0, cut)
  const system = head.filter((m) => m.role === 'system')
  const older = head.filter((m) => m.role !== 'system')
  let previous: string | null = null
  const firstUser = older.findIndex((m) => m.role === 'user')
  if (firstUser >= 0) {
    const split = splitSummary(older[firstUser] as UserMessage)
    previous = split.summary
    older[firstUser] = split.message
  }
  const tail = messages.slice(cut)
  if (tail[0].role === 'user') return { system, older, previous, carrier: tail[0], rest: tail.slice(1), inTurn: false, todos: [] }
  const request = older.findLast((m): m is UserMessage => m.role === 'user')!
  const todos = carriedTodos(older.slice(older.lastIndexOf(request) + 1), tail)
  return { system, older, previous, carrier: request, rest: tail, inTurn: true, todos }
}

type ToolCallBlock = { type: 'toolCall'; id: string; name: string; arguments?: unknown }
const todoCalls = (m: AgentMessage): ToolCallBlock[] =>
  m.role === 'assistant' && Array.isArray(m.content) ? (m.content as ToolCallBlock[]).filter((c) => c.type === 'toolCall' && c.name === 'todo_write') : []
const ZERO_USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }

export function carriedTodos(summarised: AgentMessage[], kept: AgentMessage[]): AgentMessage[] {
  if (kept.some((m) => todoCalls(m).length)) return []
  for (let i = summarised.length - 1; i >= 0; i--) {
    const call = todoCalls(summarised[i]).at(-1)
    if (!call) continue
    const todos = (call.arguments as { todos?: { status?: string }[] } | undefined)?.todos
    if (!Array.isArray(todos) || !todos.some((t) => t?.status !== 'completed')) return []
    const result = summarised.find((m) => m.role === 'toolResult' && (m as { toolCallId?: string }).toolCallId === call.id)
    if (!result) return []
    const reply = summarised[i] as AgentMessage & { usage?: unknown }
    return [{ ...reply, content: [call], stopReason: 'toolUse', usage: ZERO_USAGE } as unknown as AgentMessage, result]
  }
  return []
}

export function compactedHistory(plan: CompactionPlan, summary: string): AgentMessage[] {
  return [...plan.system, withSummary(plan.carrier, summary, plan.inTurn), ...plan.todos, ...plan.rest]
}

export function splitSummary(m: UserMessage): { summary: string | null; message: UserMessage } {
  if (typeof m.content === 'string') return { summary: null, message: m }
  const block = m.content.find((c): c is TextContent => c.type === 'text' && c.text.startsWith(SUMMARY_OPEN))
  if (!block) return { summary: null, message: m }
  const summary = block.text.slice(SUMMARY_OPEN.length, block.text.lastIndexOf(SUMMARY_CLOSE)).trim().replace(PREAMBLE, '').replace(PREAMBLE_IN_TURN, '').trim()
  return { summary, message: { ...m, content: m.content.filter((c) => c !== block) } }
}

export function datedSummaries(messages: AgentMessage[], at: number): AgentMessage[] {
  if (!at) return messages
  let out: AgentMessage[] | null = null
  messages.forEach((m, i) => {
    if (m.role !== 'user' || m.timestamp >= at || typeof m.content === 'string' || !m.content.some((c) => c.type === 'text' && c.text.startsWith(SUMMARY_OPEN))) return
    out ??= messages.slice()
    out[i] = { ...m, timestamp: at }
  })
  return out ?? messages
}

export function withSummary(m: UserMessage, summary: string, inTurn = false): UserMessage {
  const block: TextContent = {
    type: 'text',
    text: `${SUMMARY_OPEN}\n${inTurn ? PREAMBLE_IN_TURN : PREAMBLE}\n\n${summary}\n${SUMMARY_CLOSE}`
  }
  const inner = splitSummary(m).message.content
  const rest: (TextContent | ImageContent)[] = typeof inner === 'string' ? [{ type: 'text', text: inner }] : inner
  return { ...m, content: [block, ...rest] }
}

const SYSTEM = `You write context checkpoints: structured summaries of a conversation between a user and an AI coding assistant, used by another model to continue the work seamlessly. Be specific: keep exact file paths, function names, commands, error messages, decisions and numbers. Do not continue the conversation or answer questions in it.`

const FORMAT = `Use exactly this format:

## Goal
[What the user is trying to accomplish — several items if the conversation covers several tasks.]

## Constraints & Preferences
- [Requirements or preferences the user stated, or "(none)"]

## Progress
### Done
- [x] [Completed work, including files created or changed]
### In Progress
- [ ] [Current work]
### Blocked
- [Open problems, or "(none)"]

## Key Decisions
- **[Decision]**: [Why]

## Next Steps
1. [What should happen next, in order]

## Critical Context
- [Data, snippets, paths or references needed to continue, or "(none)"]`

export async function summarize(
  providers: ProviderService,
  model: ModelRef,
  messages: AgentMessage[],
  opts: { previous?: string | null; instructions?: string; signal?: AbortSignal; contextWindow?: number } = {}
): Promise<string> {
  const room = Math.max(4000, Math.round((opts.contextWindow ?? 32_768) * 0.55))
  const chunks: AgentMessage[][] = [[]]
  let size = 0
  for (const m of messages) {
    const t = estimateTokens(m)
    if (size + t > room && chunks.at(-1)!.length) {
      chunks.push([])
      size = 0
    }
    chunks.at(-1)!.push(m)
    size += t
  }
  let previous = opts.previous ?? null
  for (const chunk of chunks) previous = await summarizeChunk(providers, model, chunk, { ...opts, previous, room })
  return previous!
}

async function summarizeChunk(
  providers: ProviderService,
  model: ModelRef,
  messages: AgentMessage[],
  opts: { previous?: string | null; instructions?: string; signal?: AbortSignal; room: number }
): Promise<string> {
  let transcript = serializeConversation(messages.filter((m): m is Message => m.role === 'user' || m.role === 'assistant' || m.role === 'toolResult'))
  const maxChars = opts.room * 4
  if (transcript.length > maxChars) transcript = `${transcript.slice(0, maxChars * 0.6)}\n\n[… ${transcript.length - maxChars} characters omitted …]\n\n${transcript.slice(-maxChars * 0.4)}`
  const prompt = [
    opts.previous ? `<previous-summary>\n${opts.previous}\n</previous-summary>\n\nThe conversation below continues from that summary. Merge both into one updated summary.\n` : '',
    `<conversation>\n${transcript}\n</conversation>`,
    '',
    FORMAT,
    opts.instructions?.trim() ? `\nAlso follow these instructions from the user: ${opts.instructions.trim()}` : ''
  ].join('\n')
  const { text } = await providers.complete(model, { system: SYSTEM, prompt, maxTokens: 4000, temperature: 0.2, thinking: 'off', signal: opts.signal })
  const summary = text.trim()
  if (!summary) throw new Error('The model returned an empty summary')
  return summary
}
