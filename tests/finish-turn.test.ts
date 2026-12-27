import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { fauxAssistantMessage, fauxToolCall, type TranscriptContext } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import { lastReplyText } from '../src/main/agent/chat-replies'
import { checkMessage, exactTexts } from '../src/main/agent/finish-turn'
import { newOpenSpecRun } from '../src/main/agent/openspec'
import type { ChatSession } from '../src/shared/types'
import { makeServices, until } from './helpers'

const todo = readFileSync(join(__dirname, '..', 'bench', 'tasks', 'todo', 'prompt.txt'), 'utf8')
const REQUEST = 'Add a version check. A newer file prints `Unsupported file version: <n>` and exits 1.'

let faux: ReturnType<typeof registerFauxProvider> | null = null
afterEach(() => {
  faux?.unregister()
  faux = null
})

type Reply = ReturnType<typeof fauxAssistantMessage>
const write = () => fauxAssistantMessage([fauxToolCall('write', { path: 'a.txt', content: 'hello\n' })], { stopReason: 'toolUse' })
const say = (text: string) => fauxAssistantMessage(text)

async function chat(request: string, replies: Reply[], patch: Partial<ChatSession> = {}) {
  const { services: s } = makeServices()
  s.settings.update({ aiTitles: false })
  const provider = s.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
  const { id } = s.chat.create({ model: { providerId: provider.id, modelId: 'faux-1' }, workspace: mkdtempSync(join(tmpdir(), 'cloth-finish-')), knowledgeEnabled: false, skillsEnabled: false, customTools: false })
  s.chat.update(id, { permissions: 'auto', ...patch })
  const seen: string[] = []
  faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
  faux.setResponses(
    Array.from({ length: 12 }, () => (ctx: TranscriptContext) => {
      seen.push(JSON.stringify(ctx.messages.filter((m) => m.role === 'user')))
      return replies.shift() ?? say('Nothing left')
    })
  )
  const send = async (text: string) => {
    await s.chat.send(id, text)
    await until(() => !s.chat.isRunning(id))
  }
  await send(request)
  return { s, id, seen, send, asked: () => seen.filter((x) => x.includes('<output-check>')).length }
}

describe('the exact texts in a request', () => {
  it('finds messages and formats, and leaves out commands, code and names', () => {
    const texts = exactTexts(todo)
    expect(texts).toEqual(expect.arrayContaining(['Added #<id>: <text>', 'Invalid due date: <value> (use YYYY-MM-DD)', 'Invalid tag: <value>', 'Unsupported todo file version: <n>', 'No matching tasks.', '[ ] #<id> <text>']))
    expect(texts.filter((t) => /^todo |--due YYYY|npm/.test(t))).toEqual([])
    expect(exactTexts('Print one message starting with "line N: " and the reason.')).toEqual(['line N: '])
    expect(exactTexts('Run `npm run build`, then rename `invoiceTotals` in `src/a file.ts` and tidy "the old bits".')).toEqual([])
    expect(exactTexts('It prints:\n```\nBig Example Output\n```')).toEqual([])
  })
})

describe('finishing a chat turn', () => {
  it('asks once for a comparison when the request gives exact texts and files changed', async () => {
    const t = await chat(REQUEST, [write(), say('Built it.'), say('Ran it: the wording matches.')])
    expect(t.seen).toHaveLength(3)
    expect(t.asked()).toBe(1)
    expect(t.seen[2]).toContain('- Unsupported file version: <n>')
    const shown = t.s.chat.messages(t.id)
    expect(shown.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(JSON.stringify(shown)).not.toContain('output-check')
    expect(shown[1].blocks.at(-1)).toEqual({ type: 'text', text: 'Built it.\n\nRan it: the wording matches.' })
  })

  it('lets the model fix what the comparison finds without asking again', async () => {
    const t = await chat(REQUEST, [write(), say('Built it.'), fauxAssistantMessage([fauxToolCall('write', { path: 'b.txt', content: 'x\n' })], { stopReason: 'toolUse' }), say('Fixed the prefix.')])
    expect(t.seen).toHaveLength(4)
    expect(t.seen[3].split('<output-check>')).toHaveLength(2)
  })

  it('stays out of the way when there is nothing to compare', async () => {
    expect((await chat('Tidy up the notes in a.txt', [write(), say('Done.')])).asked()).toBe(0)
    expect((await chat(REQUEST, [say('Which file do you mean?')])).asked()).toBe(0)
    expect((await chat(REQUEST, [write(), say('Done.')], { openspec: newOpenSpecRun() })).asked()).toBe(0)
    expect((await chat(REQUEST, [write(), say('Done.')], { workflow: { kind: 'spec-ship', stage: 'build', slug: null } })).asked()).toBe(0)
  })

  it('uses the first request when a plan is approved', async () => {
    const t = await chat(REQUEST, [say('Here is the plan.'), write(), say('Built it.'), say('Matches.')], { permissions: 'plan' })
    expect(t.asked()).toBe(0)
    await t.s.chat.approvePlan(t.id, 'auto')
    await until(() => !t.s.chat.isRunning(t.id))
    expect(t.asked()).toBe(1)
  })

  it('keeps the summary in the text other chats and notices get', async () => {
    const reply = (text: string) => ({ ...say(text), role: 'assistant' as const })
    expect(lastReplyText([reply('Built it.'), checkMessage(['No tasks.']), reply('Matches.')])).toBe('Built it.\n\nMatches.')
    expect(lastReplyText([reply('Older'), { role: 'user', content: 'More', timestamp: 1 }, reply('Newer')])).toBe('Newer')
  })

  it('still learns a standing instruction from the request', async () => {
    const t = await chat(`${REQUEST} Always keep the changelog in British English.`, [write(), say('Built it.'), say('Matches.')])
    expect(t.asked()).toBe(1)
    expect(JSON.stringify(t.s.memories.list('repo', t.s.chat.get(t.id).workspace!))).toContain('British English')
  })
})
