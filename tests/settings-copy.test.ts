import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApi } from '../src/main/api'
import { makeDispatch } from '../src/main/dispatch'
import { addSettings, packSettings } from '../src/main/settings-copy'
import { decodePairing, encodePairing, remoteAllowed } from '../src/shared/remote'
import { RemoteClient } from '../src/shared/remote-client'
import { ENGINE_ADD_SETTINGS, TAKE_SETTINGS, copyCode, copyLink, copyReport, type SettingsCopy } from '../src/shared/settings-copy'
import type { McpClientConfig, ModelInfo } from '../src/shared/types'
import type { Prompts } from '../src/vscode/extension/models'
import { CopyFromApp, takeSettings } from '../src/vscode/extension/settings-copy'
import { makeServices, until } from './helpers'

const KEY = 'sk-very-secret-key'
const TOKEN = 'mcp-very-secret-token'
const model = (id: string) => ({ id, name: id, contextWindow: 32_000, maxOutput: 4_000 }) as unknown as ModelInfo
const server = (name: string, extra: Partial<McpClientConfig> = {}): McpClientConfig => ({ id: `mcp_${name}`, name, command: 'node', args: ['-e', ''], env: {}, enabled: false, defaultOn: false, approval: 'ask', ...extra })

function app() {
  const { services, dataDir } = makeServices()
  const { providers, settings, agents, ctx } = services
  const cloud = providers.create({ name: 'Cloud', kind: 'openai-compatible', baseUrl: 'https://models.example/v1', apiKey: KEY, headers: { 'x-api-key': KEY, 'x-team': 'blue' } })
  providers.setModels(cloud.id, [model('big')])
  const account = providers.create({ name: 'Claude', kind: 'anthropic', baseUrl: 'https://api.anthropic.com' })
  ctx.kv.set(`provider.meta.${account.id}`, { builtinProviderId: 'anthropic', authType: 'oauth' })
  providers.setModels(account.id, [model('opus')])
  const helper = agents.create({ name: 'Tester', instructions: 'Test it', model: { providerId: account.id, modelId: 'opus' }, collectionIds: ['col_1'] })
  agents.update(agents.builtin('reviewer').id, { instructions: 'Review it my way' })
  settings.update({
    defaultModel: { providerId: cloud.id, modelId: 'big' },
    titleModel: { providerId: 'lemonade', modelId: 'gone' },
    starredModels: [`${cloud.id}::big`, 'lemonade::gone'],
    webResults: 9,
    hfToken: 'hf-very-secret',
    mcpClients: [server('plain'), server('locked', { env: { API_TOKEN: TOKEN, LEVEL: 'info' }, enabled: true })]
  })
  writeFileSync(join(ctx.configDir, 'rules', 'mine.yml'), 'id: mine\n')
  return { services, dataDir, cloud, account, helper }
}

const engine = () => makeServices().services

