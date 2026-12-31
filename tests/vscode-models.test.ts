import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApi } from '../src/main/api'
import { makeDispatch } from '../src/main/dispatch'
import type { DetectedProvider, Provider, ProviderEvent, Settings } from '../src/shared/types'
import { Models, type InputOptions, type PickItem, type Prompts } from '../src/vscode/extension/models'
import { makeServices, REPO, until } from './helpers'

let model: ChildProcess
let locked: Server
let open = ''
let guarded = ''

const portOf = (s: Server) => (s.address() as AddressInfo).port
const listen = (s: Server) => new Promise<void>((done) => s.listen(0, '127.0.0.1', done))

beforeAll(async () => {
  const spare = createServer()
  await listen(spare)
  const port = portOf(spare)
  await new Promise((done) => spare.close(done))
  model = spawn(process.execPath, [join(REPO, 'scripts', 'mock-llm.mjs'), String(port)], { stdio: 'ignore' })
  open = `http://127.0.0.1:${port}/v1`
  locked = createServer((req, res) => {
    const ok = req.headers.authorization === 'Bearer right'
    res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(ok ? { data: [{ id: 'one' }, { id: 'two' }] } : { error: 'no' }))
  })
  await listen(locked)
  guarded = `http://127.0.0.1:${portOf(locked)}/v1`
  await until(() => fetch(`${open}/models`).then((r) => r.ok, () => false))
})

afterAll(() => {
  model.kill()
  locked.close()
})

type Answer = (options: { title: string; labels: string[]; input?: InputOptions }) => string | undefined

function setup(answers: Record<string, string | undefined | Answer>, own = true) {
  const { services } = makeServices()
  const dispatch = makeDispatch(createApi(services), services.providers.usage)
  const listeners = new Set<(e: { channel: string; payload: unknown }) => void>()
  const said: string[] = []
  const opened: string[] = []
  const copied: string[] = []
  const asked: string[] = []
  let cancel: (() => void) | undefined
  const detected: DetectedProvider[] = []
  const overrides: Record<string, (...args: never[]) => unknown> = { 'providers.detect': () => detected }
  const reply = (title: string, labels: string[], input?: InputOptions) => {
    asked.push(title)
    const key = Object.keys(answers).find((k) => title.includes(k))
    if (!key) throw new Error(`Nothing answers “${title}” (${labels.join(', ')})`)
    const a = answers[key]
    return typeof a === 'function' ? a({ title, labels, input }) : a
  }
  const ask: Prompts = {
    pick: async <T>(title: string, items: PickItem<T>[]) => {
      const wanted = reply(title, items.map((i) => i.label))
      const item = items.find((i) => i.label === wanted)
      if (wanted && !item) throw new Error(`“${title}” has no “${wanted}”`)
      return item?.value
    },
    input: async (options) => reply(options.title, [], options),
    choose: async (message, _detail, actions) => reply(message, actions),
    done: (message) => void said.push(message),
    warn: (message) => void said.push(message),
    busy: (_title, run, onCancel) => {
      cancel = onCancel
      return run(() => {})
    },
    openUrl: async (url) => void opened.push(url),
    copy: async (text) => void copied.push(text)
  }
  const link = {
    link: { state: 'online', own },
    call: async (path: string, args: unknown[]) => (overrides[path] ? overrides[path](...(args as never[])) : dispatch(path, args)),
    onEvent: (l: (e: { channel: string; payload: unknown }) => void) => {
      listeners.add(l)
      return { dispose: () => void listeners.delete(l) }
    }
  }
  const emit = (e: Omit<Extract<ProviderEvent, { type: 'oauth' }>, 'type' | 'providerId'>, providerId = 'openai-codex') => listeners.forEach((l) => l({ channel: 'providers', payload: { type: 'oauth', providerId, ...e } }))
  const providers = () => dispatch('providers.list', []) as Promise<Provider[]>
  const settings = () => dispatch('settings.get', []) as Promise<Settings>
  return { models: new Models(link, ask), ask, said, opened, copied, asked, detected, overrides, emit, listeners, providers, settings, services, cancel: () => cancel?.() }
}

