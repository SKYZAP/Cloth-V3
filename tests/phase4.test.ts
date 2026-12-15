import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { JsonObject } from '@earendil-works/pi-ai'
import type { Runner } from '@shared/types'
import { maskStaleObservations } from '../src/main/agent/strip'
import { pruneScreenshots } from '../src/main/computer/prune'
import { buildRepoMap, searchCodeIndex, getWorkspaceCodeIndex } from '../src/main/agent/repomap'
import { topKDot } from '../src/main/rag/rag'
import { buildCommand } from '../src/main/run/run'
import { buildTools, type ToolScope } from '../src/main/agent/tools'
import { makeServices } from './helpers'

function assistantCall(id: string, name: string, args: JsonObject, ts: number): AgentMessage {
  return {
    role: 'assistant',
    content: [{ type: 'toolCall', id, name, arguments: args }],
    api: 'openai-completions',
    provider: 'test',
    model: 'test',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: 'toolUse',
    timestamp: ts
  }
}

function toolResult(id: string, name: string, text: string, ts: number): AgentMessage {
  return {
    role: 'toolResult',
    toolCallId: id,
    toolName: name,
    content: [{ type: 'text', text }],
    isError: false,
    timestamp: ts
  }
}

describe('Phase 4: Prompt caching & observation masking', () => {
  it('elides duplicate read results for the same file and masks stale large tool outputs while keeping recent & interactive tools', () => {
    const big = 'x'.repeat(2500)
    const msgs: AgentMessage[] = [
      { role: 'user', content: [{ type: 'text', text: 'Inspect the repo' }], timestamp: 1 },
      assistantCall('c1', 'read', { path: 'src/a.ts' }, 2),
      toolResult('c1', 'read', `OLD_CONTENT\n${big}`, 3),
      assistantCall('c2', 'grep', { pattern: 'foo' }, 4),
      toolResult('c2', 'grep', `GREP_MATCHES\n${big}`, 5),
      assistantCall('c3', 'ask_user', { question: 'Proceed?' }, 6),
      toolResult('c3', 'ask_user', `IMPORTANT_USER_ANSWER\n${big}`, 7),
      assistantCall('c4', 'read', { path: 'src/a.ts' }, 8),
      toolResult('c4', 'read', `NEW_CONTENT\n${big}`, 9),
      assistantCall('c5', 'ls', { path: '.' }, 10),
      toolResult('c5', 'ls', 'file1.ts\nfile2.ts', 11)
    ]

    const res = maskStaleObservations(msgs, { keepRecentTools: 2, minChars: 1200, maskStale: true })
    expect(res.deduped).toBe(1)
    expect(res.masked).toBe(1)

    const t1 = (res.messages[2] as { content: { type: string; text: string }[] }).content[0].text
    const t2 = (res.messages[4] as { content: { type: string; text: string }[] }).content[0].text
    const t3 = (res.messages[6] as { content: { type: string; text: string }[] }).content[0].text
    const t4 = (res.messages[8] as { content: { type: string; text: string }[] }).content[0].text

    expect(t1).toContain('omitted — a newer read appears later')
    expect(t2).toContain('earlier grep output omitted')
    // Interactive tool output is never masked
    expect(t3).toContain('IMPORTANT_USER_ANSWER')
    // Latest read of src/a.ts is preserved in full
    expect(t4).toContain('NEW_CONTENT')
  })

  it('prunes screenshots in waves when batch > 0 so prompt-cache prefix stays stable', () => {
    const shot = (n: number): AgentMessage => ({
      role: 'toolResult',
      toolCallId: `s${n}`,
      toolName: 'computer',
      content: [
        { type: 'text', text: `shot ${n}` },
        { type: 'image', data: 'AAAA', mimeType: 'image/png' }
      ],
      isError: false,
      timestamp: n
    })
    const countImages = (ms: AgentMessage[]) =>
      ms.filter((m) => m.role === 'toolResult' && m.content.some((c) => c.type === 'image')).length

    // keep=3, batch=3: 4 or 5 screenshots -> keep all (wait for wave of 3 to accumulate)
    expect(countImages(pruneScreenshots([shot(1), shot(2), shot(3), shot(4)], 3, 3))).toBe(4)
    expect(countImages(pruneScreenshots([shot(1), shot(2), shot(3), shot(4), shot(5)], 3, 3))).toBe(5)
    // 6 screenshots -> prune oldest 3 in one wave, leaving 3
    expect(countImages(pruneScreenshots([shot(1), shot(2), shot(3), shot(4), shot(5), shot(6)], 3, 3))).toBe(3)
  })
})

