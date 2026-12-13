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
