import {
  createProvider,
  lazyStream,
  normalizeContext,
  type AnyModel,
  type Api,
  type AssistantImages,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type AuthCheck,
  type AuthInteraction,
  type AuthOperationOptions,
  type AuthPrompt,
  type ClientIdentity,
  type Context,
  type Credential,
  type CredentialInfo,
  type CredentialStore,
  type ImageApi,
  type ImageModel,
  type ImagesContext,
  type Model,
  type ModelsSimpleStreamOptions,
  type ModelsStore,
  type ModelsStoreEntry,
  type Provider as PiProvider,
  type ProviderStreams
} from '@earendil-works/pi-ai'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { azureOpenAIResponsesApi } from '@earendil-works/pi-ai/api/azure-openai-responses.lazy'
import { bedrockConverseStreamApi } from '@earendil-works/pi-ai/api/bedrock-converse-stream.lazy'
import { googleGenerativeAIApi } from '@earendil-works/pi-ai/api/google-generative-ai.lazy'
import { googleVertexApi } from '@earendil-works/pi-ai/api/google-vertex.lazy'
import { mistralConversationsApi } from '@earendil-works/pi-ai/api/mistral-conversations.lazy'
import { openAICodexResponsesApi } from '@earendil-works/pi-ai/api/openai-codex-responses.lazy'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy'
import { openrouterImagesApi } from '@earendil-works/pi-ai/api/openrouter-images.lazy'
import { piMessagesApi } from '@earendil-works/pi-ai/api/pi-messages.lazy'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import type { OAuthProviderInfo, Provider, ProviderEvent } from '@shared/types'
import { errorMessage, newId, type Ctx } from '../core/context'
import { json } from '../core/db'

/** Default client identity sent on provider requests (replaces pi-agent's default attribution). */
export const CLOTH_IDENTITY: ClientIdentity = {
  userAgent: { custom: 'Cloth/1.7.0' },
  attribution: null
}

/** Resolve a native pi-ai lazy API stream implementation by API identifier. */
export function nativeApiStreams(api: Api): ProviderStreams {
  switch (api) {
    case 'anthropic-messages':
      return anthropicMessagesApi()
    case 'openai-responses':
      return openAIResponsesApi()
    case 'azure-openai-responses':
      return azureOpenAIResponsesApi()
    case 'openai-codex-responses':
      return openAICodexResponsesApi()
    case 'google-generative-ai':
      return googleGenerativeAIApi()
    case 'google-vertex':
      return googleVertexApi()
    case 'bedrock-converse-stream':
      return bedrockConverseStreamApi()
    case 'mistral-conversations':
      return mistralConversationsApi()
    case 'pi-messages':
      return piMessagesApi()
    case 'openai-completions':
    default:
      return openAICompletionsApi()
  }
}

/**
 * In Vitest / smoke runs only, existing tests inject mock replies via `@earendil-works/pi-ai/compat`'s
 * `registerFauxProvider()`. Production builds never import `/compat`.
 */
async function maybeTestCompatStream(api: Api): Promise<ProviderStreams | null> {
  if (!process.env.VITEST && !process.env.CLOTH_SMOKE) return null
  try {
    const compat = await import('@earendil-works/pi-ai/compat')
    const p = compat.getApiProvider(api)
    return p ? { stream: p.stream, streamSimple: p.streamSimple } : null
  } catch {
    return null
  }
}

function wrapApiForTestMode(api: Api): ProviderStreams {
  const native = nativeApiStreams(api)
  if (!process.env.VITEST && !process.env.CLOTH_SMOKE) return native
  return {
    stream(model, context, options) {
      // Synchronous check if compat was already loaded; otherwise native stream.
      // Note: tests that use registerFauxProvider always import compat before streaming.
      return native.stream(model, context, options)
    },
    streamSimple(model, context, options) {
      return native.streamSimple(model, context, options)
    }
  }
}

/**
 * Encrypted SQLite-backed CredentialStore for `ModelRuntime`.
 * Serializes per-provider read-modify-write operations so concurrent OAuth refreshes never collide.
 */
export class ClothCredentialStore implements CredentialStore {
  private locks = new Map<string, Promise<unknown>>()

  constructor(private ctx: Ctx) {}

  private serialize<T>(providerId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(providerId) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(fn)
    this.locks.set(providerId, next)
    void next.finally(() => {
      if (this.locks.get(providerId) === next) this.locks.delete(providerId)
    })
    return next
  }

  async read(providerId: string): Promise<Credential | undefined> {
    const row = this.ctx.db.prepare('SELECT credential FROM provider_credentials WHERE provider_id = ?').get(providerId) as { credential: Uint8Array } | undefined
    if (!row) return undefined
    try {
      return JSON.parse(this.ctx.secrets.decrypt(row.credential)) as Credential
    } catch {
      return undefined
    }
  }

