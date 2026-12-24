import type { AssistantMessage } from '@earendil-works/pi-ai'

export function textOf(message: AssistantMessage): string {
  return message.content
    .filter((b) => b.type === 'text')
    .map((b) => (b as { text: string }).text)
    .join('')
}

export const callsTool = (message: AssistantMessage) => message.content.some((b) => b.type === 'toolCall')

export function hasThinking(message: AssistantMessage): boolean {
  return message.content.some((b) => b.type === 'thinking' && b.thinking.trim()) || /<think>/.test(textOf(message))
}

export function stripThinkTags(text: string): string {
  return text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim()
}

export function rejectsTemperature(error: string | undefined): boolean {
  if (!error || !/temperature/i.test(error)) return false
  return /unsupported|not supported|does not support|only the default|not allowed|invalid/i.test(error)
}
