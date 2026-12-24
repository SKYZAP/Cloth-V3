import { afterEach, describe, expect, it, vi } from 'vitest'
import { loggedFetch } from '../src/main/core/sent-log'
import { StrongerOffers } from '../src/main/agent/stronger'
import type { Settings, UiMessage } from '@shared/types'
import { makeServices, until } from './helpers'

afterEach(() => vi.unstubAllGlobals())

function setUp(ask: Settings['askBeforeSending'] = 'never') {
  const made = makeServices()
  made.services.settings.update({ askBeforeSending: ask })
  const chat = made.services.chat.create({}).id
  made.services.chat.update(chat, { title: 'Trip' })
  const inChat = <T>(run: () => T) => made.services.providers.usage.run({ source: 'chat', ref: chat }, run)
  return { ...made, sent: made.services.sent, approvals: made.services.approvals, chat, inChat }
}

const page = { to: 'https://news.example/story?token=abc#x', kind: 'web', what: 'A page address', why: 'Reading a web page', bytes: 40 } as const

describe('the list of what was sent', () => {
  it('keeps the place, the reason, the size and the chat, but not the address', () => {
    const { sent, chat, inChat } = setUp()
    inChat(() => sent.record(page))
    expect(sent.list()).toMatchObject([{ host: 'news.example', why: 'Reading a web page', bytes: 40, times: 1, chatId: chat, chatTitle: 'Trip', network: 'internet' }])
    expect(JSON.stringify(sent.list())).not.toContain('abc')
  })

  it('leaves out this computer and marks the local network', () => {
    const { sent } = setUp()
    for (const to of ['http://localhost:1234/v1', 'http://127.0.0.1:80', 'http://[::1]:9/', 'not an address']) sent.record({ ...page, to })
    sent.record({ ...page, to: 'http://192.168.1.20:11434' })
    expect(sent.list().map((e) => [e.host, e.network])).toEqual([['192.168.1.20', 'lan']])
  })

  it('joins repeats, filters, exports safely, counts and clears', () => {
    const { sent, inChat } = setUp()
    inChat(() => {
      sent.record({ ...page, kind: 'model' })
      sent.record({ ...page, kind: 'model' })
    })
    sent.record({ ...page, kind: 'cloth', why: '=1+1' })
    expect(sent.list('chats')).toMatchObject([{ times: 2, bytes: 80 }])
    expect(sent.list('cloth')).toHaveLength(1)
    expect(sent.summary()).toMatchObject({ chats: 1, total: 2 })
    expect(sent.csv()).toContain("'=1+1")
    sent.clear()
    expect(sent.summary()).toEqual({ chats: 0, total: 0, since: null })
  })

  it('stays under 2,100 rows', () => {
    const { sent } = setUp()
    for (let i = 0; i < 2200; i++) sent.record({ ...page, to: `https://h${i}.example` })
    expect(sent.summary().total).toBeLessThanOrEqual(2100)
  })

  it('sees a real request to a model provider, once', async () => {
    const { services, sent, inChat } = setUp()
    const base = vi.fn(async () => new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] })))
    vi.stubGlobal('fetch', loggedFetch(base, sent, () => new Set()))
    const p = services.providers.create({ name: 'Cloud', kind: 'openai-compatible', baseUrl: 'https://models.example/v1', apiKey: 'sk-secret' })
    await inChat(() => services.providers.embed({ providerId: p.id, modelId: 'embed-1' }, ['hello']))
    expect(base).toHaveBeenCalledOnce()
    expect(sent.list()).toMatchObject([{ host: 'models.example', kind: 'model', why: 'Cloud model embed-1', times: 1 }])
    expect(JSON.stringify(sent.list())).not.toContain('sk-secret')
  })

  it('also sees requests nothing announced', async () => {
    const { sent } = setUp()
    const fetchIt = loggedFetch(async () => new Response('ok'), sent, () => new Set(['models.example']))
    await fetchIt('https://huggingface.co/api/models?search=private+words')
    await fetchIt('https://models.example/v1/images', { method: 'POST', body: '12345' })
    await fetchIt('http://127.0.0.1:1/x')
    expect(sent.list().map((e) => [e.host, e.kind, e.bytes]).sort()).toEqual([
      ['huggingface.co', 'cloth', 0],
      ['models.example', 'model', 5]
    ])
    expect(JSON.stringify(sent.list())).not.toContain('private')
  })
})

