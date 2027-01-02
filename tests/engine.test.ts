import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addPackages, bundleEngine } from '../scripts/build-engine.mjs'
import { takeLock } from '../src/engine/lock'
import { REST_AFTER, RestTimer, WAITING_REST_AFTER } from '../src/engine/rest'
import { keySecrets } from '../src/engine/secrets'
import { ENGINE_MAKE_WAY, ENGINE_NOTE, newerVersion, type EngineNote } from '../src/shared/engine'
import type { PairingPayload } from '../src/shared/remote'
import { RemoteClient } from '../src/shared/remote-client'
import type { ChatSession, ChatSetup, Provider, ProviderEvent, UiMessage, WorkspaceFile } from '../src/shared/types'
import { Engine, newKeys } from '../src/vscode/extension/engine'
import { packSettings } from '../src/main/settings-copy'
import { ENGINE_ADD_SETTINGS } from '../src/shared/settings-copy'
import { makeServices, REPO, until } from './helpers'

const home = mkdtempSync(join(tmpdir(), 'cloth-engine-test-'))
const script = join(home, 'dist', 'engine.js')
const dataDir = join(home, 'data')
const folder = join(home, 'work')
const keys = newKeys()
const clients: RemoteClient[] = []
let model: ChildProcess
let modelPort = 0

const freePort = () =>
  new Promise<number>((done) => {
    const srv = createServer().listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as AddressInfo
      srv.close(() => done(port))
    })
  })

const note = () => JSON.parse(readFileSync(join(dataDir, ENGINE_NOTE), 'utf8')) as EngineNote

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function emptied(): boolean {
  try {
    rmSync(home, { recursive: true, force: true })
    return true
  } catch (err) {
    if (['EBUSY', 'EPERM', 'ENOTEMPTY'].includes((err as { code?: string }).code ?? '')) return false
    throw err
  }
}

function screen(pairing: PairingPayload, onEvent: (channel: string, payload: unknown) => void = () => {}) {
  const c = new RemoteClient(pairing, { name: 'Test window', platform: 'vscode', onEvent, onState: () => {} })
  clients.push(c)
  c.connect()
  return <T>(path: string, ...args: unknown[]) => c.call(path, args) as Promise<T>
}

const wordsOf = (messages: UiMessage[]) => messages.flatMap((m) => m.blocks.map((b) => (b.type === 'text' ? b.text : ''))).join('\n')

beforeAll(async () => {
  mkdirSync(join(home, 'dist'))
  mkdirSync(folder)
  Object.assign(process.env, { CLOTH_SKILLS_DIR: join(home, 'skills'), VSCODE_PID: '1' })
  modelPort = await freePort()
  model = spawn(process.execPath, [join(REPO, 'scripts', 'mock-llm.mjs'), String(modelPort)], { stdio: 'ignore' })
  await Promise.all([bundleEngine(join(home, 'dist')), addPackages(join(home, 'dist'))])
}, 120_000)

afterAll(async () => {
  clients.forEach((c) => c.close())
  model.kill()
  if (existsSync(join(dataDir, ENGINE_NOTE))) {
    const { pid } = note()
    process.kill(pid)
    await until(() => !alive(pid))
  }
  await until(emptied, { timeout: 30_000, every: 250 })
}, 60_000)

