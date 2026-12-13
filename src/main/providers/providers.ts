import {
  clampThinkingLevel,
  retryAssistantCall,
  type Api,
  type AssistantImages,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Context,
  type ImageApi,
  type ImageModel,
  type ImagesContext,
  type Model,
  type ModelsSimpleStreamOptions,
  type ModelThinkingLevel,
  type RetryPolicy
} from '@earendil-works/pi-ai'
import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all'
import type {
  DetectedProvider,
  ModelInfo,
  ModelRef,
  OAuthProviderInfo,
  Provider,
  ProviderEvent,
  ProviderInput,
  ProviderKind,
  ProviderPreset,
  ProviderTestResult,
  ThinkingLevel
} from '@shared/types'
import { contextIsGuess } from '@shared/types'
import { json } from '../core/db'
import { errorMessage, newId, type Ctx, type Secrets } from '../core/context'
import { mapSecrets, opener, restoreHeaders, sealer } from '../core/secret-fields'
import { UsageService, type Pricing } from '../core/usage'
import { isCertificateError } from '../web/trust'
import { builtinProviderIdFor, catalogCapabilities, catalogCost, catalogModel, isLocalUrl, type Cost } from './catalog'
import { CLOTH_IDENTITY, ClothModelRuntime } from './runtime'

