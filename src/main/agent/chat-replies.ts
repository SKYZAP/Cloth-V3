import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ModelRef } from '@shared/types'
import { isOutputCheck } from './chat-text'

export function failedReply(model: ModelRef, error: string): AssistantMessage {
  return {
    role: 'assistant',
    content: [],
    api: 'openai-completions',
    provider: model.providerId,
    model: model.modelId,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: 'error',
    errorMessage: error,
    timestamp: Date.now()
  }
}

export function lastReplyText(messages: AgentMessage[]): string {
  const textOf = (list: AgentMessage[]) => {
    const m = list.findLast((x) => x.role === 'assistant') as AssistantMessage | undefined
    return (m?.content ?? []).flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n')
  }
  const asked = messages.findLastIndex((m) => m.role === 'user')
  const before = asked >= 0 && isOutputCheck(messages[asked]) ? textOf(messages.slice(0, asked)) : ''
  return [before, textOf(messages.slice(asked + 1))].filter(Boolean).join('\n\n')
}
