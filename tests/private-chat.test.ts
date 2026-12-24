import { describe, expect, it } from 'vitest'
import { makeServices } from './helpers'

const setup = () => {
  const made = makeServices()
  const { services } = made
  const add = (name: string, baseUrl: string, id: string) => {
    const p = services.providers.create({ name, kind: 'openai-compatible', baseUrl })
    services.providers.setModels(p.id, [{ id, name: id, contextWindow: 32_000, maxTokens: 2048, reasoning: false, vision: false, embedding: false }])
    return { providerId: p.id, modelId: id }
  }
  return { ...made, local: add('here', 'http://127.0.0.1:1/v1', 'small'), hosted: add('there', 'https://api.example.com/v1', 'big'), relayed: add('relay', 'http://localhost:1/v1', 'big:cloud') }
}

const on = async (services: ReturnType<typeof setup>['services'], id: string) => (await services.chat.setup(id)).tools.filter((t) => t.on).map((t) => t.name)

describe('private chat', () => {
  it('turns web tools off for that chat only, and gives them back after', async () => {
    const { services, local } = setup()
    const chat = services.chat.create({ model: local, webEnabled: true })
    const other = services.chat.create({ model: local, webEnabled: true })
    expect(await on(services, chat.id)).toContain('web_fetch')
    services.chat.update(chat.id, { privateChat: true }, { share: true })
    expect(await on(services, chat.id)).not.toContain('web_fetch')
    expect(await on(services, other.id)).toContain('web_fetch')
    expect(services.chat.get(other.id).privateChat).toBeFalsy()
    expect(services.chat.create({ model: local }).privateChat).toBeFalsy()
    services.chat.update(chat.id, { privateChat: false })
    expect(await on(services, chat.id)).toContain('web_fetch')
  })

  it('refuses a model that is not local, for replies and for questions on the side', async () => {
    const { services, hosted, relayed } = setup()
    const chat = services.chat.create({ model: hosted, privateChat: true })
    await expect(services.chat.send(chat.id, 'hello')).rejects.toThrow(/private chat/)
    await expect(services.chat.sideAsk(chat.id, 'why?')).rejects.toThrow(/private chat/)
    services.chat.update(chat.id, { model: relayed })
    await expect(services.chat.send(chat.id, 'hello')).rejects.toThrow(/isn’t a local model/)
  })

  it('refuses a hosted model for a job started from a private chat', () => {
    const { services, hosted, local } = setup()
    const scope = { collectionIds: [], skillsEnabled: false, workspace: null, privateChat: true, depth: 1 }
    expect(() => services.runtime.createAgent({ model: hosted, scope, systemPrompt: '' })).toThrow(/private chat/)
    expect(() => services.runtime.createAgent({ model: local, scope, systemPrompt: '' })).not.toThrow()
  })

  it('stays private when the chat is forked', () => {
    const { services, local } = setup()
    const chat = services.chat.create({ model: local, privateChat: true })
    expect(services.chat.fork(chat.id).privateChat).toBe(true)
  })
})