describe('copying settings', () => {
  it('brings models, keys, agents, MCP servers, rules and settings, and leaves the rest', () => {
    const from = app()
    const to = engine()
    const copy = JSON.parse(JSON.stringify(packSettings(from.services, true))) as SettingsCopy
    expect(JSON.stringify(copy)).not.toContain('hf-very-secret')
    const added = addSettings(to, copy)
    expect(added).toEqual({ providers: 2, agents: 2, mcp: 2, rules: 1, signIn: ['Claude'], needKeys: [] })
    expect(to.providers.get(from.cloud.id)).toMatchObject({ name: 'Cloud', hasApiKey: true, headers: { 'x-api-key': KEY, 'x-team': 'blue' }, models: [{ id: 'big' }] })
    expect(to.providers.apiKey(from.cloud.id)).toBe(KEY)
    expect(to.providers.get(from.account.id)).toMatchObject({ builtinProviderId: 'anthropic', models: [], authType: 'ambient' })
    expect(to.settings.get()).toMatchObject({ defaultModel: { providerId: from.cloud.id, modelId: 'big' }, titleModel: null, starredModels: [`${from.cloud.id}::big`], webResults: 9 })
    expect(to.settings.get().mcpClients.map((c) => [c.name, c.enabled, c.env])).toEqual([['plain', false, {}], ['locked', true, { API_TOKEN: TOKEN, LEVEL: 'info' }]])
    expect(to.agents.get(from.helper.id)).toMatchObject({ name: 'Tester', instructions: 'Test it', model: { providerId: from.account.id }, collectionIds: [] })
    expect(to.agents.builtin('reviewer').instructions).toBe('Review it my way')
    expect(readFileSync(join(to.ctx.configDir, 'rules', 'mine.yml'), 'utf8')).toBe('id: mine\n')
  })

  it('leaves keys out unless they were included, and says what has none yet', () => {
    const from = app()
    const to = engine()
    const copy = packSettings(from.services, false)
    for (const secret of [KEY, TOKEN]) expect(JSON.stringify(copy)).not.toContain(secret)
    expect(addSettings(to, copy).needKeys).toEqual(['Cloud', 'locked'])
    expect(to.providers.get(from.cloud.id)).toMatchObject({ hasApiKey: false, headers: { 'x-team': 'blue' } })
    expect(to.settings.get().mcpClients.find((c) => c.name === 'locked')?.enabled).toBe(false)
  })

  it('can be done again: keys stay, nothing doubles, and what was added in VS Code is kept', () => {
    const from = app()
    const to = engine()
    const own = to.agents.create({ name: 'Mine' })
    const local = to.providers.create({ name: 'Local', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1' })
    addSettings(to, packSettings(from.services, true))
    from.services.agents.update(from.helper.id, { instructions: 'Test it twice' })
    expect(addSettings(to, packSettings(from.services, false))).toMatchObject({ agents: 1, rules: 0, needKeys: [] })
    expect(to.providers.apiKey(from.cloud.id)).toBe(KEY)
    expect(to.providers.get(from.cloud.id).headers['x-api-key']).toBe(KEY)
    expect(to.settings.get().mcpClients.find((c) => c.name === 'locked')).toMatchObject({ enabled: true, env: { API_TOKEN: TOKEN } })
    expect(to.providers.list().map((p) => p.name).sort()).toEqual(['Claude', 'Cloud', 'Local'])
    expect(to.providers.get(local.id).name).toBe('Local')
    expect(to.agents.get(own.id).name).toBe('Mine')
    expect(to.agents.get(from.helper.id).instructions).toBe('Test it twice')
  })

  it('uses the provider or sign-in VS Code already has, and points models and agents at it', () => {
    const from = app()
    const to = engine()
    const cloud = to.providers.create({ name: 'cloud', kind: 'openai-compatible', baseUrl: 'https://models.example/v1' })
    const account = to.providers.create({ name: 'My Claude', kind: 'anthropic', baseUrl: 'https://api.anthropic.com' })
    to.ctx.kv.set(`provider.meta.${account.id}`, { builtinProviderId: 'anthropic', authType: 'oauth' })
    to.providers.setModels(account.id, [model('opus')])
    to.agents.create({ name: 'Tester' })
    expect(addSettings(to, packSettings(from.services, true)).signIn).toEqual([])
    expect(to.providers.list()).toHaveLength(2)
    expect(to.providers.apiKey(cloud.id)).toBe(KEY)
    expect(to.settings.get()).toMatchObject({ defaultModel: { providerId: cloud.id }, starredModels: [`${cloud.id}::big`] })
    expect(to.agents.get(from.helper.id)).toMatchObject({ name: 'Tester 2', model: { providerId: account.id } })
  })

  it('never sends a saved key to another address, writes no rule outside its folder, and refuses a newer copy', () => {
    const from = app()
    const to = engine()
    addSettings(to, packSettings(from.services, true))
    from.services.providers.update(from.cloud.id, { baseUrl: 'https://elsewhere.example/v1' })
    const copy = packSettings(from.services, false)
    expect(addSettings(to, { ...copy, rules: [{ file: '../escaped.yml', text: 'x' }, { file: '..\\escaped.yml', text: 'x' }] })).toMatchObject({ rules: 0, needKeys: ['Cloud'] })
    expect(to.providers.apiKey(from.cloud.id)).toBe('')
    expect(existsSync(join(to.ctx.configDir, 'escaped.yml'))).toBe(false)
    expect(() => addSettings(to, { ...copy, v: 2 })).toThrow(/newer Cloth/)
  })

  it('says what was copied and what is left to do', () => {
    expect(copyReport({ providers: 1, agents: 0, mcp: 0, rules: 0, signIn: [], needKeys: [] })).toEqual({ summary: 'Copied from the Cloth app: 1 model provider and your settings.', todo: null })
    expect(copyReport({ providers: 2, agents: 1, mcp: 1, rules: 3, signIn: ['Claude', 'ChatGPT'], needKeys: ['GitHub'] }).todo).toBe('Sign in to Claude and ChatGPT on the Models screen. GitHub has no key yet. Copy again with API keys to add it.')
  })
})

describe('handing settings to VS Code', () => {
  const from = app()
  const { remote, settings } = from.services
  const to = engine()
  const clients: RemoteClient[] = []

  beforeAll(() => {
    settings.update({ remotePort: 21_000 + Math.floor(Math.random() * 2_000) })
    remote.attach({ dispatch: makeDispatch(createApi(from.services), from.services.providers.usage), packSettings: (withKeys) => packSettings(from.services, withKeys) })
  })
  afterAll(async () => {
    clients.forEach((c) => c.close())
    await remote.stop()
  })

  const code = async (withKeys: boolean) => copyCode((await remote.pair('copy', withKeys)).link)
  const connect = async (link: string) => {
    const events: string[] = []
    const c = new RemoteClient({ ...decodePairing(link), h: ['127.0.0.1'] }, { name: 'x', platform: 'vscode', onEvent: (channel) => events.push(channel), onState: () => {} })
    clients.push(c)
    c.connect()
    await until(() => c.state !== 'connecting')
    return { c, events }
  }

  it('gives them once, on this computer, then forgets the code and closes the port', async () => {
    const link = await code(true)
    expect(copyLink(link)).toMatch(/^vscode:\/\/skyzap\.cloth\/import\?d=/)
    expect(remote.status()).toMatchObject({ enabled: false, running: true, devices: [{ kind: 'copy', pending: true }] })
    expect(decodePairing(link).h).toEqual(['127.0.0.1'])
    expect((await takeSettings(link, '1')).providers.find((p) => p.name === 'Cloud')?.apiKey).toBe(KEY)
    await until(() => !remote.status().running)
    expect(remote.status().devices).toEqual([])
    await expect(takeSettings(link, '1')).rejects.toThrow(/Copy settings/)
  })

  it('lets the code do nothing else, and tells it nothing', async () => {
    const { c, events } = await connect(await code(false))
    remote.broadcast('chat', { type: 'changed' })
    await expect(c.call('settings.get', [])).rejects.toThrow()
    expect(events).toEqual([])
  })

  it('sends keys only when they were included in Cloth', async () => {
    expect(JSON.stringify(await takeSettings(await code(false), '1'))).not.toContain(KEY)
  })

  it('is refused to every other device', async () => {
    const { c } = await connect((await remote.pair('editor')).link)
    await expect(c.call(TAKE_SETTINGS, [])).rejects.toThrow()
    expect(remoteAllowed('remote.copyToEditor')).toBe(false)
  })

  it('adds them in VS Code after asking, and switches from the app', async () => {
    const said: string[] = []
    const asked: string[] = []
    let agree: string | undefined
    let own = false
    const ask = {
      choose: async (message: string, detail: string) => {
        asked.push(`${message} ${detail}`)
        return agree
      },
      busy: (_title: string, run: (say: (m: string) => void) => Promise<unknown>) => run(() => {}),
      done: (m: string) => void said.push(m),
      warn: (m: string) => void said.push(m)
    } as unknown as Prompts
    const link = {
      get link() {
        return { state: 'online', own }
      },
      useOwn: async () => void (own = true),
      ready: async () => {},
      call: async (path: string, args: unknown[]) => {
        expect([path, own]).toEqual([ENGINE_ADD_SETTINGS, true])
        return addSettings(to, args[0] as SettingsCopy)
      }
    }
    const copy = new CopyFromApp(link, ask, '1')
    const offer = await code(true)
    expect(await copy.fromLink(offer)).toBe(false)
    expect(own).toBe(false)
    agree = 'Copy settings'
    expect(await copy.fromLink(offer)).toBe(true)
    expect(asked[1]).toMatch(/without the app.*only if you just clicked/)
    expect(said[0]).toMatch(/2 model providers.*Sign in to Claude/)
    expect(to.providers.apiKey(from.cloud.id)).toBe(KEY)
    await expect(copy.fromCode(encodePairing(decodePairing(offer)))).rejects.toThrow(/not for copying settings/)
  })
})