describe('adding models in VS Code', () => {
  it('signs in again to an account copied from the app, and keeps the default model', async () => {
    const t = setup({})
    const { id } = t.services.providers.create({ name: 'My Claude', kind: 'anthropic', baseUrl: 'https://api.anthropic.com' })
    t.services.ctx.kv.set(`provider.meta.${id}`, { builtinProviderId: 'anthropic' })
    t.services.settings.update({ defaultModel: { providerId: id, modelId: 'opus' } })
    const asked: string[] = []
    t.overrides['providers.loginOAuth'] = (account: string) => {
      asked.push(account)
      return t.services.providers.get(id)
    }
    await t.models.signInAgain(id)
    expect(asked).toEqual(['anthropic'])
    expect((await t.settings()).defaultModel).toEqual({ providerId: id, modelId: 'opus' })
    expect(t.said.at(-1)).toMatch(/My Claude is added/)
  })

  it('adds a model server found on this computer without asking for an address or key, and new chats use the model picked', async () => {
    const t = setup({ 'Where are': ({ labels }) => (labels.slice(0, 2).join() === 'Ollama,Amazon Bedrock' ? 'Ollama' : undefined), 'Which model': 'mock-chat' })
    t.detected.push({ id: 'amazon-bedrock', name: 'Amazon Bedrock', kind: 'amazon-bedrock', baseUrl: '', source: 'environment', detail: '', alreadyConnected: false })
    t.detected.push({ id: 'ollama', name: 'Ollama', kind: 'openai-compatible', baseUrl: open, source: 'local-server', detail: '', alreadyConnected: false })
    await t.models.add()
    const [p] = await t.providers()
    expect(p).toMatchObject({ name: 'Ollama', baseUrl: open })
    expect(p.models.map((m) => m.id)).toContain('mock-chat')
    expect((await t.settings()).defaultModel).toEqual({ providerId: p.id, modelId: 'mock-chat' })
    expect(t.said.at(-1)).toMatch(/Ollama is added/)
  })

  it('asks for a key only when the server wants one, hides it, and asks again when it was wrong', async () => {
    const keys = ['wrong', 'right']
    const inputs: InputOptions[] = []
    const t = setup({
      'Where are': 'Custom (OpenAI-compatible)',
      'Name of': 'Work server',
      address: guarded,
      'API key was not': 'Enter another key',
      'API key': ({ input }) => (inputs.push(input!), keys.shift()),
      'Which model': 'two'
    })
    await t.models.add()
    expect(inputs.map((i) => i.secret)).toEqual([true, true])
    const [p] = await t.providers()
    expect(p).toMatchObject({ name: 'Work server', hasApiKey: true })
    expect((await t.settings()).defaultModel?.modelId).toBe('two')
  })

  it('adds nothing when any question is dismissed', async () => {
    for (const answers of [{ 'Where are': undefined }, { 'Where are': 'Groq', 'API key': undefined }, { 'Where are': 'Anthropic', 'How do you': undefined }]) {
      const t = setup(answers)
      await t.models.add()
      expect(await t.providers()).toEqual([])
      expect(t.said).toEqual([])
    }
  })

  it('leaves the models of the Cloth app alone', async () => {
    const t = setup({}, false)
    await expect(t.models.add()).rejects.toThrow(/models of the Cloth app/)
    await expect(t.models.remove('x')).rejects.toThrow(/models of the Cloth app/)
    expect(t.asked).toEqual([])
  })
})

describe('the models already added in VS Code', () => {
  let t: ReturnType<typeof setup>
  let id = ''
  beforeEach(async () => {
    t = setup({ 'new API key': 'wrong', 'was not accepted': undefined, Remove: 'Remove' })
    id = t.services.providers.create({ name: 'Work', kind: 'openai-compatible', baseUrl: guarded, apiKey: 'right' }).id
  })

  it('says how many models work, or what is wrong', async () => {
    expect(await t.models.check(id)).toEqual({ ok: true, message: 'Works, with 2 models.' })
    t.services.providers.update(id, { apiKey: 'wrong' })
    expect(await t.models.check(id)).toEqual({ ok: false, message: 'The API key was not accepted.' })
  })

  it('keeps the old key when the new one is not accepted', async () => {
    await t.models.changeKey(id)
    expect((await t.models.check(id)).ok).toBe(true)
  })

  it('removes them, and new chats stop using them', async () => {
    t.services.settings.update({ defaultModel: { providerId: id, modelId: 'one' } })
    await t.models.remove(id)
    expect(await t.providers()).toEqual([])
    expect((await t.settings()).defaultModel).toBeNull()
  })
})

