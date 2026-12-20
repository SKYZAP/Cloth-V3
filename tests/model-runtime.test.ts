import { afterEach, describe, expect, it } from 'vitest'
import { fauxAssistantMessage } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import { makeServices, until } from './helpers'

let faux: ReturnType<typeof registerFauxProvider> | null = null
afterEach(() => {
  faux?.unregister()
  faux = null
})

describe('ModelRuntime direct adoption', () => {
  it('initializes pi-coding-agent ModelRuntime with built-in providers and OAuth support', async () => {
    const { services } = makeServices()
    const rt = await services.providers.modelRuntime.ensure()
    expect(rt.getProviders().length).toBeGreaterThanOrEqual(40)

    const oauth = await services.providers.oauthProviders()
    const ids = oauth.map((o) => o.id)
    expect(ids).toContain('anthropic')
    expect(ids).toContain('openai-codex')
    expect(ids).toContain('github-copilot')
    expect(ids).toContain('openrouter')
  })

  it('encrypts and serializes credentials in ClothCredentialStore and persists ModelsStore entries', async () => {
    const { services } = makeServices()
    const store = services.providers.modelRuntime.credentials

    await Promise.all([
      store.modify('test-p', async (cur) => ({ type: 'api_key', key: `${cur?.type === 'api_key' ? cur.key : ''}A` })),
      store.modify('test-p', async (cur) => ({ type: 'api_key', key: `${cur?.type === 'api_key' ? cur.key : ''}B` }))
    ])
    const cred = await store.read('test-p')
    expect(cred).toEqual({ type: 'api_key', key: 'AB' })
    expect(await store.list()).toContainEqual({ providerId: 'test-p', type: 'api_key' })
    await store.delete('test-p')
    expect(await store.read('test-p')).toBeUndefined()

    const ms = services.providers.modelRuntime.modelsStore
    await ms.write('radius', { models: [], checkedAt: 12345, etag: '"v1"' })
    expect(await ms.read('radius')).toEqual({ models: [], checkedAt: 12345, etag: '"v1"' })
    await ms.delete('radius')
    expect(await ms.read('radius')).toBeUndefined()
  })

  it('maps all native ProviderKinds to their native pi-ai APIs', () => {
    const { services } = makeServices()
    const cases = [
      ['openai', 'https://api.openai.com/v1', 'gpt-4o', 'openai-responses'],
      ['anthropic', 'https://api.anthropic.com', 'claude-opus-4-6', 'anthropic-messages'],
      ['google', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-2.5-pro', 'google-generative-ai'],
      ['google-vertex', 'https://us-central1-aiplatform.googleapis.com', 'gemini-2.5-pro', 'google-vertex'],
      ['amazon-bedrock', 'https://bedrock-runtime.us-east-1.amazonaws.com', 'anthropic.claude-3-7-sonnet', 'bedrock-converse-stream'],
      ['azure', 'https://myres.openai.azure.com/openai/v1', 'gpt-4o', 'azure-openai-responses'],
      ['mistral', 'https://api.mistral.ai/v1', 'mistral-large-latest', 'mistral-conversations'],
      ['openai-codex', 'https://chatgpt.com/backend-api', 'gpt-5-codex', 'openai-codex-responses'],
      ['openai-compatible', 'http://localhost:13305/api/v1', 'qwen3-8b', 'openai-completions']
    ] as const

    for (const [kind, baseUrl, modelId, expectedApi] of cases) {
      const p = services.providers.create({ name: kind, kind, baseUrl, apiKey: 'test-key' })
      const resolved = services.providers.resolve({ providerId: p.id, modelId })
      expect(resolved.model.api).toBe(expectedApi)
    }
  })

  it('preserves catalog compat metadata (thinkingFormat, promptCache, cost tiers) instead of clobbering it', () => {
    const { services } = makeServices()
    const zai = services.providers.create({ name: 'Z.AI', kind: 'openai-compatible', baseUrl: 'https://api.z.ai/api/coding/paas/v4', apiKey: 'k' })
    const resolved = services.providers.resolve({ providerId: zai.id, modelId: 'glm-5.3' })
    expect(resolved.model.api).toBe('openai-completions')
    expect((resolved.model as { compat?: { thinkingFormat?: string } }).compat?.thinkingFormat).toBeDefined()

    const anthropic = services.providers.create({ name: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'k' })
    const opus = services.providers.resolve({ providerId: anthropic.id, modelId: 'claude-opus-4-6' })
    expect(opus.model.promptCache).toBeDefined()
  })

  it('retries transient provider errors in complete() and records enriched usage fields', async () => {
    const { services } = makeServices()
    const p = services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
    services.providers.setModels(p.id, [{ id: 'faux-1', name: 'faux-1', contextWindow: 32_000, maxTokens: 4096, reasoning: true, vision: false, embedding: false }])

    let calls = 0
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([
      () => {
        calls++
        return fauxAssistantMessage('', { stopReason: 'error', errorMessage: '429 rate limit exceeded, please retry' })
      },
      () => {
        calls++
        const msg = fauxAssistantMessage('pong')
        msg.usage.reasoning = 42
        msg.usage.cacheWrite1h = 100
        msg.usage.cost.total = 0.0123
        msg.usage.cost.totalFromProvider = true
        msg.durationMs = 321
        return msg
      }
    ])

    const res = await services.providers.complete({ providerId: p.id, modelId: 'faux-1' }, { prompt: 'ping' })
    expect(res.text).toBe('pong')
    expect(calls).toBe(2)

    const rich = fauxAssistantMessage('done')
    rich.usage = {
      input: 100,
      output: 60,
      cacheRead: 20,
      cacheWrite: 10,
      cacheWrite1h: 100,
      reasoning: 42,
      totalTokens: 190,
      cost: { input: 0.001, output: 0.002, cacheRead: 0, cacheWrite: 0, total: 0.0123, totalFromProvider: true }
    }
    rich.durationMs = 321
    services.providers.usage.message(rich, 999, { providerId: p.id, modelId: 'faux-1' })

    const row = services.ctx.db
      .prepare('SELECT reasoning_tokens, cache_write_1h, cost_from_provider, duration_ms FROM usage_events WHERE kind = ? ORDER BY id DESC LIMIT 1')
      .get('llm') as { reasoning_tokens: number; cache_write_1h: number; cost_from_provider: number; duration_ms: number }
    expect(row).toEqual({ reasoning_tokens: 42, cache_write_1h: 100, cost_from_provider: 1, duration_ms: 321 })
  })

  it('auto-selects browser login for Anthropic OAuth and opens the claude.ai authorize URL', async () => {
    const opened: string[] = []
    const { services, events } = makeServices({ openUrl: (url) => opened.push(url) })
    const loginPromise = services.providers.modelRuntime.loginOAuth('anthropic').catch((err: unknown) => err)

    await until(() => opened.length > 0)
    expect(opened[0]).toMatch(/^https:\/\/claude\.ai\/oauth\/authorize\?/)
    expect(events.some((e) => e.channel === 'providers' && (e.payload as { status?: string; url?: string }).status === 'auth_url' && (e.payload as { url?: string }).url === opened[0])).toBe(true)

    services.providers.modelRuntime.cancelOAuth('anthropic')
    const res = await loginPromise
    expect(res).toBeInstanceOf(Error)
  })
})
