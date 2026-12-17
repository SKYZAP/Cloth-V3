import { describe, expect, it } from 'vitest'
import { makeServices } from './helpers'

describe('Scoped memory and cross-chat session search', () => {
  it('saves, deduplicates, recalls scoped memories and distills explicit directives', () => {
    const { services } = makeServices()
    const m1 = services.memories.save({ scope: 'global', scopeId: 'global', content: 'Prefer TypeScript strict mode', tags: ['ts'] })
    const m1dup = services.memories.save({ scope: 'global', scopeId: 'global', content: 'Prefer TypeScript strict mode', tags: ['ts', 'style'] })
    expect(m1dup.id).toBe(m1.id)
    services.memories.save({ scope: 'repo', scopeId: '/work/app', content: 'Run vitest with BypassSandbox on Windows', tags: ['test'] })

    const hits = services.memories.search({
      query: 'vitest Windows',
      scopes: [
        { scope: 'global', scopeId: 'global' },
        { scope: 'repo', scopeId: '/work/app' }
      ]
    })
    expect(hits[0]?.content).toContain('vitest')

    const distilled = services.memories.distillFromMessages(
      'ses_1',
      [{ role: 'user', content: 'Please always format dates in ISO-8601 UTC format.', timestamp: Date.now() }],
      { scope: 'global', scopeId: 'global' }
    )
    expect(distilled.length).toBe(1)
    expect(distilled[0].content.toLowerCase()).toContain('iso-8601')
  })

  it('does not auto-distill meta-commands like "remember all these key details" or turns where memory_save already ran', () => {
    const { services } = makeServices()
    const now = Date.now()

    // 1. Exact user repro: user asks to remember prior chat details, assistant invokes memory_save.
    const withToolSave = services.memories.distillFromMessages(
      'ses_game',
      [
        { role: 'user', content: 'remember all these key details in memory', timestamp: now },
        {
          role: 'assistant',
          content: [{ type: 'toolCall', id: 'tc1', name: 'memory_save', arguments: { scope: 'global', content: 'The First Descendant patch notes...' } }],
          api: 'openai-completions',
          provider: 'p',
          model: 'm',
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason: 'toolUse',
          timestamp: now + 1
        },
        {
          role: 'toolResult',
          toolCallId: 'tc1',
          toolName: 'memory_save',
          content: [{ type: 'text', text: 'Saved [global] memory' }],
          isError: false,
          timestamp: now + 2
        }
      ],
      { scope: 'global', scopeId: 'global' }
    )
    expect(withToolSave).toHaveLength(0)

    // 2. Meta/anaphoric commands without self-contained facts must never be auto-distilled even without tool calls.
    for (const prompt of [
      'remember all these key details in memory',
      'please remember this for later chats',
      'remember what we just discussed above',
      'remember the above summary in memory',
      'always remember those details please'
    ]) {
      const res = services.memories.distillFromMessages(
        'ses_meta',
        [{ role: 'user', content: prompt, timestamp: now }],
        { scope: 'global', scopeId: 'global' }
      )
      expect(res, `should skip meta-command: "${prompt}"`).toHaveLength(0)
    }

    // 3. Only inspects the latest user turn (so earlier deleted memories are not re-distilled on follow-up turns).
    const laterTurn = services.memories.distillFromMessages(
      'ses_later',
      [
        { role: 'user', content: 'Always use tabs instead of spaces in Go files.', timestamp: now },
        {
          role: 'assistant',
          content: [{ type: 'text', text: 'Got it.' }],
          api: 'openai-completions',
          provider: 'p',
          model: 'm',
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason: 'stop',
          timestamp: now + 1
        },
        { role: 'user', content: 'Thanks, now explain channels.', timestamp: now + 2 }
      ],
      { scope: 'global', scopeId: 'global' }
    )
    expect(laterTurn).toHaveLength(0)

    // 4. Genuine self-contained "remember that ..." directives still work when memory_save was NOT called.
    const concrete = services.memories.distillFromMessages(
      'ses_real',
      [{ role: 'user', content: 'Remember that our staging API runs on port 4040.', timestamp: now }],
      { scope: 'global', scopeId: 'global' }
    )
    expect(concrete).toHaveLength(1)
    expect(concrete[0].content).toContain('4040')
  })

  it('indexes and searches past chat transcripts via FTS5 session_search', () => {
    const { services } = makeServices()
    services.sessionSearch.indexSession('ses_old', 'Kubernetes ingress fix', [
      { role: 'user', content: 'Our nginx ingress returns 502 bad gateway on websocket upgrades', timestamp: 1 },
      { role: 'assistant', content: [{ type: 'text', text: 'Set proxy-read-timeout and Connection Upgrade headers.' }], api: 'openai-completions', provider: 'p', model: 'm', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'stop', timestamp: 2 }
    ])
    const hits = services.sessionSearch.search('websocket 502 gateway', { excludeSessionId: 'ses_cur' })
    expect(hits).toHaveLength(1)
    expect(hits[0].sessionId).toBe('ses_old')
    expect(hits[0].title).toBe('Kubernetes ingress fix')
  })
})
