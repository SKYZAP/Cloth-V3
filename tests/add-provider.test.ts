import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DetectedProvider, ProviderPreset } from '../src/shared/types'
import { providerChoices, testProblem } from '../src/renderer/src/pages/models/provider-choices'
import { makeServices } from './helpers'

const preset = (id: string, extra: Partial<ProviderPreset> = {}): ProviderPreset => ({ id, label: id, kind: 'openai-compatible', baseUrl: `https://${id}.test/v1`, needsKey: true, hint: '', ...extra })
const seen = (id: string, extra: Partial<DetectedProvider> = {}): DetectedProvider => ({ id, name: id, kind: 'openai-compatible', baseUrl: `http://127.0.0.1:1/${id}`, source: 'local-server', detail: '', alreadyConnected: false, ...extra })

describe('choosing a provider to add', () => {
  const presets = [preset('groq'), preset('lmstudio', { needsKey: false }), preset('openai-codex', { oauth: true, builtinProviderId: 'openai-codex', needsKey: false })]

  it('is one list in a steady order, with what is on this device marked in place', () => {
    const list = providerChoices(presets, [seen('lmstudio'), seen('jan')])
    expect(list.map((c) => [c.id, c.found])).toEqual([['groq', false], ['lmstudio', true], ['openai-codex', false], ['jan', true]])
    expect(list[1].baseUrl).toBe('http://127.0.0.1:1/lmstudio')
  })

  it('does not mark what is already connected', () => {
    expect(providerChoices(presets, [seen('lmstudio', { alreadyConnected: true })]).map((c) => c.found)).toEqual([false, false, false])
  })

  it('offers only sign-in for an account without a key, unless it is signed in already', () => {
    expect(providerChoices(presets, []).map((c) => c.signInOnly)).toEqual([false, false, true])
    expect(providerChoices(presets, [seen('openai-codex')])[2].signInOnly).toBe(false)
  })
})

describe('a failed test', () => {
  it('says what went wrong in plain words, and keeps a message it does not know', () => {
    expect(testProblem('fetch failed')).toContain('Nothing answered')
    expect(testProblem('HTTP 401: {"error":"bad"}')).toBe('The API key was not accepted.')
    expect(testProblem('The operation was aborted due to timeout')).toContain('too long')
    expect(testProblem('HTTP 500: broken')).toBe('HTTP 500: broken')
  })
})

describe('testing a provider before it is added', () => {
  let server: Server
  let base = ''
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url !== '/v1/models' || req.headers.authorization !== 'Bearer right') return void res.writeHead(401).end('bad key')
      res.end(JSON.stringify({ data: [{ id: 'one' }, { id: 'two' }] }))
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  })
  afterAll(() => void server.close())

  it('says what it found or what went wrong, and saves nothing', async () => {
    const { services } = makeServices()
    const before = services.providers.list().length
    const input = { name: 'Mine', kind: 'openai-compatible' as const, baseUrl: base }
    const good = await services.providers.check({ ...input, apiKey: 'right' })
    expect([good.ok, good.models?.map((m) => m.id)]).toEqual([true, ['one', 'two']])
    const bad = await services.providers.check({ ...input, apiKey: 'wrong' })
    expect([bad.ok, bad.models]).toEqual([false, undefined])
    expect(bad.message).toContain('401')
    expect(services.providers.list()).toHaveLength(before)
  })
})
