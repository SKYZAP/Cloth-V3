import type { LemonadeModel } from './types'

/**
 * What Cloth can do with a Lemonade Server model. Lemonade serves many kinds of model; only chat, embedding and
 * image-generation models belong in Cloth's model lists. Rerankers are used by Knowledge search while loaded
 * (straight from Lemonade, not as a provider model). Speech, video, classification and upscaling models have no use
 * in Cloth yet: they're listed on Models › Local but never offered as chat or image models.
 */
export type LemonadeRole = 'chat' | 'embedding' | 'image' | 'reranking' | 'other'

const OTHER_LABELS = ['transcription', 'realtime-transcription', 'tts', 'speech', 'audio', 'classification', 'upscaling', 'video']
const OTHER_RECIPES = ['whispercpp', 'moonshine', 'kokoro']

export function lemonadeRole(m: Pick<LemonadeModel, 'id' | 'labels' | 'recipe'>): LemonadeRole {
  const labels = m.labels.map((l) => l.toLowerCase())
  if (labels.includes('reranking') || /rerank/i.test(m.id)) return 'reranking'
  if (labels.includes('embeddings') || labels.includes('embedding') || /embed/i.test(m.id)) return 'embedding'
  if (labels.some((l) => OTHER_LABELS.includes(l)) || (m.recipe && OTHER_RECIPES.includes(m.recipe))) return 'other'
  if (labels.includes('image') || m.recipe === 'sd-cpp') return 'image'
  return 'chat'
}

/**
 * The id Lemonade lists a model under. Models you add are registered as `user.<name>`, but Lemonade's model list
 * (and so Cloth's) drops the `user.` prefix; load and pull take either.
 */
export const lemonadeListId = (name: string): string => name.replace(/^user\./, '')

/** A short line on what Cloth uses a loaded non-chat model for. */
export const LEMONADE_ROLE_USE: Record<Exclude<LemonadeRole, 'chat'>, string> = {
  embedding: 'Knowledge can use it to embed documents: pick it as a collection’s embedding model.',
  image: 'Chats and Models › Library › Generate an image can make pictures with it.',
  reranking: 'While it’s loaded, Knowledge search reranks its results with it.',
  other: 'Cloth doesn’t use this kind of model yet. Other apps can call it through Lemonade’s API.'
}

/**
 * Smallest context a Cloth chat works in. Its instructions and tools take ~13K tokens before the first message, and
 * each reply is capped at the window minus the prompt minus a 4K safety margin (pi-ai's clampMaxTokensToContext),
 * so below ~24K a reply gets a handful of tokens, or just one, and stops without an error.
 */
export const CHAT_MIN_CONTEXT = 24576
export const CHAT_MIN_CONTEXT_HINT = 'Too small for Cloth’s chats: their instructions and tools take about 13K tokens, so replies get cut off after a word or two. Use 32K.'

/** Structured llama.cpp flags stored inside Lemonade's `llamacpp_args` string. */
export interface LemonadeLlamaArgs {
  flashAttention: boolean
  kvQuant: 'f16' | 'q8_0' | 'q4_0'
  cacheReuse?: number
  temp?: number
  topP?: number
  topK?: number
  minP?: number
  reasoningPreserve: boolean
  /** Remaining unrecognized flags preserved verbatim (excluding Lemonade-owned router flags). */
  extra: string
}

/** Flags owned by Lemonade's router that must not be passed in `llamacpp_args`. */
const RESTRICTED_VALUE_FLAGS = new Set(['-m', '--model', '--port', '--ctx-size', '-c', '-ngl', '--n-gpu-layers', '--mmproj', '--host'])
const RESTRICTED_BOOL_FLAGS = new Set(['--jinja'])

function tokenizeArgs(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  let started = false
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      started = true
    } else if (/\s/.test(ch)) {
      if (started) out.push(cur)
      cur = ''
      started = false
    } else {
      cur += ch
      started = true
    }
  }
  if (started) out.push(cur)
  return out
}

function quoteArg(token: string): string {
  return /\s/.test(token) ? `"${token.replace(/"/g, '\\"')}"` : token
}