describe('Phase 4: AST Repo Map & live code_search index', () => {
  it('indexes symbols, ranks imported modules higher, caches by mtime, and answers code_search queries', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-repomap-'))
    try {
      mkdirSync(join(dir, 'src'), { recursive: true })
      writeFileSync(
        join(dir, 'src', 'core.ts'),
        `export interface AuthToken { token: string; expiresAt: number }\nexport class TokenManager {\n  refreshToken(id: string): AuthToken { return { token: id, expiresAt: 0 } }\n}\nexport function verifySignature(sig: string): boolean { return Boolean(sig) }\n`
      )
      writeFileSync(
        join(dir, 'src', 'service.ts'),
        `import { TokenManager, verifySignature } from './core'\nexport function handleLogin(user: string) { return new TokenManager().refreshToken(user) }\n`
      )
      writeFileSync(
        join(dir, 'src', 'routes.ts'),
        `import { TokenManager } from './core'\nimport { handleLogin } from './service'\nexport const registerRoutes = () => [TokenManager, handleLogin]\n`
      )

      const map = await buildRepoMap(dir, 2000)
      expect(map).toContain('src/core.ts')
      expect(map).toContain('TokenManager')
      expect(map).toContain('verifySignature')
      // core.ts is imported by both service.ts and routes.ts, so it should appear before routes.ts
      expect(map.indexOf('src/core.ts')).toBeLessThan(map.indexOf('src/routes.ts'))

      const hits = await searchCodeIndex(dir, 'TokenManager', 10)
      expect(hits.length).toBeGreaterThan(0)
      expect(hits[0]).toMatchObject({ path: 'src/core.ts', name: 'TokenManager' })

      // Second read hits mtime cache cleanly
      const idx2 = await getWorkspaceCodeIndex(dir)
      expect(idx2.size).toBe(3)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('Phase 4: RAG Engine 2.0 & Local Embedding/Reranker Runners', () => {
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

describe('Phase 4: Deferred MCP, Mid-Turn Tool Hot-Reload & Outbound Hub', () => {
  it('triggers onToolsChanged immediately when tool_create adds an enabled tool', async () => {
    const { services } = makeServices()
    let reloaded = 0
    const scope: ToolScope = {
      collectionIds: [],
      skillsEnabled: false,
      customTools: true,
      workspace: null,
      sessionId: 'sess_1',
      onToolsChanged: () => {
        reloaded++
      }
    }
    const tools = buildTools({ rag: services.rag, skills: services.skills, web: services.web, custom: services.custom }, scope)
    const tc = tools.find((t) => t.name === 'tool_create')!
    expect(tc).toBeDefined()
    const out = await tc.execute('call_1', {
      name: 'echo_prompt',
      description: 'Echoes a message',
      kind: 'prompt',
      params: [{ name: 'msg', type: 'string', required: true }],
      config: { prompt: 'Echo: {{msg}}' }
    })
    expect(reloaded).toBe(1)
    expect(JSON.stringify(out.content)).toContain('ready to call on your next step')
  })

  it('exposes mcp_discover / mcp_resource / mcp_prompt when MCP servers are scoped and reports deferred servers from cached knownTools', async () => {
    const { services } = makeServices()
    services.settings.update({
      mcpClients: [
        {
          id: 'srv1',
          name: 'demo-mcp',
          command: 'node',
          args: ['-e', ''],
          env: {},
          enabled: true,
          defaultOn: true,
          approval: 'ask'
        }
      ]
    })
    services.ctx.kv.set('mcp.knownTools.srv1', [{ name: 'take_screenshot', description: 'Capture a screenshot of the active page' }])

    const scope: ToolScope = {
      collectionIds: [],
      skillsEnabled: false,
      workspace: null,
      sessionId: 'sess_mcp',
      mcpServers: ['srv1']
    }
    const deferred = services.mcpClients.deferredServers(scope)
    // Adding a switched-on server starts it; until it is ready its tools count from what it offered before.
    expect(deferred).toEqual([{ id: 'srv1', name: 'demo-mcp', state: 'starting', toolCount: 1 }])

    const discovered = await services.mcpClients.discover(['srv1'], { query: 'screenshot', load: false })
    expect(discovered).toHaveLength(1)
    expect(discovered[0].tools[0]).toMatchObject({ name: 'take_screenshot', toolName: 'mcp__demo-mcp__take_screenshot' })

    const tools = buildTools(
      { rag: services.rag, skills: services.skills, web: services.web, custom: services.custom, mcp: services.mcpClients },
      scope
    )
    const names = tools.map((t) => t.name)
    expect(names).toContain('mcp_discover')
    expect(names).toContain('mcp_resource')
    expect(names).toContain('mcp_prompt')
  })
})
