import { errorMessage } from '@shared/failures'
import { keyRefused, providerChoices, testProblem, type ProviderChoice } from '@shared/provider-choices'
import { plural } from '@shared/text'
import type { DetectedProvider, Provider, ProviderEvent, ProviderInput, ProviderPreset, ProviderTestResult, Settings } from '@shared/types'

export interface PickItem<T> {
  label: string
  description?: string
  value: T
}

export interface InputOptions {
  title: string
  prompt?: string
  value?: string
  placeholder?: string
  secret?: boolean
  signal?: AbortSignal
}

export interface Prompts {
  pick<T>(title: string, items: PickItem<T>[]): Promise<T | undefined>
  input(options: InputOptions): Promise<string | undefined>
  choose(message: string, detail: string, actions: string[]): Promise<string | undefined>
  done(message: string): void
  warn(message: string): void
  busy<T>(title: string, run: (say: (message: string) => void) => Promise<T>, onCancel?: () => void): Promise<T>
  openUrl(url: string): Promise<void>
  copy(text: string): Promise<void>
}

export interface ModelsLink {
  readonly link: { state: string; own: boolean }
  call(path: string, args: unknown[]): Promise<unknown>
  onEvent(listen: (e: { channel: string; payload: unknown }) => void): { dispose(): void }
}

type OAuthEvent = Extract<ProviderEvent, { type: 'oauth' }>

const OWN_ADDRESS = new Set(['azure', 'amazon-bedrock', 'google-vertex', 'custom'])
const SIGN_IN = 'Sign in'
const USE_KEY = 'Use an API key'
const NEW_KEY = 'Enter another key'
const NEW_ADDRESS = 'Change the address'
const AGAIN = 'Try again'
const ANYWAY = 'Add anyway'
const COPY_AND_OPEN = 'Copy the code and open the page'

const chatModels = (p: Provider) => (p.enabled ? p.models.filter((m) => !m.embedding && !m.image) : [])

export class Models {
  constructor(
    private link: ModelsLink,
    private ask: Prompts
  ) {}

  async add(): Promise<void> {
    const [presets, detected] = await this.ask.busy('Looking for models on this computer', () => Promise.all([this.call<ProviderPreset[]>('providers.presets'), this.call<DetectedProvider[]>('providers.detect')]))
    const choices = providerChoices(presets, detected)
    const running = new Set(detected.filter((d) => d.source === 'local-server').map((d) => d.id))
    const how = (c: ProviderChoice) => (!c.found ? 0 : running.has(c.id) ? 2 : 1)
    const items = choices.toSorted((a, b) => how(b) - how(a))
    const choice = await this.ask.pick('Where are your models?', items.map((c) => ({ label: c.label, description: [undefined, 'Set up on this computer', 'Running on this computer'][how(c)], value: c })))
    const added = choice && (await this.connect(choice))
    if (added) await this.finish(added)
  }

  async signInAgain(id: string): Promise<void> {
    const provider = await this.provider(id)
    if (!provider.builtinProviderId) throw new Error(`${provider.name} has no account to sign in to`)
    const added = await this.signIn(provider.builtinProviderId, provider.name)
    if (added) await this.finish(added)
  }

  private async finish(added: Provider): Promise<void> {
    const { defaultModel } = await this.call<Settings>('settings.get')
    if (!defaultModel) await this.pickDefault(added.id)
    this.ask.done(`${added.name} is added, with ${plural(added.models.length, 'model')}.`)
  }

  async pickDefault(providerId?: string): Promise<void> {
    const providers = await this.call<Provider[]>('providers.list')
    const items = providers.filter((p) => !providerId || p.id === providerId).flatMap((p) => chatModels(p).map((m) => ({ label: m.name || m.id, description: p.name, value: { providerId: p.id, modelId: m.id } })))
    const model = items.length > 1 ? await this.ask.pick('Which model should new chats use?', items) : items[0]?.value
    if (model) await this.call('settings.update', { defaultModel: model })
  }

  async check(id: string): Promise<{ ok: boolean; message: string }> {
    try {
      const { models } = await this.call<Provider>('providers.refreshModels', id)
      return { ok: true, message: `Works, with ${plural(models.length, 'model')}.` }
    } catch (err) {
      return { ok: false, message: testProblem(errorMessage(err)) }
    }
  }

  async changeKey(id: string): Promise<void> {
    const provider = await this.provider(id)
    const key = await this.ask.input({ title: `${provider.name}: new API key`, placeholder: 'Paste your key', secret: true })
    if (!key) return
    const result = await this.test({ ...provider, id, apiKey: key })
    if (!result.ok && (await this.ask.choose(testProblem(result.message), 'The key you use now is still saved.', ['Save the new key anyway'])) === undefined) return
    await this.call('providers.update', id, { apiKey: key })
    if (result.ok) await this.call('providers.refreshModels', id)
    this.ask.done(`The key for ${provider.name} is saved.`)
  }

  async remove(id: string): Promise<void> {
    const provider = await this.provider(id)
    const detail = provider.authType === 'oauth' ? 'VS Code signs out, and chats can’t use its models any more.' : 'Its key is deleted, and chats can’t use its models any more.'
    if (!(await this.ask.choose(`Remove ${provider.name}?`, detail, ['Remove']))) return
    if (provider.authType === 'oauth' && provider.builtinProviderId) await this.call('providers.logoutOAuth', provider.builtinProviderId)
    await this.call('providers.remove', id)
    const { defaultModel } = await this.call<Settings>('settings.get')
    if (defaultModel?.providerId === id) await this.call('settings.update', { defaultModel: null })
  }

