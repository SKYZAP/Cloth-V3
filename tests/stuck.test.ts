import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall, type TranscriptContext } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import type { ChatEvent, StuckOffer } from '../src/shared/types'
import { StuckWatch } from '../src/main/agent/stuck'
import { strongerModels } from '../src/main/agent/stronger'
import { makeServices, until } from './helpers'

let faux: ReturnType<typeof registerFauxProvider> | null = null
afterEach(() => {
  faux?.unregister()
  faux = null
})

describe('noticing that a model is stuck', () => {
  it('sees the same step failing three times, even with other work between', () => {
    const w = new StuckWatch()
    for (let i = 0; i < 3; i++) {
      expect(w.signal).toBeNull()
      w.step('bash', { command: 'npm test' }, true, 'fails')
      if (i < 2) w.step('edit', { path: 'a', n: i }, false, `edited ${i}`)
    }
    expect(w.signal).toMatchObject({ kind: 'retrying', times: 3, problem: 'fails' })
    w.step('bash', { command: 'npm test' }, false, 'passes')
    expect(w.signal).toBeNull()
  })

  it('sees three failures in a row, and forgets them when a step works', () => {
    const w = new StuckWatch()
    for (const p of ['a', 'b', 'c']) w.step('read', { path: p }, true, 'missing')
    expect(w.signal?.kind).toBe('failing')
    w.step('read', { path: 'd' }, false, 'text')
    expect(w.signal).toBeNull()
  })

  it('sees the same step with the same result three times, but not waiting', () => {
    const w = new StuckWatch()
    for (let i = 0; i < 3; i++) w.step('read', { path: 'a' }, false, 'same')
    expect(w.signal?.kind).toBe('looping')
    const waiting = new StuckWatch()
    for (let i = 0; i < 9; i++) waiting.step('shell_output', { id: 1 }, false, '')
    expect(waiting.signal).toBeNull()
  })

  it('does not blame the model for what the person denied', () => {
    const w = new StuckWatch()
    for (let i = 0; i < 5; i++) w.step('bash', { command: 'git push' }, true, 'The user declined this command.')
    expect(w.signal).toBeNull()
  })
})

const model = (id: string) => ({ id, name: id, contextWindow: 200_000, maxTokens: 2048, reasoning: false, vision: false, embedding: false })

function setup(opts: { url?: string; cloud?: boolean } = {}) {
  const env = makeServices()
  const root = mkdtempSync(join(tmpdir(), 'cloth-stuck-'))
  writeFileSync(join(root, 'app.ts'), 'export const answer = 41')
  writeFileSync(join(root, '.env'), 'TOKEN=very-secret')
  const local = env.services.providers.create({ name: 'Here', kind: 'openai-compatible', baseUrl: opts.url ?? 'http://127.0.0.1:1/v1' })
  env.services.providers.setModels(local.id, [model('small-4b')])
  const cloud = opts.cloud === false ? null : env.services.providers.create({ name: 'Far', kind: 'openai-compatible', baseUrl: 'https://models.example.com/v1', apiKey: 'test' })
  if (cloud) env.services.providers.setModels(cloud.id, [model('big')])
  const session = env.services.chat.create({ model: { providerId: local.id, modelId: 'small-4b' }, workspace: root, permissions: 'auto', knowledgeEnabled: false, skillsEnabled: false, customTools: false, subagents: false, codeIntel: false })
  faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
  const offers = () => env.events.flatMap((e) => (e.channel === 'chat' && (e.payload as ChatEvent).type === 'stuck' ? [(e.payload as { offer: StuckOffer | null }).offer] : []))
  return { ...env, root, session, cloud, offers }
}

const idle = (env: ReturnType<typeof setup>) => until(() => !env.services.chat.isRunning(env.session.id))
const offered = async (env: ReturnType<typeof setup>) => {
  await idle(env)
  await until(() => !!env.services.chat.stronger.get(env.session.id))
  return env.services.chat.stronger.get(env.session.id)!
}
const read = (path: string, id: string) => fauxAssistantMessage([fauxToolCall('read', { path }, { id })], { stopReason: 'toolUse' })
const failing = () => [read('app.ts', 'a'), read('.env', 'e'), read('gone.ts', '1'), read('gone.ts', '2'), read('gone.ts', '3'), fauxAssistantMessage('I give up.')]

