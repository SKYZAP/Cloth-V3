import { afterEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fauxAssistantMessage, registerFauxProvider } from '@earendil-works/pi-ai/compat'
import { makeServices } from './helpers'

let faux: ReturnType<typeof registerFauxProvider> | null = null
let server: Server | null = null
afterEach(() => {
  faux?.unregister()
  faux = null
  server?.close()
  server = null
})

async function setup(withModel = true) {
  const { services } = makeServices()
  const col = services.rag.createCollection({ name: 'Caching', embedding: null })
  await services.rag.ingestText(col.id, 'Cache basics', 'A cache keeps copies of data close by. Cache hits are fast.')
  await services.rag.ingestText(col.id, 'Cache eviction', 'When the cache is full, LRU eviction drops the least recently used entry.')
  await services.rag.ingestText(col.id, 'Cache stampede', 'Many requests miss the cache at once and overload the database.')
  if (withModel) {
    const provider = services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
    services.settings.update({ defaultModel: { providerId: provider.id, modelId: 'faux-1' } })
  }
  return { services, col }
}

/** The model's ratings, by title: answers the rating prompt in the order the snippets were listed. */
function rate(byTitle: Record<string, number>, prompts: string[]) {
  return (ctx: { messages: unknown[] }) => {
    const prompt = JSON.stringify(ctx.messages)
    prompts.push(prompt)
    const listed = [...prompt.matchAll(/\[(\d+)\] (Cache \w+)/g)].map((m) => ({ i: Number(m[1]), title: m[2] }))
    return fauxAssistantMessage(JSON.stringify({ ratings: listed.map((l) => ({ i: l.i, r: byTitle[l.title] ?? 0 })) }))
  }
}

describe('hybrid search reranks', () => {
  it('orders the results by the model’s relevance ratings and drops the irrelevant ones', async () => {
    const { services, col } = await setup()
    const prompts: string[] = []
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([rate({ 'Cache eviction': 3, 'Cache stampede': 1 }, prompts)])
    const res = await services.rag.search({ query: 'cache', collectionIds: [col.id], k: 3 })
    expect(res.mode).toBe('hybrid')
    expect(res.hits.map((h) => h.title)).toEqual(['Cache eviction', 'Cache stampede'])
    expect(res.hits[0].score).toBe(1)
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain('Rate each snippet')
  })

  it('keeps the search order when the model rates everything irrelevant', async () => {
    const { services, col } = await setup()
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([rate({}, [])])
    const plain = await services.rag.search({ query: 'cache', collectionIds: [col.id], k: 3, rerank: false })
    const res = await services.rag.search({ query: 'cache', collectionIds: [col.id], k: 3 })
    expect(res.hits.map((h) => h.title)).toEqual(plain.hits.map((h) => h.title))
    expect(res.notes.join(' ')).toContain('kept the search order')
  })

  it('makes no model call when reranking is off, or with no model and no local reranker', async () => {
    const { services, col } = await setup()
    const prompts: string[] = []
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([rate({ 'Cache stampede': 3 }, prompts)])
    const off = await services.rag.search({ query: 'cache', collectionIds: [col.id], k: 3, rerank: false })
    expect(off.hits).toHaveLength(3)
    expect(prompts).toHaveLength(0)

    const bare = await setup(false)
    const res = await bare.services.rag.search({ query: 'cache', collectionIds: [bare.col.id], k: 3 })
    expect(res.hits).toHaveLength(3)
    expect(res.notes.join(' ')).toContain('Not reranked')
  })

  it('uses a running local cross-encoder before the model', async () => {
    const { services, col } = await setup()
    const prompts: string[] = []
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([rate({ 'Cache basics': 3 }, prompts)])
    let body: { query: string; documents: string[] } | null = null
    server = createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        body = JSON.parse(raw)
        // The stampede document is the most relevant to the cross-encoder.
        const results = body!.documents.map((d, index) => ({ index, relevance_score: d.startsWith('Cache stampede') ? 0.9 : 0.1 }))
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ results }))
      })
    })
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/rerank`
    ;(services.rag as unknown as { reranker: () => { url: string; model: string } }).reranker = () => ({ url, model: 'bge-reranker' })
    const res = await services.rag.search({ query: 'cache', collectionIds: [col.id], k: 2 })
    expect(body!.query).toBe('cache')
    expect(res.hits[0].title).toBe('Cache stampede')
    expect(res.hits).toHaveLength(2)
    expect(res.notes).toContain('Reranked locally with bge-reranker')
    expect(prompts).toHaveLength(0)
  })
})