describe('signing in from VS Code', () => {
  const signedIn = (t: ReturnType<typeof setup>) => t.services.providers.create({ name: 'OpenAI Codex', kind: 'openai-codex', baseUrl: 'https://chatgpt.com/backend-api' })

  it('opens the page in this window, picks the browser way, and closes the code box when the browser is enough', async () => {
    let box: AbortSignal | undefined
    const sent: string[] = []
    const t = setup({ 'Where are': 'OpenAI Codex' })
    let finish = () => {}
    t.overrides['providers.loginOAuth'] = () => new Promise((done) => (finish = () => done(signedIn(t))))
    t.overrides['providers.submitOAuthInput'] = (...a: never[]) => void sent.push(a[1])
    t.ask.input = (o) => ((box = o.signal), new Promise((done) => o.signal!.addEventListener('abort', () => done(undefined))))
    t.overrides['providers.refreshModels'] = () => signedIn(t)
    const adding = t.models.add()
    await until(() => t.listeners.size === 1)
    t.emit({ status: 'prompt', promptId: '1', message: 'How?', options: [{ id: 'browser', label: 'Browser' }, { id: 'device_code', label: 'Code' }] })
    t.emit({ status: 'auth_url', url: 'https://other.test/' }, 'anthropic')
    t.emit({ status: 'auth_url', url: 'https://auth.test/go' })
    t.emit({ status: 'prompt', promptId: '2', message: 'Paste the code' })
    await until(() => box)
    finish()
    await adding
    expect(sent).toEqual(['browser'])
    expect(t.opened).toEqual(['https://auth.test/go'])
    expect(box!.aborted).toBe(true)
    expect(t.listeners.size).toBe(0)
  })

  it('copies a device code before it opens the page', async () => {
    const t = setup({ 'Where are': 'GitHub Copilot', 'Your code is ABCD-1234': 'Copy the code and open the page' })
    let finish = () => {}
    t.overrides['providers.loginOAuth'] = () => new Promise((done) => (finish = () => done(signedIn(t))))
    const adding = t.models.add()
    await until(() => t.listeners.size === 1)
    t.emit({ status: 'device_code', userCode: 'ABCD-1234', verificationUri: 'https://github.test/device' }, 'github-copilot')
    await until(() => t.opened.length)
    finish()
    await adding
    expect(t.copied).toEqual(['ABCD-1234'])
    expect(t.opened).toEqual(['https://github.test/device'])
  })

  it('cancelling adds nothing and shows no error', async () => {
    const t = setup({ 'Where are': 'OpenAI Codex' })
    let fail = (_: Error) => {}
    t.overrides['providers.loginOAuth'] = () => new Promise((_, no) => (fail = no))
    t.overrides['providers.cancelOAuth'] = () => fail(new Error('Sign-in cancelled'))
    const adding = t.models.add()
    await until(() => t.listeners.size === 1)
    t.cancel()
    await adding
    expect(await t.providers()).toEqual([])
    expect(t.said).toEqual([])
  })
})

describe('other windows and screens', () => {
  it('hear when models are added, changed or removed, and when the default model changes', () => {
    const { services, events } = makeServices()
    const heard = (run: () => unknown, channel: string) => {
      events.length = 0
      run()
      return events.some((e) => e.channel === channel && (e.payload as { type: string }).type === 'changed')
    }
    let id = ''
    expect(heard(() => (id = services.providers.create({ name: 'A', kind: 'openai-compatible', baseUrl: open }).id), 'providers')).toBe(true)
    expect(heard(() => services.providers.setModels(id, []), 'providers')).toBe(true)
    expect(heard(() => services.settings.update({ defaultModel: { providerId: id, modelId: 'x' } }), 'settings')).toBe(true)
    expect(heard(() => services.settings.update({ defaultModel: { providerId: id, modelId: 'x' } }), 'settings')).toBe(false)
    expect(heard(() => services.providers.remove(id), 'providers')).toBe(true)
  })
})
