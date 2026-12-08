import { describe, expect, it } from 'vitest'
import { chatsJson, chatsMarkdown, type ExportedChat } from '../src/main/agent/chat-export'
import type { ChatSession, UiMessage } from '../src/shared/types'

const session = (over: Partial<ChatSession> = {}): ChatSession =>
  ({ systemPrompt: '', permissions: 'manual', fileAccess: 'write', container: null, id: 'ses_1', title: 'Fix the login bug', model: { providerId: 'p1', modelId: 'mock-chat' }, workspace: 'C:/code/shop', projectId: 'prj_1', agentId: 'agt_1', createdAt: 0, updatedAt: 60_000, ...over }) as ChatSession

const messages: UiMessage[] = [
  { id: 'm1', role: 'user', createdAt: 0, blocks: [{ type: 'text', text: 'Why does login fail?' }], attachments: [{ kind: 'file', name: 'auth.ts', chars: 10 }] },
  {
    id: 'm2',
    role: 'assistant',
    createdAt: 1000,
    model: 'mock-chat',
    usage: { input: 100, output: 20, cached: 50, cost: 0.0012 },
    blocks: [
      { type: 'thinking', text: 'Check the token check.' },
      { type: 'tool', trace: { id: 't1', name: 'read_file', args: { path: 'auth.ts' }, status: 'ok', result: 'const x = ```fenced```', durationMs: 1500, references: [] } },
      { type: 'text', text: 'The token expiry is compared in seconds.' }
    ]
  }
]

describe('chat export', () => {
  const chats: ExportedChat[] = [{ session: session(), messages }]

  it('json_keeps_every_detail', () => {
    const out = JSON.parse(chatsJson(chats, '3.0.0', Date.UTC(2026, 0, 2)))
    expect(out).toMatchObject({ format: 'cloth.chats', version: 1, app: '3.0.0', exportedAt: '2026-01-02T00:00:00.000Z' })
    expect(out.chats[0].session.title).toBe('Fix the login bug')
    expect(out.chats[0].messages[1].blocks[1].trace.result).toBe('const x = ```fenced```')
  })

  it('markdown_has_settings_conversation_and_tool_calls', () => {
    const md = chatsMarkdown(chats, { agents: { agt_1: 'Bob' }, projects: { prj_1: 'Shop' } })
    expect(md).toContain('# Fix the login bug')
    expect(md).toContain('| Agent | Bob |')
    expect(md).toContain('| Project | Shop |')
    expect(md).toContain('| Folder | C:/code/shop |')
    expect(md).toContain('Attached: auth.ts')
    expect(md).toContain('<summary>Thinking</summary>')
    expect(md).toContain('<summary>Tool: read_file (ok, 1.5s)</summary>')
    // A result with backticks gets a longer fence, so it can't break out.
    expect(md).toContain('````\nconst x = ```fenced```\n````')
    expect(md).toContain('The token expiry is compared in seconds.')
    expect(md).toContain('2 messages, 170 tokens, $0.0012')
  })

  it('markdown_separates_several_chats', () => {
    const md = chatsMarkdown([...chats, { session: session({ id: 'ses_2', title: 'Empty one', agentId: null }), messages: [] }])
    expect(md).toContain('# Empty one')
    expect(md).toContain('| Agent | Default |')
    expect(md).toContain('_No messages yet._')
  })
})