describe('asking a stronger model once', () => {
  const question = 'Why does the login test hang?'
  const answer = () => new Response(['data: {"id":"1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":"Await the call."},"finish_reason":"stop"}]}', 'data: [DONE]', ''].join('\n\n'), { headers: { 'content-type': 'text/event-stream' } })

  async function askOnce(which: 'cloud' | 'local') {
    const s = setUp()
    const { providers, settings, chat } = s.services
    const asked: string[] = []
    vi.stubGlobal('fetch', async (to: string | URL | Request) => {
      asked.push(new URL(to instanceof Request ? to.url : to).hostname)
      return answer()
    })
    const add = (baseUrl: string, ids: string[]) => {
      const p = providers.create({ name: ids[0], kind: 'openai-compatible', baseUrl, apiKey: 'sk-secret' })
      providers.setModels(p.id, ids.map((id) => ({ id, name: id, contextWindow: 32768, maxTokens: 4096, reasoning: false, vision: false, embedding: false })))
      return p.id
    }
    const local = add('http://127.0.0.1:9/v1', ['small-4b', 'large-70b'])
    const cloud = add('https://models.example/v1', ['big'])
    chat.update(s.chat, { model: { providerId: local, modelId: 'small-4b' } })
    const said: UiMessage[] = [{ id: 'm1', role: 'user', blocks: [{ type: 'text', text: question }], createdAt: 1 }]
    const sentToChat: string[] = []
    const offers = new StrongerOffers({
      providers: () => providers,
      settings: () => settings.get(),
      session: (id) => chat.get(id),
      messages: () => said,
      running: () => false,
      stop: () => undefined,
      send: async (_id, text) => void sentToChat.push(text),
      attributed: (_id, fn) => s.inChat(fn),
      emit: () => undefined
    })
    const offer = await offers.consider(s.chat, { kind: 'failing', problem: 'Timed out', times: 3 })
    await offers.ask(s.chat, offer!.id, which === 'cloud' ? { providerId: cloud, modelId: 'big' } : { providerId: local, modelId: 'large-70b' })
    expect(sentToChat.join()).toContain('Await the call.')
    return { ...s, asked }
  }

  it('lists a cloud model with where it went, why and how much', async () => {
    const { sent, asked, chat } = await askOnce('cloud')
    expect(asked).toEqual(['models.example'])
    const [entry, ...more] = sent.list()
    expect(more).toEqual([])
    expect(entry).toMatchObject({ host: 'models.example', kind: 'model', why: 'Cloud model big', network: 'internet', chatId: chat, times: 1 })
    expect(entry.bytes).toBeGreaterThan(question.length)
    expect(JSON.stringify(entry)).not.toMatch(/sk-secret|login test/)
  })

  it('does not list a model running on this computer', async () => {
    const { sent, asked } = await askOnce('local')
    expect(asked).toEqual(['127.0.0.1'])
    expect(sent.list()).toEqual([])
  })
})

describe('asking before something is sent', () => {
  const answer = async (s: ReturnType<typeof setUp>, decision: 'allow' | 'deny' | 'always') => {
    await until(() => s.approvals.list(s.chat).length)
    const [asked] = s.approvals.list(s.chat)
    s.approvals.resolve(asked.id, decision)
    return asked
  }
  const send = (s: ReturnType<typeof setUp>, over: Partial<Parameters<typeof s.sent.send>[0]> = {}) => s.inChat(() => s.sent.send({ ...page, ...over }, async () => 'sent'))

  it('sends nothing when the answer is no', async () => {
    const s = setUp('chat')
    const result = send(s).catch((e: Error) => e.message)
    expect((await answer(s, 'deny')).risk).toContain('news.example')
    expect(await result).toContain('Nothing was sent')
    expect(s.sent.list()).toEqual([])
  })

  it('asks once per chat and place, or every time', async () => {
    const once = setUp('chat')
    const first = send(once)
    await answer(once, 'allow')
    expect([await first, await send(once)]).toEqual(['sent', 'sent'])

    const each = setUp('each')
    for (let i = 0; i < 2; i++) {
      const run = send(each)
      await answer(each, 'allow')
      expect(await run).toBe('sent')
    }
  })

  it('does not ask for the local network, this computer, or work with nobody to ask', async () => {
    const s = setUp('each')
    expect(await send(s, { to: 'http://192.168.1.4/x' })).toBe('sent')
    expect(await send(s, { to: 'http://localhost:9' })).toBe('sent')
    expect(await s.sent.send(page, async () => 'sent')).toBe('sent')
    expect(s.approvals.listAll()).toEqual([])
  })

  it('stops a cloud model before the request leaves', async () => {
    const s = setUp('each')
    const leaves = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', leaves)
    const p = s.services.providers.create({ name: 'Cloud', kind: 'openai-compatible', baseUrl: 'https://models.example/v1', apiKey: 'k' })
    s.services.providers.setModels(p.id, [{ id: 'm', name: 'm', contextWindow: 8000, maxTokens: 100, reasoning: false, vision: false, embedding: false }])
    const run = s.inChat(() => s.services.providers.complete({ providerId: p.id, modelId: 'm' }, { prompt: 'hi' })).catch((e: Error) => e.message)
    await answer(s, 'deny')
    expect(String(await run)).toContain('Nothing was sent')
    expect(leaves).not.toHaveBeenCalled()
  })
})
