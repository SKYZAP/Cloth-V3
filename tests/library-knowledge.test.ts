import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentAbilities } from '@shared/abilities'
import type { RagHit } from '@shared/types'
import { answerSources } from '../src/renderer/src/pages/knowledge/sources'
import { meaningOffer } from '@shared/meaning-search'
import { DEFAULT_AGENT_SETUP, type LemonadeModel, type Provider } from '@shared/types'
import { checkFreshness, updateChanged } from '../src/main/rag/freshness'
import { turnOnMeaning } from '../src/main/rag/meaning'
import { makeServices, until } from './helpers'

const later = (file: string) => {
  const at = new Date(Date.now() + 60_000)
  utimesSync(file, at, at)
}

describe('noticing changed files', () => {
  it('counts changed, new and missing files, and brings the collection up to date', async () => {
    const { services } = makeServices()
    const dir = mkdtempSync(join(tmpdir(), 'cloth-fresh-'))
    mkdirSync(join(dir, 'sub'))
    for (const f of ['a.md', 'b.md', 'sub/c.md']) writeFileSync(join(dir, f), `# ${f}\n\nThe first words of ${f}.`)
    const col = services.rag.createCollection({ name: 'Notes' })
    await services.rag.ingestPaths(col.id, [dir])
    await until(() => services.rag.listDocuments(col.id).filter((d) => d.status === 'ready').length === 3)
    expect(await checkFreshness(services.ctx, col.id)).toMatchObject({ changed: 0, missing: 0, added: 0 })

    writeFileSync(join(dir, 'a.md'), '# a.md\n\nPelicans arrived.')
    later(join(dir, 'a.md'))
    later(join(dir, 'b.md'))
    rmSync(join(dir, 'sub/c.md'))
    writeFileSync(join(dir, 'd.md'), '# d.md\n\nA new page about herons.')
    later(join(dir, 'd.md'))
    expect(await checkFreshness(services.ctx, col.id)).toMatchObject({ changed: 1, missing: 1, added: 1 })

    expect(await updateChanged(services.ctx, services.rag, col.id)).toEqual({ removed: 1, queued: 2 })
    await until(async () => (await services.rag.search({ query: 'herons', collectionIds: [col.id], mode: 'keyword' })).hits.length > 0)
    expect((await services.rag.search({ query: 'pelicans', collectionIds: [col.id], mode: 'keyword' })).hits).toHaveLength(1)
    expect(services.rag.listDocuments(col.id).map((d) => d.title).sort()).toHaveLength(3)
  })
})

const provider = (over: Partial<Provider>): Provider => ({ id: 'p', name: 'P', kind: 'openai-compatible', baseUrl: '', hasApiKey: false, headers: {}, models: [], enabled: true, createdAt: 0, ...over })
const lemon = (id: string, sizeGB: number, labels: string[]): LemonadeModel => ({ id, sizeGB, labels, downloaded: false, loaded: false })
const embedder = { id: 'embed', embedding: true } as Provider['models'][number]

describe('offering to find by meaning', () => {
  const none = { settings: { embeddingModel: null }, providers: [], lemonade: null, models: [] }

  it('uses a model already on this computer, or offers the smallest download with its real size', () => {
    expect(meaningOffer(none)).toEqual({ kind: 'setup' })
    expect(meaningOffer({ ...none, providers: [provider({ id: 'cloud', models: [embedder] })] })).toEqual({ kind: 'setup' })
    expect(meaningOffer({ ...none, providers: [provider({ id: 'cloud', models: [embedder] }), provider({ id: 'here', local: true, models: [embedder] })] })).toEqual({ kind: 'ready', ref: { providerId: 'here', modelId: 'embed' } })
    expect(meaningOffer({ ...none, lemonade: { state: 'running' }, models: [lemon('big-embed', 2, ['embeddings']), lemon('small-embed', 0.3, ['embeddings']), lemon('chat', 0.1, [])] })).toEqual({ kind: 'download', modelName: 'small-embed', sizeGB: 0.3 })
    expect(meaningOffer({ ...none, settings: { embeddingModel: { providerId: 'x', modelId: 'y' } } }).kind).toBe('on')
  })

  it('turns it on for existing collections, and changes nothing when the model fails', async () => {
    const { services } = makeServices()
    const col = services.rag.createCollection({ name: 'Notes' })
    const ref = { providerId: 'here', modelId: 'embed' }
    await expect(turnOnMeaning({ rag: services.rag, settings: services.settings, providers: { embed: async () => Promise.reject(new Error('no model')) } }, ref)).rejects.toThrow('no model')
    expect(services.settings.get().embeddingModel).toBeNull()
    expect(await turnOnMeaning({ rag: services.rag, settings: services.settings, providers: { embed: async () => [new Float32Array([1])] } }, ref)).toEqual({ collections: 1 })
    expect(services.rag.getCollection(col.id).embedding).toEqual(ref)
    expect(services.settings.get().embeddingModel).toEqual(ref)
  })
})

