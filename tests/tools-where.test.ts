import { describe, expect, it } from 'vitest'
import { describeBuiltins } from '../src/main/agent/tools'
import { TOOLS as SHARED } from '../src/main/mcp/server'

describe('where tools work', () => {
  it('marks every built-in, and "apps" matches what Cloth’s MCP server shares', () => {
    const shared = new Set(SHARED.map((t) => t.name))
    for (const t of describeBuiltins()) {
      expect(t.where, t.name).toBeDefined()
      expect(t.where.chats, t.name).toBe(true)
      expect(t.where.apps, t.name).toBe(shared.has(t.name))
    }
    const by = Object.fromEntries(describeBuiltins().map((t) => [t.name, t.where]))
    for (const n of ['todo_write', 'ask_user', 'task']) expect(by[n]).toMatchObject({ subagents: false, flows: false })
    expect(by.lsp.flows).toBe(false)
  })
})
