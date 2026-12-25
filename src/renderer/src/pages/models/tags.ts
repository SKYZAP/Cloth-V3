import type { HubModel, LemonadeModel } from '@shared/types'
import { lemonadeRole } from '@shared/lemonade'
import type { LocalChoice } from '@shared/local-plan'
import type { Row } from './table'

export type Tag = 'chat' | 'tools' | 'images' | 'thinking' | 'search' | 'speech'

export const TAG_LABEL: Record<Tag, string> = { chat: 'Chat', tools: 'Tools', images: 'Images', thinking: 'Thinking', search: 'Search', speech: 'Speech' }

const ORDER: Tag[] = ['chat', 'tools', 'images', 'thinking', 'search', 'speech']

export const only = (has: Partial<Record<Tag, unknown>>): Tag[] => ORDER.filter((t) => !!has[t])

export function rowTags(row: Row): Tag[] {
  const caps = new Set(row.caps)
  const other = caps.has('embedding') || caps.has('image')
  return only({ chat: !other, tools: caps.has('tools'), images: caps.has('vision') || caps.has('image'), thinking: caps.has('reasoning'), search: caps.has('embedding') })
}

export function lemonadeTags(m: LemonadeModel): Tag[] {
  const role = lemonadeRole(m)
  const labels = m.labels.map((l) => l.toLowerCase())
  if (role === 'image') return ['images']
  if (role === 'embedding' || role === 'reranking') return ['search']
  if (role === 'other') return labels.some((l) => /transcription|tts|speech|audio/.test(l)) || /whisper|moonshine|kokoro/.test(m.recipe ?? '') ? ['speech'] : []
  return only({ chat: true, tools: labels.includes('tool-calling') || labels.includes('tools'), images: labels.includes('vision') || m.mmproj, thinking: labels.includes('reasoning') })
}

const SEARCH_MODEL = /embed|bge-|e5-|rerank/i

export function hubTags(m: HubModel): Tag[] {
  if (m.image) return ['images']
  if (SEARCH_MODEL.test(m.id)) return ['search']
  return only({ chat: true, images: /(?:^|[-_ ])(?:vl|vision)(?:[-_ ]|$)/i.test(m.name), thinking: m.reasoning })
}

export const choiceTags = (c: LocalChoice): Tag[] => only({ chat: true, tools: c.tools, images: c.vision, thinking: c.featured })

export const joinTags = (...lists: Tag[][]): Tag[] => ORDER.filter((t) => lists.some((l) => l.includes(t)))