export const PROVIDER_PRESETS: ProviderPreset[] = [
  // Cloud native providers
  { id: 'openai', label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', needsKey: true, hint: 'Responses API (API key or ChatGPT OAuth)', builtinProviderId: 'openai', oauth: true, category: 'cloud' },
  { id: 'anthropic', label: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', needsKey: true, hint: 'Messages API (API key or Claude Pro/Max OAuth)', builtinProviderId: 'anthropic', oauth: true, category: 'cloud' },
  { id: 'google', label: 'Google Gemini', kind: 'google', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', needsKey: true, hint: 'Native Gemini API (thinking, caching, vision)', builtinProviderId: 'google', category: 'cloud' },
  { id: 'openrouter', label: 'OpenRouter', kind: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1', needsKey: true, hint: 'Hosted router (400+ models, API key or OAuth)', builtinProviderId: 'openrouter', oauth: true, category: 'gateway' },
  { id: 'openai-codex', label: 'OpenAI Codex', kind: 'openai-codex', baseUrl: 'https://chatgpt.com/backend-api', needsKey: false, hint: 'ChatGPT Plus/Pro subscription via OAuth', builtinProviderId: 'openai-codex', oauth: true, category: 'cloud' },
  { id: 'github-copilot', label: 'GitHub Copilot', kind: 'openai-compatible', baseUrl: 'https://api.githubcopilot.com', needsKey: false, hint: 'GitHub Copilot subscription via OAuth', builtinProviderId: 'github-copilot', oauth: true, category: 'cloud' },
  { id: 'deepseek', label: 'DeepSeek', kind: 'openai-compatible', baseUrl: 'https://api.deepseek.com/v1', needsKey: true, hint: 'DeepSeek Chat & Reasoner', builtinProviderId: 'deepseek', category: 'cloud' },
  { id: 'xai', label: 'xAI (Grok)', kind: 'openai-compatible', baseUrl: 'https://api.x.ai/v1', needsKey: true, hint: 'Grok models (API key or SuperGrok OAuth)', builtinProviderId: 'xai', oauth: true, category: 'cloud' },
  { id: 'mistral', label: 'Mistral', kind: 'mistral', baseUrl: 'https://api.mistral.ai/v1', needsKey: true, hint: 'Native Mistral Conversations API', builtinProviderId: 'mistral', category: 'cloud' },
  { id: 'groq', label: 'Groq', kind: 'openai-compatible', baseUrl: 'https://api.groq.com/openai/v1', needsKey: true, hint: 'Ultra-fast LPU inference', builtinProviderId: 'groq', category: 'cloud' },
  { id: 'cerebras', label: 'Cerebras', kind: 'openai-compatible', baseUrl: 'https://api.cerebras.ai/v1', needsKey: true, hint: 'High-speed wafer-scale inference', builtinProviderId: 'cerebras', category: 'cloud' },
  { id: 'amazon-bedrock', label: 'Amazon Bedrock', kind: 'amazon-bedrock', baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com', needsKey: false, hint: 'AWS Converse Stream (uses AWS credentials/env)', builtinProviderId: 'amazon-bedrock', category: 'cloud' },
  { id: 'google-vertex', label: 'Google Vertex AI', kind: 'google-vertex', baseUrl: 'https://us-central1-aiplatform.googleapis.com', needsKey: false, hint: 'Google Cloud Vertex AI (uses ADC / GOOGLE_CLOUD_PROJECT)', builtinProviderId: 'google-vertex', category: 'cloud' },
  { id: 'azure', label: 'Azure OpenAI', kind: 'azure', baseUrl: 'https://YOUR-RESOURCE.openai.azure.com/openai/v1', needsKey: true, hint: 'Azure OpenAI Responses API', builtinProviderId: 'azure', category: 'cloud' },
  // Local servers & gateways
  { id: 'lemonade', label: 'Lemonade Server', kind: 'openai-compatible', baseUrl: 'http://localhost:13305/api/v1', needsKey: false, hint: 'Local multi-backend server (GPU/NPU/CPU) on :13305', category: 'local' },
  { id: 'lmstudio', label: 'LM Studio', kind: 'openai-compatible', baseUrl: 'http://localhost:1234/v1', needsKey: false, hint: 'Local server — start it from the Developer tab', category: 'local' },
  { id: 'ollama', label: 'Ollama', kind: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', needsKey: false, hint: 'Local server on :11434', category: 'local' },
  { id: 'llamacpp', label: 'llama.cpp server', kind: 'openai-compatible', baseUrl: 'http://localhost:8080/v1', needsKey: false, hint: 'llama-server --port 8080', category: 'local' },
  { id: 'vllm', label: 'vLLM / oMLX', kind: 'openai-compatible', baseUrl: 'http://localhost:8000/v1', needsKey: false, hint: 'vllm serve or oMLX on :8000', category: 'local' },
  { id: 'litellm', label: 'LiteLLM', kind: 'openai-compatible', baseUrl: 'http://localhost:4000/v1', needsKey: false, hint: 'LiteLLM Proxy on :4000: a virtual key, or the master key', category: 'gateway' },
  { id: 'custom', label: 'Custom (OpenAI-compatible)', kind: 'openai-compatible', baseUrl: 'http://localhost:5000/v1', needsKey: false, hint: 'Any /v1/chat/completions endpoint', category: 'gateway' }
]

const API_FOR_KIND: Record<ProviderKind, Api> = {
  openai: 'openai-responses',
  anthropic: 'anthropic-messages',
  google: 'google-generative-ai',
  'google-vertex': 'google-vertex',
  'amazon-bedrock': 'bedrock-converse-stream',
  azure: 'azure-openai-responses',
  mistral: 'mistral-conversations',
  'openai-codex': 'openai-codex-responses',
  'openai-compatible': 'openai-completions'
}

const DEFAULT_COMPLETE_RETRY: RetryPolicy = {
  enabled: true,
  maxRetries: 2,
  baseDelayMs: 1000,
  maxAgentDelayMs: 15_000
}

interface ProviderRow {
  id: string
  name: string
  kind: ProviderKind
  base_url: string
  api_key: Uint8Array | null
  headers: string
  models: string
  enabled: number
  created_at: number
}

export interface CompleteInput {
  system?: string
  prompt?: string
  context?: Context
  maxTokens?: number
  temperature?: number
  thinking?: ThinkingLevel
  signal?: AbortSignal
  /** Disable automatic retry on transient provider errors (default: enabled). */
  retry?: boolean
}

export class ProviderService {
  /** "providerId/modelId" for models that rejected a custom temperature this session. */
  private noTemperature = new Set<string>()
  /** Providers that exist only while something serves them (runners on the Run page / Lemonade); never saved. */
  private transient = new Map<string, Provider>()
  /** Hydrated persistent providers keyed by id (avoids repeated SQLite reads, JSON parses and keychain decrypts). */
  private cache = new Map<string, Provider>()
  /** Ordered snapshot of persistent providers (null = reload on next list()). */
  private listCache: Provider[] | null = null
  /** Why an unknown provider id can't be used right now (e.g. its runner is stopped), or null. */
  missingHint: (id: string) => string | null = () => null
  /** Canonical pi-coding-agent ModelRuntime manager. */
  readonly modelRuntime: ClothModelRuntime

  constructor(
    private ctx: Ctx,
    readonly usage: UsageService = new UsageService(ctx)
  ) {
    this.modelRuntime = new ClothModelRuntime(ctx)
    usage.pricing = (providerId, modelId) => this.pricing(providerId, modelId)
  }

  /** Set browser opener for interactive OAuth flows. */
  setOpenUrl(openUrl?: (url: string) => void): void {
    this.modelRuntime.openUrl = openUrl
  }

  /** Settle in-flight OAuth/credential writes cleanly before app exit. */
  async settle(): Promise<void> {
    await this.modelRuntime.settle()
  }

  /** USD per 1M tokens: the user's price for the model, else its provider's listed price, else the built-in catalogue; null when unknown or free. */
  pricing(providerId: string, modelId: string): Pricing | null {
    try {
      const provider = this.get(providerId)
      const c = modelCost(provider, provider.models.find((m) => m.id === modelId), modelId)
      return c.input > 0 || c.output > 0 ? c : null
    } catch {
      return null
    }
  }

  presets(): ProviderPreset[] {
    return PROVIDER_PRESETS
  }

  /** Header secrets saved before they were encrypted get encrypted now. */
  sealAtRest(): void {
    const seal = sealer(this.ctx.secrets)
    let changed = false
    for (const row of this.ctx.db.prepare('SELECT id, headers FROM providers').all() as unknown as { id: string; headers: string }[]) {
      const sealed = JSON.stringify(mapSecrets(json(row.headers, {}), seal))
      if (sealed !== row.headers) {
        this.ctx.db.prepare('UPDATE providers SET headers = ? WHERE id = ?').run(sealed, row.id)
        changed = true
      }
    }
    if (changed) {
      this.cache.clear()
      this.listCache = null
    }
  }

  list(): Provider[] {
    if (!this.listCache) {
      const rows = this.ctx.db.prepare('SELECT * FROM providers ORDER BY created_at').all() as unknown as ProviderRow[]
      this.listCache = rows.map((r) => {
        const p = toProvider(r, this.ctx.secrets, this.ctx)
        this.cache.set(p.id, p)
        return p
      })
    }
    return [...this.listCache, ...this.transient.values()]
  }

  get(id: string): Provider {
    const live = this.transient.get(id)
    if (live) return live
    const cached = this.cache.get(id)
    if (cached) return cached
    const p = toProvider(this.row(id), this.ctx.secrets, this.ctx)
    this.cache.set(id, p)
    return p
  }

  /** Add or replace a provider that lives only in memory (a running local model or Lemonade Server). */
  setTransient(provider: Provider): void {
    const before = this.transient.get(provider.id)
    this.transient.set(provider.id, provider)
    // Tell the windows when what it offers changed, so pickers and the Library list it without a reload.
    const shape = (p: Provider | undefined) => (p ? JSON.stringify([p.baseUrl, p.models.map((m) => [m.id, m.image, m.embedding, m.vision, m.reasoning, m.contextWindow])]) : '')
    if (shape(before) !== shape(provider)) this.ctx.emit('providers', { type: 'changed', providerId: provider.id } satisfies ProviderEvent)
    const rt = this.modelRuntime.current()
    if (rt) this.syncProviderToRuntime(rt, provider)
  }

  removeTransient(id: string): void {
    if (this.transient.delete(id)) this.ctx.emit('providers', { type: 'changed', providerId: id } satisfies ProviderEvent)
    this.modelRuntime.unregisterClothProvider(id)
  }

  create(input: ProviderInput): Provider {
    const id = newId('prv_')
    const baseUrl = normalizeBaseUrl(input.baseUrl)
    this.ctx.db
      .prepare(
        `INSERT INTO providers (id, name, kind, base_url, api_key, headers, models, enabled, created_at)
         VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?)`
      )
      .run(
        id,
        input.name.trim() || 'Provider',
        input.kind,
        baseUrl,
        input.apiKey ? this.ctx.secrets.encrypt(input.apiKey) : null,
        JSON.stringify(mapSecrets(input.headers ?? {}, sealer(this.ctx.secrets))),
        input.enabled === false ? 0 : 1,
        Date.now()
      )
    this.invalidate(id)
    return this.get(id)
  }

  update(id: string, input: Partial<ProviderInput>): Provider {
    this.notTransient(id)
    const cur = this.row(id)
    const apiKey =
      input.apiKey === undefined ? cur.api_key : input.apiKey === '' ? null : this.ctx.secrets.encrypt(input.apiKey)
    this.ctx.db
      .prepare('UPDATE providers SET name = ?, kind = ?, base_url = ?, api_key = ?, headers = ?, enabled = ? WHERE id = ?')
      .run(
        input.name ?? cur.name,
        input.kind ?? cur.kind,
        input.baseUrl ? normalizeBaseUrl(input.baseUrl) : cur.base_url,
        apiKey,
        // Masked header values sent back unchanged keep what's saved; everything secret is stored encrypted.
        JSON.stringify(mapSecrets(input.headers ? restoreHeaders(input.headers, mapSecrets(json(cur.headers, {}), opener(this.ctx.secrets))) : json(cur.headers, {}), sealer(this.ctx.secrets))),
        input.enabled === undefined ? cur.enabled : input.enabled ? 1 : 0,
        id
      )
    this.invalidate(id)
    return this.get(id)
  }

  remove(id: string): void {
    this.notTransient(id)
    this.ctx.db.prepare('DELETE FROM providers WHERE id = ?').run(id)
    this.ctx.kv.delete(`provider.meta.${id}`)
    this.invalidate(id)
    this.modelRuntime.unregisterClothProvider(id)
  }

  /** Save a model list edited by hand (e.g. flagging a model as embedding). */
  setModels(id: string, models: ModelInfo[]): Provider {
    const live = this.transient.get(id)
    if (live) {
      const next = { ...live, models }
      this.transient.set(id, next)
      const rt = this.modelRuntime.current()
      if (rt) this.syncProviderToRuntime(rt, next)
      return this.get(id)
    }
    this.row(id)
    this.ctx.db.prepare('UPDATE providers SET models = ? WHERE id = ?').run(JSON.stringify(models), id)
    this.invalidate(id)
    return this.get(id)
  }

  private invalidate(id: string): void {
    this.cache.delete(id)
    this.listCache = null
    const rt = this.modelRuntime.current()
    if (rt) {
      try {
        this.syncProviderToRuntime(rt, this.get(id))
      } catch {
        rt.unregisterProvider(id)
      }
    }
  }

  /** Sync a Cloth provider and its resolved models into `ModelRuntime`. */
  private syncProviderToRuntime(rt: import('@earendil-works/pi-coding-agent').ModelRuntime, provider: Provider, extraModel?: Model<Api>): void {
    const api = API_FOR_KIND[provider.kind]
    const models = provider.models
      .filter((m) => !m.embedding && !m.image)
      .map((m) => this.buildPiModel(provider, m))
    if (extraModel && !models.some((m) => m.id === extraModel.id)) models.push(extraModel)
    const key = this.apiKey(provider.id)
    this.modelRuntime.syncClothProvider(rt, provider, key, api, models)
  }

  async test(id: string): Promise<ProviderTestResult> {
    const started = Date.now()
    try {
      const models = await this.fetchModels(id)
      return { ok: true, latencyMs: Date.now() - started, message: `Reachable — ${models.length} models`, models }
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - started, message: errorMessage(certificateHint(err, this.get(id).baseUrl)) }
    }
  }

  async refreshModels(id: string): Promise<Provider> {
    const fetched = await this.fetchModels(id).catch((err: unknown) => {
      throw certificateHint(err, this.get(id).baseUrl)
    })
    // Keep user overrides (e.g. embedding flag, pricing) for models we already know.
    const previous = new Map(this.get(id).models.map((m) => [m.id, m]))
    const merged = fetched.map((m) => {
      const prev = previous.get(m.id)
      if (!prev) return m
      // Capability flags only get switched on by detection; a user's ticks are never removed.
      return { ...m, ...prev, id: m.id, reasoning: prev.reasoning || m.reasoning, vision: prev.vision || m.vision, ...freshLimits(m) }
    })
    return this.setModels(id, merged)
  }

  private limitChecks = new Map<string, number>()

  /**
   * Re-read one model's context size from its provider (e.g. after switching a chat to it, or once a
   * local server has loaded it). Throttled per model unless forced; never drops models from the list.
   */
  async refreshModel(ref: ModelRef, opts: { force?: boolean; timeoutMs?: number } = {}): Promise<ModelInfo | null> {
    const key = `${ref.providerId}:${ref.modelId}`
    const last = this.limitChecks.get(key) ?? 0
    const current = () => this.get(ref.providerId).models.find((m) => m.id === ref.modelId) ?? null
    if (!opts.force && Date.now() - last < 15_000) return current()
    this.limitChecks.set(key, Date.now())
    const fetched = (await this.fetchModels(ref.providerId, opts.timeoutMs ?? 4000)).find((m) => m.id === ref.modelId)
    const provider = this.get(ref.providerId)
    const existing = provider.models.find((m) => m.id === ref.modelId)
    if (!fetched) return existing ?? null
    const next = existing ? { ...existing, ...freshLimits(fetched), contextSource: fetched.contextSource ?? existing.contextSource } : fetched
    if (existing && next.contextWindow === existing.contextWindow && next.maxTokens === existing.maxTokens && next.contextSource === existing.contextSource) return existing
    this.setModels(ref.providerId, existing ? provider.models.map((m) => (m.id === ref.modelId ? next : m)) : [...provider.models, next])
    return next
  }

  apiKey(id: string): string {
    if (this.transient.has(id)) return ''
    const row = this.row(id)
    return row.api_key ? this.ctx.secrets.decrypt(row.api_key) : ''
  }

  /** Build a full `pi-ai` `Model<Api>` preserving catalog `compat`, `thinkingLevelMap`, `promptCache`, `inputLimits`, `cost.tiers`, and `samplingParams`. */
  private buildPiModel(provider: Provider, storedOrGuessed: ModelInfo): Model<Api> {
    const info = contextIsGuess(storedOrGuessed) ? { ...storedOrGuessed, ...catalogLimits(provider, storedOrGuessed.id) } : storedOrGuessed
    const cat = catalogModel(provider, info.id) ?? (isLocalUrl(provider.baseUrl) ? catalogCapabilities(info.id) : null)
    const api = API_FOR_KIND[provider.kind]
    const cost = modelCost(provider, info, info.id)
    // Preserve catalog tiered pricing (e.g. >200K input context tiers) when not local and using catalog/default price.
    if (!isLocalUrl(provider.baseUrl) && cat?.cost?.tiers && !info.pricing && !info.listPrice) {
      cost.tiers = cat.cost.tiers
    }

    const model: Model<Api> = {
      id: info.id,
      name: info.name,
      api,
      provider: provider.authType === 'oauth' && provider.builtinProviderId ? provider.builtinProviderId : provider.id,
      baseUrl: provider.baseUrl,
      reasoning: info.reasoning,
      input: info.vision ? ['text', 'image'] : ['text'],
      ...(cat?.inputLimits ? { inputLimits: cat.inputLimits } : {}),
      cost,
      contextWindow: info.contextWindow,
      maxTokens: info.maxTokens,
      ...(cat?.promptCache ? { promptCache: cat.promptCache } : {}),
      ...(cat?.samplingParams ? { samplingParams: cat.samplingParams } : {}),
      ...(cat?.samplingParamsByThinkingLevel ? { samplingParamsByThinkingLevel: cat.samplingParamsByThinkingLevel } : {}),
      ...(cat?.thinkingLevelMap ? { thinkingLevelMap: { ...cat.thinkingLevelMap } } : {}),
      headers: Object.keys(provider.headers).length ? provider.headers : cat?.headers
    }

    // Preserve catalog compat when APIs match, merging safe defaults for generic OpenAI-compatible servers
    // without clobbering provider-specific thinkingFormat / chatTemplateKwargs / cacheControlFormat / routing.
    if (cat?.compat && cat.api === api) {
      ;(model as { compat?: unknown }).compat = { ...cat.compat }
    }

    if (api === 'openai-completions') {
      const baseCompat = ((model as Model<'openai-completions'>).compat ?? {}) as NonNullable<Model<'openai-completions'>['compat']>
      const isHostedKnown = !isLocalUrl(provider.baseUrl) && cat?.api === 'openai-completions' && !!cat.compat
      ;(model as Model<'openai-completions'>).compat = {
        supportsDeveloperRole: isHostedKnown ? baseCompat.supportsDeveloperRole : false,
        supportsStore: isHostedKnown ? baseCompat.supportsStore : false,
        supportsStrictMode: isHostedKnown ? baseCompat.supportsStrictMode : false,
        ...baseCompat,
        supportsReasoningEffort: baseCompat.supportsReasoningEffort ?? info.reasoning
      }
      // Local reasoning models (Qwen 3.x, DeepSeek-R1, …) think by default. With thinking "off",
      // send reasoning_effort "none" so they answer directly (LM Studio / Ollama / Lemonade honour it).
      if (info.reasoning) {
        const existingMap = (model.thinkingLevelMap ?? {}) as Record<string, string | null | undefined>
        const map: Record<string, string | null | undefined> = info.efforts?.length
          ? { ...existingMap, ...effortMap(info.efforts) }
          : { off: 'none', ...existingMap }
        // A model that can't switch thinking off gets no reasoning_effort at all when off (its server's default).
        if (info.offEffort === null) delete map.off
        else if (info.offEffort) map.off = info.offEffort
        model.thinkingLevelMap = map
      }
    }
    return model
  }

  /** Build a pi-ai Model for a registered provider + model id. */
  resolve(ref: ModelRef): { model: Model<Api>; apiKey: string } {
    const provider = this.get(ref.providerId)
    if (!provider.enabled) throw new Error(`Provider "${provider.name}" is disabled`)
    const stored = provider.models.find((m) => m.id === ref.modelId)
    const info = stored ?? guessModelInfo(provider, ref.modelId)
    const model = this.buildPiModel(provider, info)
    // Local servers accept any key; pi-ai still wants a non-empty one. OAuth/ambient providers resolve auth via ModelRuntime.
    const key = this.apiKey(provider.id)
    const needsFallback = !key && provider.authType !== 'oauth' && provider.authType !== 'ambient'
    return { model, apiKey: key || (needsFallback ? 'cloth-local' : '') }
  }

  /** Stream a model response directly through `ModelRuntime` (used by `Agent` in `chat.ts`). */
  streamSimple(model: Model<Api>, context: Context, options: ModelsSimpleStreamOptions = {}): AssistantMessageEventStream {
    let provider: Provider | null = null
    try {
      provider = this.get(model.provider)
    } catch {
      /* Built-in OAuth provider id handled directly by ModelRuntime */
    }
    const clampedReasoning = options.reasoning ? clampThinkingLevel(model, options.reasoning) : undefined
    const effectiveReasoning = clampedReasoning && clampedReasoning !== 'off' ? clampedReasoning : undefined
    return this.modelRuntime.streamSimple(model, context, {
      ...options,
      reasoning: effectiveReasoning,
      identity: options.identity ?? CLOTH_IDENTITY,
      sync: provider ? (rt) => this.syncProviderToRuntime(rt, provider!, model) : undefined
    })
  }

  /** Generate images via `ModelRuntime.generateImages()`. */
  async generateImages(providerId: string, model: ImageModel<ImageApi>, context: ImagesContext, signal?: AbortSignal): Promise<AssistantImages> {
    const provider = this.get(providerId)
    const apiKey = this.apiKey(provider.id)
    return this.modelRuntime.generateImages(model, context, {
      apiKey: apiKey || undefined,
      signal,
      sync: (rt) => this.syncProviderToRuntime(rt, provider)
    })
  }

  describe(ref: ModelRef | null): string {
    if (!ref) return 'no model'
    try {
      return `${this.get(ref.providerId).name} · ${ref.modelId}`
    } catch {
      return ref.modelId
    }
  }

  /** One-shot completion that returns the assistant text, backed by `ModelRuntime` + `retryAssistantCall`. */
  async complete(ref: ModelRef, input: CompleteInput): Promise<{ text: string; message: AssistantMessage }> {
    const { model, apiKey } = this.resolve(ref)
    const context: Context = input.context ?? {
      systemPrompt: input.system,
      messages: [{ role: 'user', content: input.prompt ?? '', timestamp: Date.now() }]
    }
    const clamped = input.thinking && input.thinking !== 'off' && model.reasoning ? clampThinkingLevel(model, input.thinking as ModelThinkingLevel) : undefined
    const thinking = clamped && clamped !== 'off' ? clamped : undefined
    const modelKey = `${ref.providerId}/${ref.modelId}`
    const retryPolicy: RetryPolicy | undefined = input.retry === false ? undefined : DEFAULT_COMPLETE_RETRY

    const call = async (m: Model<Api>): Promise<AssistantMessage> => {
      const temperature = this.noTemperature.has(modelKey) ? undefined : input.temperature
      const sendOnce = (t: number | undefined) =>
        retryAssistantCall(
          () =>
            this.streamSimple(m, context, {
              apiKey: apiKey || undefined,
              maxTokens: input.maxTokens ?? Math.min(model.maxTokens, 8192),
              temperature: t,
              signal: input.signal,
              reasoning: thinking
            }).result(),
          retryPolicy,
          input.signal
        )
      const t0 = Date.now()
      const first = await sendOnce(temperature)
      this.usage.message(first, first.durationMs ?? Date.now() - t0, ref)
      // Reasoning-class models (OpenAI o-series, gpt-5+, …) only accept their default temperature.
      if (temperature !== undefined && first.stopReason === 'error' && rejectsTemperature(first.errorMessage)) {
        this.noTemperature.add(modelKey)
        this.ctx.log('providers', `${modelKey} rejects temperature; retrying with the model default`)
        const t1 = Date.now()
        const second = await sendOnce(undefined)
        this.usage.message(second, second.durationMs ?? Date.now() - t1, ref)
        return second
      }
      return first
    }
    let message = await call(model)
    if (message.stopReason === 'error' || message.stopReason === 'aborted') {
      throw new Error(message.errorMessage || `Model call ${message.stopReason}`)
    }
    // A model we didn't know reasons by default can burn the whole output budget thinking and
    // never answer. Retry once with thinking explicitly disabled.
    if (!thinking && !textOf(message) && hasThinking(message) && model.api === 'openai-completions') {
      const noThink: Model<Api> = {
        ...model,
        reasoning: true,
        thinkingLevelMap: { ...model.thinkingLevelMap, off: 'none' },
        compat: { ...(model as Model<'openai-completions'>).compat, supportsReasoningEffort: true }
      } as Model<Api>
      message = await call(noThink)
      if (message.stopReason === 'error' || message.stopReason === 'aborted') {
        throw new Error(message.errorMessage || `Model call ${message.stopReason}`)
      }
    }
    const text = stripThinkTags(textOf(message))
    if (!text.trim() && message.stopReason === 'length') {
      throw new Error(
        `${ref.modelId} used its whole output budget${hasThinking(message) ? ' reasoning' : ''} and returned no answer. Tick “Reason” for it on the Models page so Cloth can switch thinking off, or use a different model.`
      )
    }
    return { text, message }
  }

  /** OpenAI-compatible /embeddings. Batches inputs; returns one vector per text. */
  async embed(ref: ModelRef, texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    const provider = this.get(ref.providerId)
    if (provider.kind === 'anthropic') throw new Error('Anthropic does not offer an embeddings endpoint')
    const key = this.apiKey(provider.id)
    const out: Float32Array[] = []
    const batchSize = 32
    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize)
      const t0 = Date.now()
      const res = await fetch(`${provider.baseUrl}/embeddings`, {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          ...(key ? { authorization: `Bearer ${key}` } : {}),
          ...provider.headers
        },
        body: JSON.stringify({ model: ref.modelId, input: batch })
      })
      if (!res.ok) {
        this.usage.embed(ref.providerId, ref.modelId, 0, Date.now() - t0, false)
        throw new Error(`Embeddings ${res.status}: ${(await res.text()).slice(0, 300)}`)
      }
      const body = (await res.json()) as { data: { index: number; embedding: number[] }[]; usage?: { prompt_tokens?: number; total_tokens?: number } }
      // Servers that don't report usage get a chars/4 estimate.
      const tokens = body.usage?.prompt_tokens ?? body.usage?.total_tokens ?? Math.ceil(batch.reduce((n, t) => n + t.length, 0) / 4)
      this.usage.embed(ref.providerId, ref.modelId, tokens, Date.now() - t0, true)
      const sorted = [...body.data].sort((a, b) => a.index - b.index)
      for (const d of sorted) out.push(normalize(Float32Array.from(d.embedding)))
    }
    return out
  }

  // ── Auto-Detection & OAuth (powered by ModelRuntime) ────────────────────────

  /** List built-in OAuth providers and whether each is currently signed in. */
  async oauthProviders(): Promise<OAuthProviderInfo[]> {
    return this.modelRuntime.oauthProviders()
  }

  /** Sign in to a built-in OAuth provider via ModelRuntime and ensure a Cloth provider row exists for it. */
  async loginOAuth(builtinProviderId: string): Promise<Provider> {
    await this.modelRuntime.loginOAuth(builtinProviderId)
    const preset = PROVIDER_PRESETS.find((p) => p.builtinProviderId === builtinProviderId || p.id === builtinProviderId)
    const rt = await this.modelRuntime.ensure()
    const piProvider = rt.getProvider(builtinProviderId)
    const name = preset?.label ?? piProvider?.name ?? builtinProviderId
    const kind: ProviderKind = preset?.kind ?? (builtinProviderId === 'anthropic' ? 'anthropic' : builtinProviderId === 'openai' ? 'openai' : builtinProviderId === 'openai-codex' ? 'openai-codex' : 'openai-compatible')
    const baseUrl = preset?.baseUrl ?? piProvider?.baseUrl ?? 'https://api.openai.com/v1'

    let existing = this.list().find((p) => !p.local && (p.builtinProviderId === builtinProviderId || p.name.toLowerCase() === name.toLowerCase()))
    if (!existing) {
      existing = this.create({ name, kind, baseUrl })
    }
    this.ctx.kv.set(`provider.meta.${existing.id}`, { builtinProviderId, authType: 'oauth' })
    this.invalidate(existing.id)
    const models = builtinCatalogModelInfos(builtinProviderId)
    if (models.length) this.setModels(existing.id, models)
    return this.get(existing.id)
  }

  submitOAuthInput(promptId: string, value: string): void {
    this.modelRuntime.submitOAuthInput(promptId, value)
  }

  cancelOAuth(providerId: string): void {
    this.modelRuntime.cancelOAuth(providerId)
  }

  async logoutOAuth(builtinProviderId: string): Promise<void> {
    await this.modelRuntime.logoutOAuth(builtinProviderId)
    for (const p of this.list()) {
      if (p.builtinProviderId === builtinProviderId && p.authType === 'oauth') {
        this.ctx.kv.delete(`provider.meta.${p.id}`)
        this.invalidate(p.id)
      }
    }
  }

  /**
   * Detect available local servers (Lemonade, Ollama, LM Studio, llama.cpp, vLLM/oMLX, Jan) and
   * ambient/OAuth cloud credentials via ModelRuntime so users can connect them in one click.
   */
  async detect(): Promise<DetectedProvider[]> {
    const existing = this.list()
    const hasUrl = (url: string) => {
      const norm = normalizeBaseUrl(url).toLowerCase()
      return existing.some((p) => normalizeBaseUrl(p.baseUrl).toLowerCase() === norm)
    }
    const hasBuiltin = (bid: string) =>
      existing.some((p) => p.builtinProviderId === bid || builtinProviderIdFor(p) === bid)

    const out: DetectedProvider[] = []

    // 1. Probe common localhost servers concurrently with tight timeouts.
    const localProbes: { id: string; name: string; baseUrl: string; probeUrl: string; kind: ProviderKind }[] = [
      { id: 'lemonade', name: 'Lemonade Server', baseUrl: 'http://127.0.0.1:13305/api/v1', probeUrl: 'http://127.0.0.1:13305/api/v1/models', kind: 'openai-compatible' },
      { id: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', probeUrl: 'http://127.0.0.1:11434/api/tags', kind: 'openai-compatible' },
      { id: 'lmstudio', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', probeUrl: 'http://127.0.0.1:1234/v1/models', kind: 'openai-compatible' },
      { id: 'llamacpp', name: 'llama.cpp server', baseUrl: 'http://127.0.0.1:8080/v1', probeUrl: 'http://127.0.0.1:8080/v1/models', kind: 'openai-compatible' },
      { id: 'vllm', name: 'vLLM / oMLX', baseUrl: 'http://127.0.0.1:8000/v1', probeUrl: 'http://127.0.0.1:8000/v1/models', kind: 'openai-compatible' },
      { id: 'jan', name: 'Jan', baseUrl: 'http://127.0.0.1:1337/v1', probeUrl: 'http://127.0.0.1:1337/v1/models', kind: 'openai-compatible' }
    ]

    const localResults = await Promise.all(
      localProbes.map(async (probe): Promise<DetectedProvider | null> => {
        try {
          const res = await fetch(probe.probeUrl, { signal: AbortSignal.timeout(1200) })
          if (!res.ok) return null
          const body = (await res.json().catch(() => ({}))) as { data?: unknown[]; models?: unknown[] }
          const count = Array.isArray(body.data) ? body.data.length : Array.isArray(body.models) ? body.models.length : undefined
          return {
            id: probe.id,
            name: probe.name,
            kind: probe.kind,
            baseUrl: probe.baseUrl,
            source: 'local-server',
            detail: count !== undefined ? `Running locally (${count} ${count === 1 ? 'model' : 'models'})` : 'Running locally',
            modelCount: count,
            alreadyConnected: hasUrl(probe.baseUrl) || hasUrl(probe.baseUrl.replace('127.0.0.1', 'localhost'))
          }
        } catch {
          return null
        }
      })
    )
    for (const r of localResults) if (r) out.push(r)

    // 2. Check ambient env / AWS / GCP / stored OAuth credentials via ModelRuntime.
    const authChecks = await this.modelRuntime.checkBuiltinAuth()
    for (const preset of PROVIDER_PRESETS) {
      if (!preset.builtinProviderId) continue
      const check = authChecks.get(preset.builtinProviderId)
      if (!check) continue
      const models = getBuiltinModels(preset.builtinProviderId as never) as Model<Api>[]
      out.push({
        id: preset.id,
        name: preset.label,
        kind: preset.kind,
        baseUrl: preset.baseUrl,
        source: check.type === 'oauth' ? 'oauth' : 'environment',
        detail: check.source ? `Detected via ${check.source}` : check.type === 'oauth' ? 'Signed in via OAuth' : 'Configured in environment',
        modelCount: models.length || undefined,
        builtinProviderId: preset.builtinProviderId,
        alreadyConnected: hasBuiltin(preset.builtinProviderId)
      })
    }

    return out
  }

  private async fetchModels(id: string, timeoutMs = 10_000): Promise<ModelInfo[]> {
    const provider = this.get(id)
    const key = this.apiKey(id)
    const signal = AbortSignal.timeout(timeoutMs)

    // OAuth or ambient cloud providers without a raw /models listing (Bedrock, Vertex, Codex, Copilot)
    // pull their authoritative catalog directly from ModelRuntime.
    if (
      provider.authType === 'oauth' ||
      provider.kind === 'amazon-bedrock' ||
      provider.kind === 'google-vertex' ||
      provider.kind === 'openai-codex'
    ) {
      const bid = builtinProviderIdFor(provider)
      if (bid) {
        const models = builtinCatalogModelInfos(bid)
        if (models.length) return models
      }
    }

    if (provider.kind === 'anthropic') {
      const all: ModelInfo[] = []
      let afterId: string | undefined
      for (let page = 0; page < 5; page++) {
        const qs = new URLSearchParams({ limit: '100', ...(afterId ? { after_id: afterId } : {}) })
        const res = await fetch(`${provider.baseUrl}/v1/models?${qs}`, {
          signal,
          headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', ...provider.headers }
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
        const body = (await res.json()) as { data: { id: string; display_name?: string }[]; has_more?: boolean; last_id?: string }
        for (const m of body.data ?? []) all.push({ ...guessModelInfo(provider, m.id), name: m.display_name ?? m.id })
        if (!body.has_more || !body.last_id) break
        afterId = body.last_id
      }
      return all
    }

    if (provider.kind === 'google') {
      const base = provider.baseUrl.replace(/\/+$/, '')
      const url = `${base}/models?pageSize=100${key ? `&key=${encodeURIComponent(key)}` : ''}`
      const res = await fetch(url, { signal, headers: provider.headers })
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
      const body = (await res.json()) as {
        models?: {
          name: string
          displayName?: string
          inputTokenLimit?: number
          outputTokenLimit?: number
          supportedGenerationMethods?: string[]
        }[]
      }
      const models: ModelInfo[] = []
      for (const m of body.models ?? []) {
        const methods = m.supportedGenerationMethods ?? []
        const isEmbed = methods.includes('embedContent') && !methods.includes('generateContent')
        if (!methods.includes('generateContent') && !isEmbed) continue
        const modelId = m.name.replace(/^models\//, '')
        const info = guessModelInfo(provider, modelId)
        info.name = m.displayName || info.name
        info.embedding = isEmbed
        if (m.inputTokenLimit && m.inputTokenLimit > 0) {
          info.contextWindow = m.inputTokenLimit
          info.contextSource = 'server'
        }
        if (m.outputTokenLimit && m.outputTokenLimit > 0) info.maxTokens = m.outputTokenLimit
        models.push(info)
      }
      return models
    }

    const res = await fetch(`${provider.baseUrl}/models`, {
      signal,
      headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...provider.headers }
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
    const body = (await res.json()) as {
      data?: {
        id: string
        context_length?: number
        max_model_len?: number
        architecture?: { input_modalities?: string[]; output_modalities?: string[] }
        supported_parameters?: string[]
        pricing?: Record<string, string | number | undefined>
        top_provider?: { max_completion_tokens?: number | null }
        labels?: string[]
        recipe?: string
        downloaded?: boolean
      }[]
    }
    const models = (body.data ?? []).map((m) => {
      const info = guessModelInfo(provider, m.id)
      const ctxLen = m.context_length || m.max_model_len
      if (ctxLen && ctxLen > 0) {
        info.contextWindow = ctxLen
        info.contextSource = 'server'
      }
      if (m.top_provider?.max_completion_tokens) info.maxTokens = m.top_provider.max_completion_tokens
      // OpenRouter (and routers like it) list each model's current price, per token.
      const listed = serverPrice(m.pricing)
      if (listed && !isLocalUrl(provider.baseUrl)) info.listPrice = listed
      // OpenRouter lists input & output modalities plus supported_parameters (reasoning, tools, etc.).
      if (m.architecture?.input_modalities?.includes('image')) info.vision = true
      if (m.architecture?.output_modalities?.includes('image')) info.image = true
      if (m.supported_parameters?.includes('reasoning') || m.supported_parameters?.includes('include_reasoning')) info.reasoning = true
      // Lemonade Server includes `labels` directly on /api/v1/models entries.
      if (Array.isArray(m.labels)) {
        if (m.labels.includes('vision')) info.vision = true
        if (m.labels.includes('reasoning')) info.reasoning = true
        if (m.labels.includes('embeddings')) info.embedding = true
        if (m.labels.includes('image')) info.image = true
      }
      return info
    })
    if (provider.kind === 'openai-compatible') {
      await Promise.all([
        enrichFromLmStudio(provider.baseUrl, models),
        enrichFromLiteLlm(provider, key, models),
        enrichFromOllama(provider.baseUrl, models),
        enrichFromLlamaServer(provider.baseUrl, models)
      ])
    }
    if (provider.kind === 'openai') {
      // The OpenAI list includes audio/image/moderation models that can't chat.
      return models.filter((m) => m.image || (/^(gpt|o\d|chatgpt|codex|text-embedding)/.test(m.id) && !/(audio|realtime|tts|transcribe|image|search)/.test(m.id)))
    }
    return models
  }

  private row(id: string): ProviderRow {
    const row = this.ctx.db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as ProviderRow | undefined
    if (!row) throw new Error(this.missingHint(id) ?? `Unknown provider ${id}`)
    return row
  }

  private notTransient(id: string): void {
    const live = this.transient.get(id)
    if (live) throw new Error(`${live.name} runs on this PC; change it on the Run page`)
  }
}

function builtinCatalogModelInfos(builtinProviderId: string): ModelInfo[] {
  const list = (getBuiltinModels(builtinProviderId as never) as Model<Api>[]) ?? []
  return list.map((m) => ({
    id: m.id,
    name: m.name,
    contextWindow: m.contextWindow,
    maxTokens: m.maxTokens,
    reasoning: m.reasoning,
    vision: m.input.includes('image'),
    embedding: false,
    contextSource: 'catalog' as const
  }))
}

const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh'] as const

/**
 * For a model that takes only some efforts: every level it doesn't take is sent as the nearest one it does,
 * rounding up (Bonsai 2: high → xhigh), and off or minimal as its lowest.
 */
export function effortMap(efforts: NonNullable<ModelInfo['efforts']>): Record<string, string> {
  const allowed = EFFORT_ORDER.filter((e) => efforts.includes(e))
  const map: Record<string, string> = { off: allowed[0], minimal: allowed[0] }
  EFFORT_ORDER.forEach((e, i) => {
    if (allowed.includes(e)) return
    map[e] = EFFORT_ORDER.slice(i).find((x) => allowed.includes(x)) ?? allowed[allowed.length - 1]
  })
  map.max = allowed[allowed.length - 1]
  return map
}

function toProvider(row: ProviderRow, secrets: Secrets, ctx: Ctx): Provider {
  const meta = ctx.kv.get<{ builtinProviderId?: string; authType?: Provider['authType'] } | null>(`provider.meta.${row.id}`, null)
  const hasApiKey = !!row.api_key && row.api_key.length > 0
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    baseUrl: row.base_url,
    hasApiKey,
    headers: mapSecrets(json(row.headers, {}), opener(secrets)),
    models: json(row.models, []),
    enabled: !!row.enabled,
    createdAt: row.created_at,
    ...(meta?.builtinProviderId ? { builtinProviderId: meta.builtinProviderId } : {}),
    authType: meta?.authType ?? (hasApiKey ? 'api_key' : isLocalUrl(row.base_url) ? 'none' : 'ambient')
  }
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

function normalize(v: Float32Array): Float32Array {
  let sum = 0
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i]
  const n = Math.sqrt(sum) || 1
  for (let i = 0; i < v.length; i++) v[i] /= n
  return v
}

/** What a model costs per 1M tokens: the user's price (cache prices from the list when they didn't give them), else what
 *  the provider lists for it, else the catalogue. Servers on this PC cost nothing. */
export function modelCost(provider: { kind: ProviderKind; baseUrl: string; builtinProviderId?: string }, info: Pick<ModelInfo, 'pricing' | 'listPrice'> | undefined, id: string): Cost {
  // A gateway on this PC (LiteLLM) still bills for the hosted models behind it, and lists what they cost.
  if (isLocalUrl(provider.baseUrl) && !info?.listPrice && !(info?.pricing && (info.pricing.input > 0 || info.pricing.output > 0))) return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const listed: Cost = info?.listPrice ? { ...info.listPrice } : catalogCost(provider, id)
  const own = info?.pricing
  if (!own || !(own.input > 0 || own.output > 0)) return listed
  return { input: own.input, output: own.output, cacheRead: own.cacheRead ?? listed.cacheRead, cacheWrite: own.cacheWrite ?? listed.cacheWrite }
}

/** A provider's per-token price strings (OpenRouter: prompt, completion, input_cache_read, input_cache_write) as USD per 1M tokens. */
export function serverPrice(p: Record<string, string | number | undefined> | undefined): Cost | null {
  if (!p) return null
  const per = (v: string | number | undefined) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? +(n * 1_000_000).toFixed(6) : 0
  }
  const c = { input: per(p.prompt), output: per(p.completion), cacheRead: per(p.input_cache_read), cacheWrite: per(p.input_cache_write) }
  return c.input > 0 || c.output > 0 ? c : null
}

function catalogLimits(provider: { kind: ProviderKind; baseUrl: string; builtinProviderId?: string }, id: string): Partial<ModelInfo> {
  const known = catalogModel(provider, id)
  return known ? { contextWindow: known.contextWindow, maxTokens: known.maxTokens, contextSource: 'catalog' } : {}
}

/** Image generation models by id (OpenAI, and common open models served behind OpenAI-style APIs). */
export function isImageModelId(id: string): boolean {
  return /(^|\/)(gpt-image|dall-e|chatgpt-image|imagen|flux|stable-diffusion|sdxl|sd3|sd-|seedream|recraft|grok-imagine|playground-v|kolors|hidream|qwen-image|mai-image|riverflow)|-image(-|$)|image-(gen|preview)/.test(id.toLowerCase())
}

export function guessModelInfo(provider: { kind: ProviderKind; baseUrl: string; builtinProviderId?: string }, id: string): ModelInfo {
  const kind = provider.kind
  const known = catalogModel(provider, id)
  if (known) {
    return {
      id,
      name: known.name,
      contextWindow: known.contextWindow,
      maxTokens: known.maxTokens,
      reasoning: known.reasoning,
      vision: known.input.includes('image'),
      embedding: false,
      contextSource: 'catalog'
    }
  }
  const lower = id.toLowerCase()
  if (isImageModelId(lower)) return { id, name: id, contextWindow: 4096, maxTokens: 0, reasoning: false, vision: false, embedding: false, image: true, contextSource: 'guess' }
  const embedding = /embed|bge|e5-|gte-|nomic|minilm/.test(lower)
  // For local URLs, still borrow reasoning/vision hints from the built-in catalog when the model id matches a known family,
  // while keeping contextSource as 'guess' so the server's loaded context length wins.
  const localCap = isLocalUrl(provider.baseUrl) ? catalogCapabilities(id) : null
  const reasoning = kind === 'anthropic' || !!localCap?.reasoning || isReasoningModelId(lower)
  return {
    id,
    name: id,
    contextWindow: kind === 'anthropic' ? 200_000 : kind === 'google' ? 1_048_576 : 32_768,
    maxTokens: kind === 'anthropic' ? 32_000 : 8_192,
    reasoning: !embedding && reasoning,
    vision: kind === 'anthropic' || kind === 'google' || !!localCap?.input.includes('image') || /vision|vl|gpt-4o|gpt-5|llava|gemma-3|gemma-4|qwen2\.5-vl|qwen3-vl/.test(lower),
    embedding,
    contextSource: 'guess'
  }
}

/** Limits from a fresh model listing that should replace stored ones (a guess never does). */
function freshLimits(m: ModelInfo): Partial<ModelInfo> {
  // The provider's listed price is as fresh as the listing.
  const price = m.listPrice ? { listPrice: m.listPrice } : {}
  // A LiteLLM proxy's output limit and reasoning levels are as fresh as its context size.
  const gateway = fromGateway.get(m) ?? {}
  if (m.contextSource === 'server') return { contextWindow: m.contextWindow, contextSource: 'server', ...gateway, ...price }
  if (m.contextSource === 'catalog') return { contextWindow: m.contextWindow, maxTokens: m.maxTokens, contextSource: 'catalog', ...gateway, ...price }
  return { ...gateway, ...price }
}

/** LM Studio exposes richer metadata (model type, context length) on /api/v0/models. */
async function enrichFromLmStudio(baseUrl: string, models: ModelInfo[]): Promise<void> {
  try {
    const origin = new URL(baseUrl).origin
    const res = await fetch(`${origin}/api/v0/models`, { signal: AbortSignal.timeout(3000) })
    if (!res.ok) return
    const body = (await res.json()) as { data: { id: string; type: string; arch?: string; max_context_length?: number; loaded_context_length?: number; capabilities?: string[] }[] }
    const byId = new Map(body.data.map((m) => [m.id, m]))
    for (const m of models) {
      const meta = byId.get(m.id)
      if (!meta) continue
      m.embedding = meta.type === 'embeddings'
      if (meta.type === 'vlm') m.vision = true
      if (meta.arch && isReasoningModelId(meta.arch)) m.reasoning = true
      // A loaded model's real limit is the context it was loaded with, often far below its maximum.
      const ctx = meta.loaded_context_length || meta.max_context_length
      if (ctx) {
        m.contextWindow = ctx
        m.contextSource = 'server'
      }
      if (meta.capabilities?.includes('tool_use') === false) m.name = `${m.id} (no tools)`
    }
  } catch {
    // Not LM Studio — ignore.
  }
}

/** Ollama exposes exact context_length and capabilities (vision, thinking, tools, embedding) via /api/show. */
export async function enrichFromOllama(baseUrl: string, models: ModelInfo[]): Promise<void> {
  if (!isLocalUrl(baseUrl) || !models.length) return
  try {
    const origin = new URL(baseUrl).origin
    const tagsRes = await fetch(`${origin}/api/tags`, { signal: AbortSignal.timeout(2000) })
    if (!tagsRes.ok) return
    const tags = (await tagsRes.json()) as { models?: { name: string; model?: string }[] }
    if (!Array.isArray(tags.models)) return
    const knownNames = new Set(tags.models.flatMap((t) => [t.name, t.model].filter(Boolean) as string[]))
    const matching = models.filter((m) => knownNames.has(m.id)).slice(0, 20)
    await Promise.all(
      matching.map(async (m) => {
        try {
          const res = await fetch(`${origin}/api/show`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: m.id }),
            signal: AbortSignal.timeout(2500)
          })
          if (!res.ok) return
          const info = (await res.json()) as {
            capabilities?: string[]
            model_info?: Record<string, unknown>
          }
          if (Array.isArray(info.capabilities)) {
            if (info.capabilities.includes('vision')) m.vision = true
            if (info.capabilities.includes('thinking')) m.reasoning = true
            if (info.capabilities.includes('embedding') && !info.capabilities.includes('completion')) m.embedding = true
          }
          if (info.model_info && typeof info.model_info === 'object') {
            for (const [k, v] of Object.entries(info.model_info)) {
              if (k.endsWith('.context_length') && typeof v === 'number' && v > 0) {
                m.contextWindow = Math.floor(v)
                m.contextSource = 'server'
                break
              }
            }
          }
        } catch {
          /* skip individual model show failure */
        }
      })
    )
  } catch {
    // Not Ollama — ignore.
  }
}

/** llama-server exposes live n_ctx and vision modality on GET /props. */
export async function enrichFromLlamaServer(baseUrl: string, models: ModelInfo[]): Promise<void> {
  if (!isLocalUrl(baseUrl) || !models.length) return
  try {
    const origin = new URL(baseUrl).origin
    const res = await fetch(`${origin}/props`, { signal: AbortSignal.timeout(2000) })
    if (!res.ok) return
    const props = (await res.json()) as {
      default_generation_settings?: { n_ctx?: number }
      modalities?: { vision?: boolean }
    }
    const nCtx = props.default_generation_settings?.n_ctx
    const hasVision = props.modalities?.vision === true
    if (!nCtx && !hasVision) return
    for (const m of models) {
      if (nCtx && nCtx > 0 && m.contextSource !== 'server') {
        m.contextWindow = Math.floor(nCtx)
        m.contextSource = 'server'
      }
      if (hasVision) m.vision = true
    }
  } catch {
    // Not llama-server — ignore.
  }
}

/** What a LiteLLM proxy reported for a model in this listing: a refresh takes these over saved values. */
const fromGateway = new WeakMap<ModelInfo, Partial<ModelInfo>>()

/** One entry of a LiteLLM proxy's GET /model_group/info (litellm/types/router.py ModelGroupInfo). */
export interface LiteLlmGroup {
  model_group: string
  mode?: string | null
  max_input_tokens?: number | null
  max_output_tokens?: number | null
  input_cost_per_token?: number | null
  output_cost_per_token?: number | null
  supports_vision?: boolean
  supports_reasoning?: boolean
  supported_reasoning_efforts?: string[] | null
  deployment_pricing?: { provider: string; costs: Record<string, number> }[]
}

/** LiteLLM modes a chat can't use (speech, transcription, rerank, moderation, …). Chat, completion, responses,
 *  embedding and image generation stay. */
const LITELLM_SKIP = /^(audio_|rerank|moderation|ocr|realtime|search|decisions|evaluation|extraction|video)/

/**
 * A LiteLLM proxy describes each model group it serves (the ids /v1/models lists) on GET /model_group/info, for any
 * valid key: input and output limits, price per token, vision, reasoning and the reasoning efforts it takes. Other
 * servers answer 404 and are left alone.
 */
export async function enrichFromLiteLlm(provider: { baseUrl: string; headers: Record<string, string> }, key: string, models: ModelInfo[]): Promise<ModelInfo[]> {
  let groups: LiteLlmGroup[]
  try {
    // The proxy serves its API both at the root and under /v1, but /model_group/info only at the root.
    const root = provider.baseUrl.replace(/\/v1\/?$/, '')
    const res = await fetch(`${root}/model_group/info`, {
      signal: AbortSignal.timeout(4000),
      headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...provider.headers }
    })
    if (!res.ok) return models
    const body = (await res.json()) as { data?: unknown }
    if (!Array.isArray(body.data)) return models
    groups = (body.data as LiteLlmGroup[]).filter((g) => g && typeof g.model_group === 'string')
  } catch {
    return models // not LiteLLM, or unreachable
  }
  const byId = new Map(groups.map((g) => [g.model_group, g]))
  for (let i = models.length - 1; i >= 0; i--) {
    const g = byId.get(models[i].id)
    if (!g) continue
    if (g.mode && LITELLM_SKIP.test(g.mode)) models.splice(i, 1)
    else applyLiteLlmGroup(models[i], g)
  }
  return models
}

/** USD per token as USD per 1M tokens. */
const perMillion = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? +(v * 1_000_000).toFixed(6) : undefined)

/** What one LiteLLM model group says about a model, written onto it. */
export function applyLiteLlmGroup(m: ModelInfo, g: LiteLlmGroup): void {
  m.embedding = g.mode === 'embedding'
  if (g.mode === 'image_generation') m.image = true
  if (g.max_input_tokens && g.max_input_tokens > 0) {
    m.contextWindow = Math.floor(g.max_input_tokens)
    m.contextSource = 'server'
  }
  const fresh: Partial<ModelInfo> = {}
  if (g.max_output_tokens && g.max_output_tokens > 0) m.maxTokens = fresh.maxTokens = Math.floor(g.max_output_tokens)
  if (g.supports_vision) m.vision = true
  // supported_reasoning_efforts names every level the group takes, 'none' included when thinking can be switched off.
  const efforts = (g.supported_reasoning_efforts ?? []).map((e) => e.toLowerCase())
  const levels = EFFORT_ORDER.filter((e) => efforts.includes(e))
  if (!m.embedding && (g.supports_reasoning || levels.length)) {
    m.reasoning = true
    m.efforts = levels.length && levels.length < EFFORT_ORDER.length ? [...levels] : undefined
    m.offEffort = efforts.includes('none') ? 'none' : null
    Object.assign(fresh, { efforts: m.efforts, offEffort: m.offEffort })
  } else if (g.supports_reasoning === false && !isReasoningModelId(m.id)) {
    m.reasoning = false
  }
  // Prices: the group's own price per token, with cache prices from its first deployment's cost map entry.
  const input = perMillion(g.input_cost_per_token)
  const output = perMillion(g.output_cost_per_token)
  if (input !== undefined || output !== undefined) {
    const costs = g.deployment_pricing?.[0]?.costs ?? {}
    m.listPrice = { input: input ?? 0, output: output ?? 0, cacheRead: perMillion(costs.cache_read_input_token_cost) ?? 0, cacheWrite: perMillion(costs.cache_creation_input_token_cost) ?? 0 }
  }
  fromGateway.set(m, fresh)
}

/** Model families that reason (think) by default. Matches ids and LM Studio `arch` values. */
export function isReasoningModelId(id: string): boolean {
  return /(^o\d|gpt-5|reason|think|deepseek-r1|r1-distill|qwq|qwen-?3|qwen35|qwen-?4|gpt-oss|magistral|nemotron|phi-4-(mini-)?reasoning|glm-4\.[5-9]|glm-5|glm-z1|kimi-k2|smollm3|exaone-deep|seed-oss)/.test(id.toLowerCase())
}

/** Provider errors that mean "this model does not accept a custom temperature". */
export function rejectsTemperature(error: string | undefined): boolean {
  if (!error || !/temperature/i.test(error)) return false
  return /unsupported|not supported|does not support|only the default|not allowed|invalid/i.test(error)
}

function textOf(message: AssistantMessage): string {
  return message.content
    .filter((b) => b.type === 'text')
    .map((b) => (b as { text: string }).text)
    .join('')
}

function hasThinking(message: AssistantMessage): boolean {
  return message.content.some((b) => b.type === 'thinking' && b.thinking.trim()) || /<think>/.test(textOf(message))
}

/** Some servers leave the reasoning inline as <think>…</think> in the content. */
export function stripThinkTags(text: string): string {
  return text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim()
}

/**
 * A connection refused because the network re-signed the site's certificate (a company proxy, some antivirus) says so,
 * and where to fix it, instead of "fetch failed". Other errors pass through unchanged.
 */
export function certificateHint(err: unknown, url: string): unknown {
  if (!isCertificateError(err)) return err
  let host = url
  try {
    host = new URL(url).host
  } catch {
    /* keep the address as given */
  }
  return new Error(`Couldn't connect to ${host}: its certificate isn't trusted. Your network may inspect HTTPS (a company proxy or antivirus). Add its certificate in Settings → Network.`, { cause: err })
}