  async list(): Promise<readonly CredentialInfo[]> {
    const rows = this.ctx.db.prepare('SELECT provider_id, credential FROM provider_credentials').all() as unknown as { provider_id: string; credential: Uint8Array }[]
    const out: CredentialInfo[] = []
    for (const row of rows) {
      try {
        const parsed = JSON.parse(this.ctx.secrets.decrypt(row.credential)) as Credential
        if (parsed?.type === 'api_key' || parsed?.type === 'oauth') {
          out.push({ providerId: row.provider_id, type: parsed.type })
        }
      } catch {
        /* unreadable entry */
      }
    }
    return out
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions
  ): Promise<Credential | undefined> {
    return this.serialize(providerId, async () => {
      options?.signal?.throwIfAborted()
      const current = await this.read(providerId)
      const next = await fn(current)
      if (next !== undefined) {
        const sealed = this.ctx.secrets.encrypt(JSON.stringify(next))
        this.ctx.db
          .prepare('INSERT INTO provider_credentials (provider_id, credential, updated_at) VALUES (?, ?, ?) ON CONFLICT(provider_id) DO UPDATE SET credential = excluded.credential, updated_at = excluded.updated_at')
          .run(providerId, sealed, Date.now())
      }
      return next ?? current
    })
  }

  async delete(providerId: string): Promise<void> {
    await this.serialize(providerId, async () => {
      this.ctx.db.prepare('DELETE FROM provider_credentials WHERE provider_id = ?').run(providerId)
    })
  }
}

/** SQLite-backed ModelsStore for dynamic catalog persistence in `ModelRuntime`. */
export class ClothModelsStore implements ModelsStore {
  constructor(private ctx: Ctx) {}

  async read(providerId: string): Promise<ModelsStoreEntry | undefined> {
    const row = this.ctx.db.prepare('SELECT entry FROM provider_models_store WHERE provider_id = ?').get(providerId) as { entry: string } | undefined
    return row ? json<ModelsStoreEntry | undefined>(row.entry, undefined) : undefined
  }

  async write(providerId: string, entry: ModelsStoreEntry): Promise<void> {
    this.ctx.db
      .prepare('INSERT INTO provider_models_store (provider_id, entry, updated_at) VALUES (?, ?, ?) ON CONFLICT(provider_id) DO UPDATE SET entry = excluded.entry, updated_at = excluded.updated_at')
      .run(providerId, JSON.stringify(entry), Date.now())
  }

  async delete(providerId: string): Promise<void> {
    this.ctx.db.prepare('DELETE FROM provider_models_store WHERE provider_id = ?').run(providerId)
  }
}

interface PendingOAuthPrompt {
  resolve: (value: string) => void
  reject: (err: Error) => void
}

/**
 * Direct wrapper over `@earendil-works/pi-coding-agent`'s `ModelRuntime`.
 * Manages built-in pi-ai providers (all 43 + OAuth + ambient env detection) alongside
 * Cloth's SQLite-configured & local transient providers.
 */
export class ClothModelRuntime {
  readonly credentials: ClothCredentialStore
  readonly modelsStore: ClothModelsStore
  private runtimePromise: Promise<ModelRuntime> | null = null
  private runtimeInstance: ModelRuntime | null = null
  private pendingPrompts = new Map<string, PendingOAuthPrompt>()
  private activeLogins = new Map<string, AbortController>()
  openUrl?: (url: string) => void

  constructor(private ctx: Ctx) {
    this.credentials = new ClothCredentialStore(ctx)
    this.modelsStore = new ClothModelsStore(ctx)
  }

  /** Eagerly or lazily construct the canonical `ModelRuntime`. */
  async ensure(): Promise<ModelRuntime> {
    if (this.runtimeInstance) return this.runtimeInstance
    if (!this.runtimePromise) {
      this.runtimePromise = ModelRuntime.create({
        credentials: this.credentials,
        modelsStore: this.modelsStore,
        modelsPath: null,
        refreshOnCreate: false
      }).then((rt) => {
        this.runtimeInstance = rt
        return rt
      })
    }
    return this.runtimePromise
  }

  /** Synchronous accessor once initialized (null before `ensure()` resolves). */
  current(): ModelRuntime | null {
    return this.runtimeInstance
  }