describe('memories', () => {
  it('can be edited, found by the new words, and say which chat they came from', () => {
    const { services } = makeServices()
    const chat = services.chat.create({})
    services.chat.update(chat.id, { title: 'Fix the build' })
    const m = services.memories.save({ scope: 'global', scopeId: 'global', content: 'Always use tabs', sourceSession: chat.id })
    services.memories.save({ scope: 'global', scopeId: 'global', content: 'Written by hand' })
    const next = services.memories.update(m.id, { content: 'Always use spaces' })
    expect(next).toMatchObject({ id: m.id, content: 'Always use spaces', sourceSession: chat.id })
    expect(services.memories.search({ query: 'spaces' }).map((x) => x.id)).toContain(m.id)
    expect(services.memories.search({ query: 'tabs' })).toHaveLength(0)
    expect(services.memories.withOrigin(services.memories.savedByCloth(Date.now() - 1000)).map((x) => x.sourceTitle)).toEqual(['Fix the build'])
    expect(() => services.memories.update(m.id, { content: 'written by hand' })).toThrow(/already/)
    expect(() => services.memories.update(m.id, { content: '  ' })).toThrow(/empty/)
  })
})

describe('what an agent can do, in plain words', () => {
  const can = (over: object, servers: string[] = []) => agentAbilities({ ...DEFAULT_AGENT_SETUP, ...over }, servers).map((a) => a.label)

  it('follows its real access and tools', () => {
    expect(can({})).toEqual(['Reads only'])
    expect(can({ webEnabled: true })).toEqual(['Reads', 'Web'])
    expect(can({ fileAccess: 'write' })).toEqual(['Reads', 'Edits'])
    expect(can({ fileAccess: 'write', shell: true })).toEqual(['Reads', 'Edits', 'Runs commands'])
    expect(can({ shell: true })).toEqual(['Reads only'])
    expect(can({ webEnabled: true, disabledTools: ['web_search', 'web_fetch'] })).toEqual(['Reads only'])
    expect(can({}, ['a', 'b'])).toEqual(['Reads', 'Connected apps'])
    expect(can({ mcpServers: [] }, ['a', 'b'])).toEqual(['Reads only'])
    expect(can({ mcpServers: ['!a'] }, ['a', 'b'])).toEqual(['Reads', 'Connected apps'])
    expect(can({ mcpServers: ['!a'] }, ['a'])).toEqual(['Reads only'])
  })
})

describe('the sources under an answer', () => {
  const hit = (title: string, headingPath = '') => ({ title, source: title, headingPath }) as RagHit
  it('names the passages the answer cites, each once', () => {
    const hits = [hit('a.md', 'Limits'), hit('b.md'), hit('a.md', 'Limits')]
    expect(answerSources('Up to 200 [1][3].', hits).map((s) => s.n)).toEqual([1])
    expect(answerSources('Both agree [1, 2].', hits).map((s) => s.n)).toEqual([1, 2])
  })
  it('names every passage it was given when it cites none', () => {
    expect(answerSources('Up to 200.', [hit('a.md'), hit('b.md')]).map((s) => s.n)).toEqual([1, 2])
  })
})
