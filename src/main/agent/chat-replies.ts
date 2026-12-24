import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ModelRef, UiBlock, UiMessage } from '@shared/types'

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
  const m = messages.findLast((x) => x.role === 'assistant') as AssistantMessage | undefined
  return (m?.content ?? []).flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n')
}

export function filesSinceWorkflowStart(ui: UiMessage[]): string[] {
  const start = Math.max(0, ui.findLastIndex((m) => m.workflowStage === 'grill'))
  const out = new Set<string>()
  const walk = (blocks: UiBlock[]) => {
    for (const b of blocks) {
      if (b.type !== 'tool') continue
      for (const c of b.trace.changes ?? []) if (!c.undone) out.add(c.path)
      if (b.trace.subagent) walk(b.trace.subagent.blocks)
    }
  }
  for (const m of ui.slice(start)) walk(m.blocks)
  return [...out]
}