  /** Register or update a Cloth provider (SQLite or local runner) inside `ModelRuntime`. */
  syncClothProvider(rt: ModelRuntime, provider: Provider, apiKey: string, api: Api, models: Model<Api>[]): void {
    // If this Cloth provider directly maps to a built-in OAuth provider with a stored OAuth credential,
    // leave the built-in provider intact under its native id so OAuth token refresh & headers work natively.
    const isNativeBuiltin = provider.builtinProviderId && provider.id === provider.builtinProviderId && provider.authType === 'oauth'
    if (isNativeBuiltin) return

    const imageModels: ImageModel<ImageApi>[] = /openrouter\.ai/i.test(provider.baseUrl)
      ? provider.models
          .filter((m) => m.image)
          .map((m) => ({
            type: 'image' as const,
            id: m.id,
            name: m.name,
            api: 'openrouter-images' as const,
            provider: provider.id,
            baseUrl: provider.baseUrl,
            input: ['text'],
            output: ['image'],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            headers: Object.keys(provider.headers).length ? provider.headers : undefined
          }))
      : []

    const allModels: AnyModel[] = [...models, ...imageModels]
    const streams = wrapApiForTestMode(api)
    const piProvider: PiProvider = createProvider({
      id: provider.id,
      name: provider.name,
      baseUrl: provider.baseUrl,
      headers: Object.keys(provider.headers).length ? provider.headers : undefined,
      auth: {
        apiKey: {
          name: `${provider.name} API key`,
          resolve: async () => ({
            auth: {
              apiKey: apiKey || 'cloth-local',
              headers: Object.keys(provider.headers).length ? provider.headers : undefined,
              baseUrl: provider.baseUrl
            },
            source: apiKey ? 'Cloth keychain' : 'Local'
          })
        }
      },
      models: allModels as Model<Api>[],
      api: { [api]: streams },
      ...(imageModels.length || /openrouter\.ai/i.test(provider.baseUrl) ? { images: { 'openrouter-images': openrouterImagesApi() } } : {})
    })
    rt.registerNativeProvider(piProvider)
  }

  unregisterClothProvider(providerId: string): void {
    this.runtimeInstance?.unregisterProvider(providerId)
  }

  /** Stream a chat response directly through `ModelRuntime` (with test faux hook in Vitest/smoke). */
  streamSimple(
    model: Model<Api>,
    context: Context,
    options: ModelsSimpleStreamOptions & { sync?: (rt: ModelRuntime) => void } = {}
  ): AssistantMessageEventStream {
    const { sync, ...streamOpts } = options
    const effectiveOpts: ModelsSimpleStreamOptions = {
      ...streamOpts,
      identity: streamOpts.identity ?? CLOTH_IDENTITY
    }

    // In Vitest / smoke mode, honor registerFauxProvider() if a test registered one for this API.
    if (process.env.VITEST || process.env.CLOTH_SMOKE) {
      // Lazy wrapper that checks compat faux first, then falls back to ModelRuntime.
      return this.streamWithTestHook(model, context, effectiveOpts, sync)
    }

    if (this.runtimeInstance) {
      sync?.(this.runtimeInstance)
      return this.runtimeInstance.streamSimple(model, context, effectiveOpts)
    }

    // Lazily await ModelRuntime creation while returning an AssistantMessageEventStream synchronously.
    return this.streamAfterEnsure(model, context, effectiveOpts, sync)
  }

  private streamAfterEnsure(
    model: Model<Api>,
    context: Context,
    options: ModelsSimpleStreamOptions,
    sync?: (rt: ModelRuntime) => void
  ): AssistantMessageEventStream {
    return lazyStream(
      model,
      async () => {
        const rt = await this.ensure()
        sync?.(rt)
        return rt.streamSimple(model, context, options)
      },
      undefined,
      options.signal
    )
  }

  private streamWithTestHook(
    model: Model<Api>,
    context: Context,
    options: ModelsSimpleStreamOptions,
    sync?: (rt: ModelRuntime) => void
  ): AssistantMessageEventStream {
    return lazyStream(
      model,
      async () => {
        const testApi = await maybeTestCompatStream(model.api)
        if (testApi) {
          return testApi.streamSimple(model, normalizeContext(context), options)
        }
        const rt = await this.ensure()
        sync?.(rt)
        return rt.streamSimple(model, context, options)
      },
      undefined,
      options.signal
    )
  }

  async completeSimple(
    model: Model<Api>,
    context: Context,
    options: ModelsSimpleStreamOptions & { sync?: (rt: ModelRuntime) => void } = {}
  ): Promise<AssistantMessage> {
    const s = this.streamSimple(model, context, options)
    return s.result()
  }

  async generateImages(
    model: ImageModel<ImageApi>,
    context: ImagesContext,
    options: { apiKey?: string; signal?: AbortSignal; sync?: (rt: ModelRuntime) => void } = {}
  ): Promise<AssistantImages> {
    const rt = await this.ensure()
    options.sync?.(rt)
    return rt.generateImages(model, context, {
      apiKey: options.apiKey,
      signal: options.signal,
      identity: CLOTH_IDENTITY
    })
  }