describe('the engine VS Code runs without the app', () => {
  it('is one process, however many windows start it at once', async () => {
    const windows = [1, 2, 3].map(() => new Engine(script, dataDir, '2.0.0-alpha.3'))
    const found = await Promise.all(windows.map((w) => w.connect(keys)))
    expect(new Set(found.map((p) => `${p.id} ${p.port}`)).size).toBe(1)
    expect(found[0].h).toEqual(['127.0.0.1'])
    expect(await screen(found[0])<{ version: string }>('app.info')).toMatchObject({ version: '2.0.0-alpha.3', dataDir, configDir: join(dataDir, 'config') })
  })

  it('runs a chat with commands in the open folder, and gives them none of VS Code’s own variables', async () => {
    const call = screen(await new Engine(script, dataDir, '2.0.0-alpha.3').connect(keys))
    const provider = await call<Provider>('providers.create', { name: 'Test', kind: 'openai-compatible', baseUrl: `http://127.0.0.1:${modelPort}/v1`, enabled: true, apiKey: 'sk-very-secret' })
    await call('providers.refreshModels', provider.id)
    const chat = await call<ChatSession>('chat.create', { workspace: folder, permissions: 'auto', model: { providerId: provider.id, modelId: 'mock-chat' } })
    await call('chat.send', chat.id, 'Run this command: node -p "[process.env.ELECTRON_RUN_AS_NODE, process.env.VSCODE_PID, process.cwd().length > 0]"')
    const words = await until(async () => {
      const text = wordsOf(await call<UiMessage[]>('chat.messages', chat.id))
      return text.includes('command result was') && text
    })
    expect(words).toMatch(/undefined, undefined, true/)
    expect((await call<{ running: boolean; port: number }>('swatches.status')).running).toBe(true)
  })

  it('takes settings copied from the app, and trusts the network certificate among them', async () => {
    const { services } = makeServices()
    services.providers.create({ name: 'Copied', kind: 'openai-compatible', baseUrl: 'https://models.example/v1', apiKey: 'sk-copied' })
    services.settings.update({ webResults: 7, webCaCertPath: join(home, 'missing.pem') })
    const call = screen(await new Engine(script, dataDir, '2.0.0-alpha.3').connect(keys))
    expect(await call(ENGINE_ADD_SETTINGS, packSettings(services, true))).toMatchObject({ providers: 1, needKeys: [] })
    expect((await call<Provider[]>('providers.list')).find((p) => p.name === 'Copied')).toMatchObject({ hasApiKey: true })
    expect(await call('settings.get')).toMatchObject({ webResults: 7 })
    await until(() => readFileSync(join(dataDir, 'engine.log'), 'utf8').includes('the network certificate was not applied'))
    await call('settings.update', { webCaCertPath: '' })
  })

  it('takes a feature from a spec to a review, with the spec in its own folder', async () => {
    const call = screen(await new Engine(script, dataDir, '2.0.0-alpha.3').connect(keys))
    const provider = (await call<Provider[]>('providers.list')).find((p) => p.name === 'Test')!
    const shop = join(home, 'shop')
    mkdirSync(shop)
    const chat = await call<ChatSession>('chat.create', { workspace: shop, permissions: 'manual', model: { providerId: provider.id, modelId: 'mock-chat' } })
    const gates = async () => (await call<UiMessage[]>('chat.messages', chat.id)).flatMap((m) => m.blocks.flatMap((b) => (b.type === 'tool' && b.trace.stageGate && b.trace.status !== 'error' ? [b.trace.stageGate.stage] : [])))
    const rests = async () => !(await call<string[]>('chat.running')).includes(chat.id)
    await call('chat.startWorkflow', chat.id, 'Let people search the orders (order-search)')
    await until(async () => (await gates()).length === 1 && (await rests()))
    expect(await call<WorkspaceFile>('panel.read', chat.id, '@specs/order-search/spec.md')).toMatchObject({ kind: 'text', text: expect.stringContaining('# Search the orders') })
    expect(existsSync(join(shop, 'search.js'))).toBe(false)
    await call('chat.advanceWorkflow', chat.id)
    await until(async () => (await call<ChatSession[]>('chat.list')).find((c) => c.id === chat.id)?.workflow?.stage === 'done' && (await rests()), { timeout: 20_000 })
    expect(await gates()).toEqual(['grill', 'build', 'review'])
    expect(existsSync(join(shop, 'search.js'))).toBe(true)
    expect(existsSync(join(shop, 'docs'))).toBe(false)
  }, 40_000)

  it('offers no tools that need the app', async () => {
    const call = screen(await new Engine(script, dataDir, '2.0.0-alpha.3').connect(keys))
    const chat = (await call<ChatSession[]>('chat.list')).find((c) => c.workspace === folder)!
    const names = (await call<ChatSetup>('chat.setup', chat.id)).tools.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['edit', 'ast_grep', 'publish_swatch']))
    for (const name of ['lsp', 'look_at_swatch', 'walk_test', 'look_at_mockup', 'automation_create', 'computer']) expect(names).not.toContain(name)
  })

  it('starts a sign-in, and gives the window the page to open', async () => {
    let page = ''
    const call = screen(await new Engine(script, dataDir, '2.0.0-alpha.3').connect(keys), (channel, payload) => {
      const e = payload as ProviderEvent
      if (channel !== 'providers' || e.type !== 'oauth') return
      if (e.status === 'prompt' && e.options) void call('providers.submitOAuthInput', e.promptId, 'browser')
      if (e.status === 'auth_url') page = e.url ?? ''
    })
    const over = expect(call('providers.loginOAuth', 'anthropic')).rejects.toThrow()
    await until(() => page)
    await call('providers.cancelOAuth', 'anthropic')
    await over
    expect(new URL(page).searchParams.get('redirect_uri')).toMatch(/^http:\/\/localhost:/)
  })

  it('keeps chats when it was killed, and keys only sealed', async () => {
    const before = note()
    process.kill(before.pid, 'SIGKILL')
    await until(() => !alive(before.pid))
    const call = screen(await new Engine(script, dataDir, '2.0.0-alpha.3').connect(keys))
    expect(note().pid).not.toBe(before.pid)
    expect((await call<ChatSession[]>('chat.list')).some((c) => c.workspace === folder)).toBe(true)
    for (const file of ['cloth.db', 'cloth.db-wal', 'engine.log', ENGINE_NOTE]) {
      const at = join(dataDir, file)
      const text = existsSync(at) ? readFileSync(at, 'latin1') : ''
      for (const secret of ['sk-very-secret', keys.link, keys.data]) expect(text.includes(secret), `${file} holds a key`).toBe(false)
    }
  })

  it('refuses a screen without its key', async () => {
    const pairing = await new Engine(script, dataDir, '2.0.0-alpha.3').connect(newKeys())
    const states: string[] = []
    const stranger = new RemoteClient(pairing, { name: 'Stranger', platform: 'vscode', onEvent: () => {}, onState: (s) => states.push(s) })
    clients.push(stranger)
    stranger.connect()
    await until(() => states.includes('unpaired') || states.includes('offline'))
    expect(states).not.toContain('online')
  })

  it('makes way for a newer one when no chat is running', async () => {
    const old = note()
    const call = screen(await new Engine(script, dataDir, '2.0.0').connect(keys))
    expect(await call(ENGINE_MAKE_WAY)).toBe(true)
    await until(() => !alive(old.pid))
    await new Engine(script, dataDir, '2.0.0').connect(keys)
    expect(note().version).toBe('2.0.0')
  })

  it('says why it could not start', async () => {
    const broken = new Engine(join(home, 'nothing-here.js'), join(home, 'other'), '2.0.0')
    await expect(broken.connect(keys)).rejects.toThrow(/could not start/)
  })
})

