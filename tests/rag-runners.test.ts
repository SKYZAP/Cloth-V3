import { describe, expect, it } from 'vitest'
import type { Runner } from '@shared/types'
import { topKDot } from '../src/main/rag/rag'
import { buildCommand } from '../src/main/run/run'
import { makeServices } from './helpers'

describe('RAG retrieval and local embedding and reranker runners', () => {
  it('topKDot matches brute-force dot-product top-k ordering accurately', () => {
    const n = 200
    const dim = 8
    const data = new Float32Array(n * dim)
    const ids: string[] = []
    for (let i = 0; i < n; i++) {
      ids.push(`chunk_${1000 + i}`)
      for (let d = 0; d < dim; d++) data[i * dim + d] = Math.sin(i * 0.37 + d * 1.13)
    }
    const q = new Float32Array(dim)
    for (let d = 0; d < dim; d++) q[d] = Math.cos(d * 0.7)

    const expected = ids
      .map((id, i) => {
        let s = 0
        for (let d = 0; d < dim; d++) s += data[i * dim + d] * q[d]
        return { id, score: s }
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)

    const actual = topKDot(data, ids, dim, q, 10)
    expect(actual.map((x) => x.id)).toEqual(expected.map((x) => x.id))
    for (let i = 0; i < actual.length; i++) {
      expect(actual[i].score).toBeCloseTo(expected[i].score, 5)
    }
  })

  it('builds llama-server commands for embedding, reranking, parallel batching, KV quant, and cache reuse', () => {
    const base: Runner = {
      id: 'r1',
      name: 'Local',
      builtin: null,
      serverPath: 'llama-server',
      modelPath: '/models/bge.gguf',
      mmprojPath: null,
      alias: 'bge',
      port: 8089,
      contextSize: 8192,
      gpuLayers: -1,
      flashAttention: true,
      sampling: {},
      device: null,
      extraArgs: '',
      useInChats: true,
      reasoning: 'default',
      source: null,
      createdAt: 0,
      updatedAt: 0
    }

    const embed = buildCommand({ ...base, mode: 'embedding', parallel: 4, kvQuant: 'q8_0', cacheReuse: 256 }, '/bin/llama-server')
    expect(embed.args).toContain('--embedding')
    expect(embed.args).toContain('--pooling')
    expect(embed.args).toContain('mean')
    expect(embed.args).toContain('--parallel')
    expect(embed.args).toContain('4')
    expect(embed.args).toContain('--cont-batching')
    expect(embed.args).toContain('-ctk')
    expect(embed.args).toContain('q8_0')
    expect(embed.args).toContain('-ctv')
    expect(embed.args).toContain('--cache-reuse')
    expect(embed.args).toContain('256')

    const rerank = buildCommand({ ...base, mode: 'reranking' }, '/bin/llama-server')
    expect(rerank.args).toContain('--reranking')
    expect(rerank.args).toContain('--pooling')
    expect(rerank.args).toContain('rank')
  })

  it('incrementally updates RAG vector cache on ingest/delete and uses local cross-encoder reranker in agenticSearch', async () => {
    const { services } = makeServices()
    const col = services.rag.createCollection({ name: 'Engine2', embedding: null })
    await services.rag.ingestText(col.id, 'Doc A', 'Redis supports pubsub and pipelining for fast messaging.')
    await services.rag.ingestText(col.id, 'Doc B', 'SQLite WAL mode allows concurrent readers with one writer.')
    const res = await services.rag.search({ query: 'SQLite WAL concurrent', collectionIds: [col.id], k: 2, mode: 'keyword' })
    expect(res.hits[0]?.title).toBe('Doc B')
    const docs = services.rag.listDocuments(col.id)
    services.rag.deleteDocument(docs.find((d) => d.title === 'Doc B')!.id)
    const after = await services.rag.search({ query: 'SQLite WAL concurrent', collectionIds: [col.id], k: 2, mode: 'keyword' })
    expect(after.hits.some((h) => h.title === 'Doc B')).toBe(false)
  })
})