  /** Check ambient / stored auth across all 43 built-in pi-ai providers. */
  async checkBuiltinAuth(): Promise<Map<string, AuthCheck>> {
    const rt = await this.ensure()
    const out = new Map<string, AuthCheck>()
    await Promise.all(
      rt.getProviders().map(async (p) => {
        try {
          const check = await rt.checkAuth(p.id)
          if (check) out.set(p.id, check)
        } catch {
          /* ignore */
        }
      })
    )
    return out
  }

  /** List all built-in providers that support OAuth login, along with their connection status. */
  async oauthProviders(): Promise<OAuthProviderInfo[]> {
    const rt = await this.ensure()
    const creds = await this.credentials.list()
    const connected = new Set(creds.filter((c) => c.type === 'oauth').map((c) => c.providerId))
    const out: OAuthProviderInfo[] = []
    for (const p of rt.getProviders()) {
      if (!p.auth.oauth) continue
      out.push({
        id: p.id,
        name: p.auth.oauth.name || p.name,
        loginLabel: p.auth.oauth.loginLabel,
        isSubscription: p.auth.oauth.isSubscription,
        connected: connected.has(p.id)
      })
    }
    return out
  }

  /** Start an interactive OAuth login flow for a built-in provider (emits `providers` events to the UI). */
  async loginOAuth(providerId: string): Promise<Credential> {
    const rt = await this.ensure()
    const existing = this.activeLogins.get(providerId)
    if (existing) existing.abort()
    const ac = new AbortController()
    this.activeLogins.set(providerId, ac)

    const emit = (ev: Omit<Extract<ProviderEvent, { type: 'oauth' }>, 'type' | 'providerId'>) =>
      this.ctx.emit('providers', { type: 'oauth', providerId, ...ev } satisfies ProviderEvent)

    const interaction: AuthInteraction = {
      signal: ac.signal,
      notify: (event) => {
        if (event.type === 'auth_url') {
          emit({ status: 'auth_url', url: event.url, message: event.instructions })
          this.openUrl?.(event.url)
        } else if (event.type === 'device_code') {
          emit({
            status: 'device_code',
            userCode: event.userCode,
            verificationUri: event.verificationUri,
            message: `Enter code ${event.userCode} at ${event.verificationUri}`
          })
          if (event.openBrowserOnConfirm !== false) this.openUrl?.(event.verificationUri)
        } else if (event.type === 'progress') {
          emit({ status: 'progress', message: event.message })
        } else if (event.type === 'info') {
          emit({ status: 'info', message: event.message })
        }
      },
      prompt: (prompt: AuthPrompt) => {
        return new Promise<string>((resolve, reject) => {
          const promptId = newId('oauth_')
          const cleanup = () => {
            this.pendingPrompts.delete(promptId)
            ac.signal.removeEventListener('abort', onAbort)
            prompt.signal?.removeEventListener('abort', onAbort)
          }
          const onAbort = () => {
            cleanup()
            reject(new Error('Sign-in cancelled'))
          }
          if (ac.signal.aborted || prompt.signal?.aborted) return reject(new Error('Sign-in cancelled'))
          ac.signal.addEventListener('abort', onAbort, { once: true })
          prompt.signal?.addEventListener('abort', onAbort, { once: true })
          this.pendingPrompts.set(promptId, {
            resolve: (v) => {
              cleanup()
              resolve(v)
            },
            reject: (e) => {
              cleanup()
              reject(e)
            }
          })
          emit({
            status: 'prompt',
            promptId,
            message: prompt.message,
            placeholder: 'placeholder' in prompt ? prompt.placeholder : undefined,
            secret: prompt.type === 'secret'
          })
        })
      }
    }

    try {
      const cred = await rt.login(providerId, 'oauth', interaction, { agentName: 'Cloth' })
      emit({ status: 'done', message: `Signed in to ${providerId}` })
      return cred
    } catch (err) {
      emit({ status: 'error', message: errorMessage(err) })
      throw err
    } finally {
      if (this.activeLogins.get(providerId) === ac) this.activeLogins.delete(providerId)
    }
  }

  submitOAuthInput(promptId: string, value: string): void {
    const pending = this.pendingPrompts.get(promptId)
    if (!pending) throw new Error('That sign-in prompt is no longer active')
    pending.resolve(value)
  }

  cancelOAuth(providerId: string): void {
    const ac = this.activeLogins.get(providerId)
    if (ac) {
      ac.abort()
      this.activeLogins.delete(providerId)
    }
  }

  async logoutOAuth(providerId: string): Promise<void> {
    const rt = await this.ensure()
    await rt.logout(providerId)
  }

  async settle(): Promise<void> {
    for (const ac of this.activeLogins.values()) ac.abort()
    this.activeLogins.clear()
    await this.runtimeInstance?.settleCredentialWrites().catch(() => undefined)
  }
}
