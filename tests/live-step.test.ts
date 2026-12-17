import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { toUiMessages } from '../src/main/agent/chat-messages'

const user = { role: 'user', content: [{ type: 'text', text: 'Fix the bug' }], timestamp: 1 } as unknown as AgentMessage
const call = (stopReason?: string) =>
  ({
    role: 'assistant',
    content: [{ type: 'toolCall', id: 'c1', name: 'write', arguments: { path: 'src/App.tsx' } }],
    ...(stopReason ? { stopReason } : {}),
    model: 'm',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } },
    timestamp: 2
  }) as unknown as AgentMessage

const traceOf = (messages: AgentMessage[], pending?: Set<string>, streaming?: AgentMessage) => {
  const block = toUiMessages(messages, pending, undefined, streaming)[1].blocks[0]
  if (block.type !== 'tool') throw new Error('no tool')
  return block.trace
}

describe('a tool call while it is written and run', () => {
  it('is being written while the reply streams in, with what has arrived of its arguments', () => {
    const streaming = call()
    expect(traceOf([user, streaming], new Set(), streaming)).toMatchObject({ status: 'running', writing: true, args: { path: 'src/App.tsx' } })
  })

  it('is running, not being written, once it has started', () => {
    const streaming = call()
    const t = traceOf([user, streaming], new Set(['c1']), streaming)
    expect(t.status).toBe('running')
    expect(t.writing).toBeUndefined()
  })

  it('carries when its reply began, so live timers count from there', () => {
    expect(traceOf([user, call('toolUse')]).startedAt).toBe(2)
  })

  it('shows a hand-off as an agent run before the agent has reported anything', () => {
    const task = (stopReason?: string) =>
      ({ ...(call(stopReason) as object), content: [{ type: 'toolCall', id: 'c1', name: 'task', arguments: { description: 'Review the diff', access: 'writer', agent: 'Code reviewer' } }] }) as unknown as AgentMessage
    // Running now (pending), or still being written.
    expect(traceOf([user, task('toolUse')], new Set(['c1'])).subagent).toEqual({ role: 'worker', access: 'writer', agent: 'Code reviewer', description: 'Review the diff', blocks: [], running: true })
    const writing = task()
    expect(traceOf([user, writing], new Set(), writing).subagent).toMatchObject({ description: 'Review the diff', running: true })
    // A reply in history that was cut off mid-call (Cloth closed) isn't shown as an agent still starting.
    expect(traceOf([user, task('toolUse')], new Set()).subagent).toBeUndefined()
    expect(traceOf([user, task('stop')]).subagent).toBeUndefined()
  })

  it('still reads as failed in a saved reply that ended without running it', () => {
    expect(traceOf([user, call('stop')])).toMatchObject({ status: 'error' })
  })
})