/** Parse Lemonade's `llamacpp_args` string into structured inspector controls + preserved extra flags. */
export function parseLemonadeLlamaArgs(raw: string | undefined | null): LemonadeLlamaArgs {
  const tokens = tokenizeArgs(raw ?? '')
  const out: LemonadeLlamaArgs = {
    flashAttention: true,
    kvQuant: 'f16',
    reasoningPreserve: false,
    extra: ''
  }
  const extra: string[] = []
  const parseNum = (s: string | undefined): number | undefined => {
    if (!s) return undefined
    const n = Number(s)
    return Number.isFinite(n) ? n : undefined
  }
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    const next = tokens[i + 1]
    if (RESTRICTED_VALUE_FLAGS.has(t)) {
      if (next !== undefined && !next.startsWith('-')) i++
      continue
    }
    if (RESTRICTED_BOOL_FLAGS.has(t)) continue
    if (t === '-fa' || t === '--flash-attn') {
      if (next === 'on' || next === 'off' || next === 'auto' || next === '1' || next === '0' || next === 'true' || next === 'false') {
        out.flashAttention = next !== 'off' && next !== '0' && next !== 'false'
        i++
      } else {
        out.flashAttention = true
      }
      continue
    }
    if (t === '-ctk' || t === '--cache-type-k' || t === '-ctv' || t === '--cache-type-v') {
      if (next === 'q8_0' || next === 'q4_0' || next === 'f16') {
        out.kvQuant = next
        i++
      }
      continue
    }
    if (t === '--cache-reuse') {
      const n = parseNum(next)
      if (n !== undefined) {
        out.cacheReuse = n
        i++
      }
      continue
    }
    if (t === '--temp') {
      const n = parseNum(next)
      if (n !== undefined) {
        out.temp = n
        i++
      }
      continue
    }
    if (t === '--top-p') {
      const n = parseNum(next)
      if (n !== undefined) {
        out.topP = n
        i++
      }
      continue
    }
    if (t === '--top-k') {
      const n = parseNum(next)
      if (n !== undefined) {
        out.topK = n
        i++
      }
      continue
    }
    if (t === '--min-p') {
      const n = parseNum(next)
      if (n !== undefined) {
        out.minP = n
        i++
      }
      continue
    }
    if (t === '--reasoning-preserve') {
      out.reasoningPreserve = true
      continue
    }
    extra.push(quoteArg(t))
  }
  out.extra = extra.join(' ')
  return out
}

/** Serialize structured llama.cpp options into a clean `llamacpp_args` string safe for Lemonade's router. */
export function buildLemonadeLlamaArgs(opts: Partial<LemonadeLlamaArgs>): string {
  const parts: string[] = []
  if (opts.flashAttention === false) parts.push('-fa', 'off')
  else if (opts.flashAttention === true) parts.push('-fa', 'on')
  if (opts.kvQuant && opts.kvQuant !== 'f16') parts.push('-ctk', opts.kvQuant, '-ctv', opts.kvQuant)
  if (opts.cacheReuse !== undefined && Number.isFinite(opts.cacheReuse) && opts.cacheReuse > 0) parts.push('--cache-reuse', String(Math.round(opts.cacheReuse)))
  if (opts.temp !== undefined && Number.isFinite(opts.temp)) parts.push('--temp', String(opts.temp))
  if (opts.topP !== undefined && Number.isFinite(opts.topP)) parts.push('--top-p', String(opts.topP))
  if (opts.topK !== undefined && Number.isFinite(opts.topK)) parts.push('--top-k', String(Math.round(opts.topK)))
  if (opts.minP !== undefined && Number.isFinite(opts.minP)) parts.push('--min-p', String(opts.minP))
  if (opts.reasoningPreserve) parts.push('--reasoning-preserve')
  if (opts.extra?.trim()) {
    const tokens = tokenizeArgs(opts.extra.trim())
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]
      if (RESTRICTED_VALUE_FLAGS.has(t)) {
        if (tokens[i + 1] !== undefined && !tokens[i + 1].startsWith('-')) i++
        continue
      }
      if (RESTRICTED_BOOL_FLAGS.has(t)) continue
      parts.push(quoteArg(t))
    }
  }
  return parts.join(' ').trim()
}

/** Whether a repo id, filename, or quant name indicates a PrismML ternary model (`PTQ1_0` / `PQ2_0`). */
export function isPrismTernaryRef(text: string | null | undefined): boolean {
  if (!text) return false
  return /(?:^|\/)prism-ml\/|\bPTQ1_0\b|\bPQ2_0\b|ternary[-_ ]?bonsai/i.test(text)
}

/** Build a valid Lemonade `user.<name>` model id from a human-readable model or file name. */
export function lemonadeUserModelName(raw: string): string {
  const stripped = raw
    .trim()
    .replace(/^user\./i, '')
    .replace(/\.gguf$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
  return `user.${stripped || 'local-model'}`
}
