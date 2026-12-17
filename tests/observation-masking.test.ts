import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { JsonObject } from '@earendil-works/pi-ai'
import { maskStaleObservations } from '../src/main/agent/strip'
import { pruneScreenshots } from '../src/main/computer/prune'

function assistantCall(id: string, name: string, args: JsonObject, ts: number): AgentMessage {
  return {
    role: 'assistant',
    content: [{ type: 'toolCall', id, name, arguments: args }],
    api: 'openai-completions',
    provider: 'test',
    model: 'test',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: 'toolUse',
    timestamp: ts
  }
}

function toolResult(id: string, name: string, text: string, ts: number): AgentMessage {
  return {
    role: 'toolResult',
    toolCallId: id,
    toolName: name,
    content: [{ type: 'text', text }],
    isError: false,
    timestamp: ts
  }
}

describe('Prompt caching and observation masking', () => {
  it('elides duplicate read results for the same file and masks stale large tool outputs while keeping recent & interactive tools', () => {
    const big = 'x'.repeat(2500)
    const msgs: AgentMessage[] = [
      { role: 'user', content: [{ type: 'text', text: 'Inspect the repo' }], timestamp: 1 },
      assistantCall('c1', 'read', { path: 'src/a.ts' }, 2),
      toolResult('c1', 'read', `OLD_CONTENT\n${big}`, 3),
      assistantCall('c2', 'grep', { pattern: 'foo' }, 4),
      toolResult('c2', 'grep', `GREP_MATCHES\n${big}`, 5),
      assistantCall('c3', 'ask_user', { question: 'Proceed?' }, 6),
      toolResult('c3', 'ask_user', `IMPORTANT_USER_ANSWER\n${big}`, 7),
      assistantCall('c4', 'read', { path: 'src/a.ts' }, 8),
      toolResult('c4', 'read', `NEW_CONTENT\n${big}`, 9),
      assistantCall('c5', 'ls', { path: '.' }, 10),
      toolResult('c5', 'ls', 'file1.ts\nfile2.ts', 11)
    ]

    const res = maskStaleObservations(msgs, { keepRecentTools: 2, minChars: 1200, maskStale: true })
    expect(res.deduped).toBe(1)
    expect(res.masked).toBe(1)

    const t1 = (res.messages[2] as { content: { type: string; text: string }[] }).content[0].text
    const t2 = (res.messages[4] as { content: { type: string; text: string }[] }).content[0].text
    const t3 = (res.messages[6] as { content: { type: string; text: string }[] }).content[0].text
    const t4 = (res.messages[8] as { content: { type: string; text: string }[] }).content[0].text

    expect(t1).toContain('omitted — a newer read appears later')
    expect(t2).toContain('earlier grep output omitted')
    // Interactive tool output is never masked
    expect(t3).toContain('IMPORTANT_USER_ANSWER')
    // Latest read of src/a.ts is preserved in full
    expect(t4).toContain('NEW_CONTENT')
  })

  it('prunes screenshots in waves when batch > 0 so prompt-cache prefix stays stable', () => {
    const shot = (n: number): AgentMessage => ({
      role: 'toolResult',
      toolCallId: `s${n}`,
      toolName: 'computer',
      content: [
        { type: 'text', text: `shot ${n}` },
        { type: 'image', data: 'AAAA', mimeType: 'image/png' }
      ],
      isError: false,
      timestamp: n
    })
    const countImages = (ms: AgentMessage[]) =>
      ms.filter((m) => m.role === 'toolResult' && m.content.some((c) => c.type === 'image')).length

    // keep=3, batch=3: 4 or 5 screenshots -> keep all (wait for wave of 3 to accumulate)
    expect(countImages(pruneScreenshots([shot(1), shot(2), shot(3), shot(4)], 3, 3))).toBe(4)
    expect(countImages(pruneScreenshots([shot(1), shot(2), shot(3), shot(4), shot(5)], 3, 3))).toBe(5)
    // 6 screenshots -> prune oldest 3 in one wave, leaving 3
    expect(countImages(pruneScreenshots([shot(1), shot(2), shot(3), shot(4), shot(5), shot(6)], 3, 3))).toBe(3)
  })
})