describe('offering a stronger model', () => {
  it('shows exactly what would be sent and sends nothing until it is chosen', async () => {
    const env = setup()
    const seen: TranscriptContext[] = []
    faux!.setResponses([...failing(), (ctx) => (seen.push(ctx), fauxAssistantMessage('Create gone.ts first.')), (ctx) => (seen.push(ctx), fauxAssistantMessage('Fixed.'))])
    await env.services.chat.send(env.session.id, 'Fix the answer')
    const offer = await offered(env)
    expect(offer).toMatchObject({ title: 'small-4b has tried this 3 times without fixing it', files: ['app.ts'], withError: true, model: { name: 'big', provider: 'Far', host: 'models.example.com', local: false } })
    expect(offer.sent).toContain('Fix the answer')
    expect(offer.sent).toContain('export const answer = 41')
    expect(offer.sent).not.toContain('very-secret')
    expect(seen).toHaveLength(0)

    await expect(env.services.chat.stronger.ask(env.session.id, 'another', offer.model.ref)).rejects.toThrow(/no longer open/)
    await expect(env.services.chat.stronger.ask(env.session.id, offer.id, { providerId: 'x', modelId: 'y' })).rejects.toThrow(/Pick one/)
    expect(seen).toHaveLength(0)

    await env.services.chat.stronger.ask(env.session.id, offer.id, offer.model.ref)
    await idle(env)
    const sent = JSON.stringify(seen[0])
    for (const line of offer.sent.split('\n').filter(Boolean)) expect(sent).toContain(JSON.stringify(line).slice(1, -1))
    expect(sent).not.toContain('very-secret')
    const ui = env.services.chat.messages(env.session.id)
    expect(JSON.stringify(ui.findLast((m) => m.role === 'user'))).toContain('Advice from big, asked once')
    expect(env.services.chat.get(env.session.id).model?.modelId).toBe('small-4b')
    expect(env.services.chat.stronger.get(env.session.id)).toBeNull()
  })

  it('is taken back when the model gets there by itself', async () => {
    const env = setup()
    faux!.setResponses([read('gone.ts', '1'), read('gone.ts', '2'), read('gone.ts', '3'), () => (writeFileSync(join(env.root, 'gone.ts'), 'x'), read('gone.ts', '4')), fauxAssistantMessage('Done.')])
    await env.services.chat.send(env.session.id, 'go')
    await idle(env)
    expect(env.services.chat.stronger.get(env.session.id)).toBeNull()
  })

  it('is not made for a cloud model, or when there is no stronger model', async () => {
    for (const opts of [{ url: 'https://other.example.com/v1' }, { cloud: false }]) {
      const env = setup(opts)
      faux!.setResponses(failing())
      await env.services.chat.send(env.session.id, 'go')
      await idle(env)
      expect(await env.services.chat.stronger.consider(env.session.id, { kind: 'retrying', times: 3, problem: 'missing' })).toBeNull()
      expect(env.offers().filter(Boolean)).toEqual([])
      faux!.unregister()
    }
  })

  it('sends nothing when the chat was made private after the offer', async () => {
    const env = setup()
    let asked = 0
    faux!.setResponses([...failing(), () => (asked++, fauxAssistantMessage('x'))])
    await env.services.chat.send(env.session.id, 'go')
    const offer = await offered(env)
    env.services.chat.update(env.session.id, { privateChat: true })
    await expect(env.services.chat.stronger.ask(env.session.id, offer.id, offer.model.ref)).rejects.toThrow(/private chat/)
    expect(asked).toBe(0)
  })

  it('does not call a cloud model behind a local server local', () => {
    const env = setup({ cloud: false })
    const own = env.session.model!
    env.services.providers.setModels(own.providerId, [model('small-4b'), model('huge:cloud')])
    const [found] = strongerModels(env.services.providers.list(), own, env.services.settings.get())
    expect(found).toMatchObject({ name: 'huge:cloud', local: false, host: 'a cloud service, through Here' })
  })

  it('goes away when the person says to keep trying', async () => {
    const env = setup()
    faux!.setResponses(failing())
    await env.services.chat.send(env.session.id, 'go')
    await offered(env)
    env.services.chat.stronger.dismiss(env.session.id)
    expect(env.services.chat.stronger.get(env.session.id)).toBeNull()
    expect(env.offers().at(-1)).toBeNull()
  })
})

describe('a model that fails', () => {
  it('is reported once, in the chat', async () => {
    const env = setup()
    faux!.setResponses([fauxAssistantMessage('', { stopReason: 'error', errorMessage: '401 invalid api key' })])
    await env.services.chat.send(env.session.id, 'go')
    await idle(env)
    const end = env.events.map((e) => e.payload as ChatEvent).findLast((e) => e.type === 'end') as Extract<ChatEvent, { type: 'end' }>
    expect(end).toMatchObject({ failed: true })
    expect(end.error).toBeUndefined()
    expect(env.services.chat.messages(env.session.id).filter((m) => m.error).map((m) => m.error)).toEqual(['401 invalid api key'])
  })

  it('keeps the message when its server was never started', async () => {
    const env = setup()
    env.services.chat.update(env.session.id, { model: { providerId: 'run-nothing', modelId: 'm' } })
    await env.services.chat.send(env.session.id, 'my long question')
    await idle(env)
    const ui = env.services.chat.messages(env.session.id)
    expect(JSON.stringify(ui[0])).toContain('my long question')
    expect(ui.at(-1)?.error).toBeTruthy()
    expect(env.services.chat.isRunning(env.session.id)).toBe(false)
  })
})