describe('the parts of the engine', () => {
  it('only one process holds the lock', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-lock-'))
    const first = takeLock(dir)
    expect(first).not.toBeNull()
    expect(takeLock(dir)).toBeNull()
    first!.close()
    const next = takeLock(dir)
    expect(next).not.toBeNull()
    next!.close()
  })

  it('rests a minute after the last window closes, unless a chat works', () => {
    const rest = new RestTimer()
    const idle = { screens: 0, running: [], waiting: [] }
    expect(rest.due(idle, 0)).toBe(false)
    expect(rest.due(idle, REST_AFTER - 1)).toBe(false)
    expect(rest.due({ ...idle, screens: 1 }, REST_AFTER)).toBe(false)
    expect(rest.due(idle, REST_AFTER + 1)).toBe(false)
    expect(rest.due({ ...idle, running: ['a'] }, REST_AFTER * 5)).toBe(false)
    expect(rest.due(idle, REST_AFTER * 6)).toBe(false)
    expect(rest.due(idle, REST_AFTER * 7)).toBe(true)
  })

  it('holds a chat that waits for an answer for an hour', () => {
    const rest = new RestTimer()
    const asking = { screens: 0, running: ['a'], waiting: ['a'] }
    expect(rest.due(asking, 0)).toBe(false)
    expect(rest.due(asking, REST_AFTER * 2)).toBe(false)
    expect(rest.due(asking, WAITING_REST_AFTER)).toBe(true)
  })

  it('opens what it sealed, and says what to do when the password is gone', () => {
    const key = Buffer.alloc(32, 7)
    const sealed = keySecrets(key).encrypt('sk-é')
    expect(Buffer.from(sealed).includes('sk-')).toBe(false)
    expect(keySecrets(key).decrypt(sealed)).toBe('sk-é')
    expect(() => keySecrets(Buffer.alloc(32, 8)).decrypt(sealed)).toThrow(/Enter the key again/)
  })

  it('orders versions, test versions before the release', () => {
    expect(newerVersion('2.0.0-alpha.10', '2.0.0-alpha.9')).toBe(true)
    expect(newerVersion('2.0.0', '2.0.0-alpha.9')).toBe(true)
    expect(newerVersion('2.0.0-alpha.9', '2.0.0')).toBe(false)
    expect(newerVersion('2.1.0', '2.0.9')).toBe(true)
    expect(newerVersion('2.0.0', '2.0.0')).toBe(false)
  })
})