  private call<T = unknown>(path: string, ...args: unknown[]): Promise<T> {
    if (this.link.link.state === 'online' && !this.link.link.own) return Promise.reject(new Error('VS Code uses the models of the Cloth app. Change them there, on the Models page.'))
    return this.link.call(path, args) as Promise<T>
  }

  private async provider(id: string): Promise<Provider> {
    const found = (await this.call<Provider[]>('providers.list')).find((p) => p.id === id)
    if (!found) throw new Error('This provider was removed')
    return found
  }

  private test(input: ProviderInput & { id?: string }): Promise<ProviderTestResult> {
    const { id, name, kind, baseUrl, apiKey } = input
    return this.ask.busy(`Checking ${name}`, () => this.call('providers.check', { id, name, kind, baseUrl, apiKey }))
  }

  private async connect(choice: ProviderChoice): Promise<Provider | undefined> {
    if (choice.signIn && !choice.found) {
      const way = choice.signInOnly ? SIGN_IN : await this.ask.pick(`How do you use ${choice.label}?`, [{ label: SIGN_IN, description: 'with your account', value: SIGN_IN }, { label: USE_KEY, value: USE_KEY }])
      if (!way) return
      if (way === SIGN_IN) return this.signIn(choice.signIn, choice.label)
    }
    return this.withKey(choice)
  }

  private async withKey(choice: ProviderChoice): Promise<Provider | undefined> {
    const input: ProviderInput = { name: choice.label, kind: choice.kind, baseUrl: choice.baseUrl }
    const askName = async () => {
      const name = await this.ask.input({ title: 'Name of your server', value: 'My server' })
      if (name) input.name = name
      return !!name
    }
    const askAddress = async () => {
      const url = await this.ask.input({ title: `${input.name}: address`, value: input.baseUrl })
      if (url) input.baseUrl = url
      return !!url
    }
    const askKey = async (prompt?: string) => {
      const key = await this.ask.input({ title: `${input.name}: API key`, prompt, placeholder: 'Paste your key', secret: true })
      if (key) input.apiKey = key
      return !!key
    }
    if (choice.id === 'custom' && !(await askName())) return
    if (!choice.found && OWN_ADDRESS.has(choice.id) && !(await askAddress())) return
    if (!choice.found && choice.needsKey && !(await askKey())) return
    for (;;) {
      const { ok, message } = await this.test(input)
      if (ok) break
      if (keyRefused(message) && !input.apiKey) {
        if (await askKey('This server asks for a key.')) continue
        return
      }
      const next = await this.ask.choose(testProblem(message), input.baseUrl, keyRefused(message) ? [NEW_KEY, ANYWAY] : [AGAIN, NEW_ADDRESS, ANYWAY])
      if (!next) return
      if (next === ANYWAY) break
      if (next === NEW_KEY && !(await askKey())) return
      if (next === NEW_ADDRESS && !(await askAddress())) return
    }
    const made = await this.call<Provider>('providers.create', input)
    return this.call<Provider>('providers.refreshModels', made.id).catch((err: unknown) => {
      this.ask.warn(`${made.name} is added, but its models could not be listed: ${testProblem(errorMessage(err))}`)
      return undefined
    })
  }

  private async signIn(id: string, label: string): Promise<Provider | undefined> {
    const over = new AbortController()
    let cancelled = false
    let opened = false
    const cancel = () => {
      cancelled = true
      void this.call('providers.cancelOAuth', id).catch((err: unknown) => this.ask.warn(errorMessage(err)))
    }
    const open = (url: string) => {
      opened = true
      return this.ask.openUrl(url)
    }
    const answer = async (e: OAuthEvent) => {
      const browser = e.options?.find((o) => o.id === 'browser')
      const value = browser
        ? browser.id
        : e.options?.length
          ? await this.ask.pick(e.message ?? label, e.options.map((o) => ({ label: o.label, value: o.id })))
          : await this.ask.input({ title: `Sign in to ${label}`, prompt: e.message?.replace(/:\s*$/, ''), placeholder: e.placeholder, secret: e.secret, signal: over.signal })
      if (over.signal.aborted) return
      if (value !== undefined) await this.call('providers.submitOAuthInput', e.promptId, value)
      else if (!opened) cancel()
    }
    const enterCode = async (code: string, url: string) => {
      if ((await this.ask.choose(`Your code is ${code}`, `Enter it on the page that opens to sign in to ${label}.`, [COPY_AND_OPEN])) === undefined) return cancel()
      await this.ask.copy(code)
      await open(url)
    }
    const run = (say: (message: string) => void) => {
      const heard = async (e: OAuthEvent) => {
        if (e.status === 'auth_url' && e.url) {
          say('Finish signing in in your browser')
          await open(e.url)
        } else if (e.status === 'device_code' && e.userCode && e.verificationUri) {
          say(`Enter the code ${e.userCode} in your browser`)
          await enterCode(e.userCode, e.verificationUri)
        } else if (e.status === 'prompt' && e.promptId) await answer(e)
      }
      const listening = this.link.onEvent(({ channel, payload }) => {
        const e = payload as ProviderEvent
        if (channel !== 'providers' || e.type !== 'oauth' || e.providerId !== id) return
        void heard(e).catch((err: unknown) => this.ask.warn(errorMessage(err)))
      })
      return this.call<Provider>('providers.loginOAuth', id).finally(() => {
        over.abort()
        listening.dispose()
      })
    }
    try {
      return await this.ask.busy(`Signing in to ${label}`, run, cancel)
    } catch (err) {
      if (cancelled) return undefined
      throw err
    }
  }
}
