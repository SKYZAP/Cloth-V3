import type { UsageService } from '../core/usage'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { serveMcp } from './http'
import { z } from 'zod'
import type { McpApp, McpCallLog, McpStatus } from '@shared/types'
import { createServer as createNetServer } from 'node:net'
import { errorMessage, type Ctx } from '../core/context'
import type { SettingsService } from '../core/settings'
import { formatHitsForModel, type RagService } from '../rag/rag'
import type { SkillService } from '../skills/skills'
import type { WebService } from '../web/web'
import type { CustomToolService } from '../tools/custom'
import { createSkill, createTool, indexKnowledge, RAG_INDEX_DESCRIPTION, SKILL_CREATE_DESCRIPTION, TOOL_CREATE_DESCRIPTION } from '../agent/hub'
import { searchCodeIndex } from '../agent/repomap'
import type { AgentService } from '../agent/agents'
import type { WorkflowService } from '../workflows/workflows'
import type { BoardService } from '../boards/boards'
import type { RunService } from '../run/run'
import type { SwatchService } from '../swatches/swatches'
import { stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'

/** What Cloth's server shares with apps (the Tools page's "apps" column follows this). */
export const TOOLS = [
  { name: 'skill_list', description: 'List skills in the Cloth skill hub (name, description, health).' },
  { name: 'skill_use', description: 'Fetch the full instructions of a skill (SKILL.md) or one of its bundled files.' },
  { name: 'rag_search', description: 'Hybrid (BM25 + vector) or agentic search over Cloth knowledge collections.' },
  { name: 'rag_collections', description: 'List the knowledge collections available to rag_search.' },
  { name: 'web_search', description: 'Search the web through Cloth’s bundled engine (SearXNG or Obscura, set in Cloth’s settings).' },
  { name: 'rag_index', description: 'Index text, web pages or local files into a knowledge collection (created if needed).' },
  { name: 'tool_create', description: 'Create a custom tool that shows up on Cloth’s Tools page (code-running kinds start disabled until reviewed).' },
  { name: 'skill_create', description: 'Create a skill (SKILL.md plus optional files) in the Cloth skill hub.' },
  { name: 'code_search', description: 'Fast AST-indexed symbol and signature search in an absolute local workspace folder.' },
  { name: 'agent_list', description: 'List saved specialist agents configured in Cloth (name, purpose, model, memory).' },
  { name: 'workflow_list', description: 'List Cloth automations and workflows (name, schedule, workspace).' },
  { name: 'workflow_run', description: 'Trigger a Cloth automation or workflow by id or name.' },
  { name: 'board_overview', description: 'Inspect the active Cloth Board project, tickets, pipeline stages, and PR states.' },
  { name: 'local_models', description: 'List configured local llama.cpp runners, their mode (chat/embedding/reranking), and live endpoints.' },
  { name: 'swatch_list', description: 'List published Cloth Swatches and their local/network URLs.' }
]

export interface McpHostDeps {
  rag: RagService
  skills: SkillService
  web: WebService
  custom: CustomToolService
  usage?: UsageService
  agents?: AgentService
  workflows?: WorkflowService
  boards?: BoardService
  runs?: RunService
  swatches?: SwatchService
}

type ToolResult = { content: { type: 'text'; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean }

export class McpHost {
  private server: Server | null = null
  private error: string | null = null
  private suggestedPort: number | null = null
  private recent: McpCallLog[] = []
  private appsCache: (McpApp & { ua: string })[] | null = null
  private appsFlushTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private ctx: Ctx,
    private settings: SettingsService,
    private deps: McpHostDeps
  ) {}

  token(): string {
    let token = this.ctx.kv.get<string>('mcpToken', '')
    if (!token) {
      token = randomBytes(24).toString('base64url')
      this.ctx.kv.set('mcpToken', token)
    }
    return token
  }

  rotateToken(): McpStatus {
    this.ctx.kv.set('mcpToken', randomBytes(24).toString('base64url'))
    return this.status()
  }

  private activeTools(): typeof TOOLS {
    return TOOLS.filter((t) => {
      if (t.name === 'agent_list') return !!this.deps.agents
      if (t.name === 'workflow_list' || t.name === 'workflow_run') return !!this.deps.workflows
      if (t.name === 'board_overview') return !!this.deps.boards
      if (t.name === 'local_models') return !!this.deps.runs
      if (t.name === 'swatch_list') return !!this.deps.swatches
      return true
    })
  }

  status(): McpStatus {
    const s = this.settings.get()
    return {
      running: !!this.server?.listening,
      url: `http://127.0.0.1:${s.mcpPort}/mcp`,
      port: s.mcpPort,
      token: this.token(),
      requireToken: s.mcpRequireToken,
      error: this.error,
      tools: this.activeTools(),
      recent: this.recent,
      suggestedPort: this.error ? this.suggestedPort : null,
      apps: this.apps().map(({ name, lastSeen, calls }) => ({ name, lastSeen, calls }))
    }
  }

  async restart(): Promise<McpStatus> {
    await this.stop()
    const s = this.settings.get()
    if (s.mcpEnabled) await this.start(s.mcpPort)
    return this.status()
  }

  async stop(): Promise<void> {
    this.flushApps()
    const srv = this.server
    this.server = null
    if (srv) await new Promise<void>((r) => srv.close(() => r()))
    this.ctx.emit('mcp', this.status())
  }

  /** Apps seen in MCP handshakes, by user agent (the stateless server has no sessions to remember them by). */
  private apps(): (McpApp & { ua: string })[] {
    if (!this.appsCache) this.appsCache = this.ctx.kv.get<(McpApp & { ua: string })[]>('mcpApps', [])
    return this.appsCache
  }

  private flushApps(): void {
    if (this.appsFlushTimer) {
      clearTimeout(this.appsFlushTimer)
      this.appsFlushTimer = null
    }
    if (this.appsCache) this.ctx.kv.set('mcpApps', this.appsCache)
  }

  private saveApps(list: (McpApp & { ua: string })[]): void {
    this.appsCache = list.sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 12)
    if (!this.appsFlushTimer) {
      this.appsFlushTimer = setTimeout(() => {
        this.appsFlushTimer = null
        if (this.appsCache) this.ctx.kv.set('mcpApps', this.appsCache)
      }, 1500)
    }
  }

  /** The app behind a request: its handshake name if it introduced itself, else a name from its user agent. */
  private appFor(ua: string, hello?: string): string {
    const list = this.apps()
    if (hello) {
      const name = hello.slice(0, 60)
      const known = list.find((a) => a.ua === ua)
      if (known) known.name = name
      else list.push({ name, ua, lastSeen: Date.now(), calls: 0 })
      this.saveApps(list)
      return name
    }
    return list.find((a) => a.ua === ua)?.name ?? (ua.split(/[\s/]/)[0] || 'An app')
  }

  private countCall(ua: string, name: string): void {
    const list = this.apps()
    const a = list.find((x) => x.ua === ua) ?? list[list.push({ name, ua, lastSeen: 0, calls: 0 }) - 1]
    a.lastSeen = Date.now()
    a.calls++
    this.saveApps(list)
  }

  private async start(port: number): Promise<void> {
    this.error = null
    this.suggestedPort = null
    const srv = createServer((req, res) => void this.handle(req, res))
    await new Promise<void>((resolve) => {
      srv.once('error', (err: NodeJS.ErrnoException) => {
        this.error = err.code === 'EADDRINUSE' ? `Port ${port} is already in use` : errorMessage(err)
        this.server = null
        if (err.code === 'EADDRINUSE') void freePort(port + 1).then((p) => ((this.suggestedPort = p), this.ctx.emit('mcp', this.status())))
        resolve()
      })
      srv.listen(port, '127.0.0.1', () => {
        this.server = srv
        resolve()
      })
    })
    this.ctx.emit('mcp', this.status())
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, name: 'cloth' }))
      return
    }
    // Local HTTP webhook triggers: POST /hooks/<workflowId> (optional x-webhook-secret header).
    if (url.pathname.startsWith('/hooks/') && this.deps.workflows) {
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST', 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Use POST to trigger a workflow webhook' }))
        return
      }
      const origin = req.headers.origin
      if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        res.writeHead(403).end('Forbidden origin')
        return
      }
      const wfId = decodeURIComponent(url.pathname.slice('/hooks/'.length)).trim()
      try {
        const body = await readJson(req).catch(() => ({}))
        const secret = typeof req.headers['x-webhook-secret'] === 'string' ? req.headers['x-webhook-secret'] : undefined
        const run = this.deps.workflows.triggerWebhook(wfId, body ?? {}, { secret })
        res.writeHead(202, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, runId: run.id, workflowId: wfId, status: run.status }))
      } catch (err) {
        const msg = errorMessage(err)
        const status = /invalid webhook secret/i.test(msg) ? 401 : /unknown workflow/i.test(msg) ? 404 : 400
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, error: msg }))
      }
      return
    }
    if (url.pathname !== '/mcp') {
      res.writeHead(404).end('Not found')
      return
    }
    // Block browser pages from driving the local server (DNS-rebinding / CSRF).
    const origin = req.headers.origin
    if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      res.writeHead(403).end('Forbidden origin')
      return
    }
    if (this.settings.get().mcpRequireToken && req.headers.authorization !== `Bearer ${this.token()}`) {
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Missing or invalid bearer token' }))
      return
    }
    if (req.method !== 'POST') {
      // Stateless server: no SSE stream / session to resume.
      res.writeHead(405, { allow: 'POST' }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null }))
      return
    }
    try {
      const body = await readJson(req)
      const ua = String(req.headers['user-agent'] ?? '')
      const msg = (Array.isArray(body) ? body[0] : body) as { method?: string; params?: { clientInfo?: { name?: unknown } } } | undefined
      const hello = msg?.method === 'initialize' && typeof msg.params?.clientInfo?.name === 'string' ? msg.params.clientInfo.name : undefined
      const app = this.appFor(ua, hello)
      const server = this.buildServer(app, ua)
      await serveMcp(server, req, res, body)
    } catch (err) {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: errorMessage(err) }, id: null }))
    }
  }

  private buildServer(app: string, ua: string): McpServer {
    const logged = (tool: string, args: unknown, fn: () => Promise<ToolResult>) => this.logged(tool, args, fn, app, ua)
    const server = new McpServer({ name: 'cloth', version: '0.1.0' }, {
        instructions:
          'Cloth is a local developer hub. Use rag_search to ground answers in indexed docs and skill_list/skill_use to load reusable skills. When the user asks, save knowledge with rag_index, make skills with skill_create and add tools to Cloth with tool_create.'
      })
    const { rag, skills } = this.deps

    server.registerTool(
      'skill_list',
      { title: 'List skills', description: TOOLS[0].description, inputSchema: { query: z.string().optional().describe('Filter by substring in name/description') } },
      (args) =>
        logged('skill_list', args, async () => {
          const q = args.query?.toLowerCase()
          const list = (await skills.list()).filter((s) => !q || s.name.includes(q) || s.description.toLowerCase().includes(q))
          const items = list.map((s) => ({ name: s.name, description: s.description, health: null, files: s.files }))
          return {
            content: [{ type: 'text', text: items.map((s) => `- ${s.name}: ${s.description}`).join('\n') || 'No skills installed.' }],
            structuredContent: { skills: items }
          }
        })
    )

    server.registerTool(
      'skill_use',
      {
        title: 'Use skill',
        description: TOOLS[1].description,
        inputSchema: { name: z.string().describe('Skill name from skill_list'), file: z.string().optional().describe('Relative path of a bundled file') }
      },
      (args) =>
        logged('skill_use', args, async () => {
          if (args.file) return { content: [{ type: 'text', text: await skills.readFile(args.name, args.file) }] }
          const s = await skills.get(args.name)
          const extra = s.files.filter((f) => f !== 'SKILL.md' && f !== 'evals.json')
          return {
            content: [
              {
                type: 'text',
                text: `# Skill: ${s.name}\n${s.description}\n\n${s.body}${extra.length ? `\n\nBundled files (fetch with skill_use + file): ${extra.join(', ')}` : ''}`
              }
            ]
          }
        })
    )

    server.registerTool(
      'rag_search',
      {
        title: 'Search knowledge',
        description: TOOLS[2].description,
        inputSchema: {
          query: z.string(),
          collections: z.array(z.string()).optional().describe('Collection names or ids (default: all)'),
          k: z.number().int().min(1).max(30).optional(),
          mode: z.enum(['hybrid', 'keyword', 'vector', 'agentic']).optional().describe('agentic = multi-query + rerank using the default model')
        }
      },
      (args) =>
        logged('rag_search', args, async () => {
          const res = await rag.search({ query: args.query, collectionIds: args.collections, k: args.k ?? 8, mode: args.mode ?? 'hybrid' })
          const notes = res.notes.length ? `\n\nNotes: ${res.notes.join('; ')}` : ''
          return {
            content: [{ type: 'text', text: formatHitsForModel(res.hits) + notes }],
            structuredContent: {
              mode: res.mode,
              queries: res.queries,
              hits: res.hits.map((h) => ({ title: h.title, source: h.source, heading: h.headingPath, score: h.score, text: h.text }))
            }
          }
        })
    )

    server.registerTool('rag_collections', { title: 'List collections', description: TOOLS[3].description, inputSchema: {} }, (args) =>
      logged('rag_collections', args, async () => {
        const cols = rag.listCollections().map((c) => ({ id: c.id, name: c.name, description: c.description, documents: c.docCount, chunks: c.chunkCount, vectors: !!c.embeddingDim }))
        return { content: [{ type: 'text', text: cols.map((c) => `- ${c.name} (${c.documents} docs): ${c.description}`).join('\n') || 'No collections.' }], structuredContent: { collections: cols } }
      })
    )
    server.registerTool(
      'web_search',
      {
        title: 'Web search',
        description: TOOLS[4].description,
        inputSchema: { query: z.string(), k: z.number().int().min(1).max(20).optional() }
      },
      (args) =>
        logged('web_search', args, async () => {
          const res = await this.deps.web.search(args.query, { k: args.k })
          return {
            content: [{ type: 'text', text: res.results.map((r, i) => `[${i + 1}] ${r.title}\n${r.url}\n${r.snippet}`).join('\n\n') || 'No results.' }],
            structuredContent: { engine: res.engine, results: res.results }
          }
        })
    )
    server.registerTool(
      'rag_index',
      {
        title: 'Index knowledge',
        description: RAG_INDEX_DESCRIPTION + ' Paths are absolute paths on this computer.',
        inputSchema: {
          collection: z.string().describe('Collection name (or id)'),
          create: z.boolean().optional().describe('Create the collection if missing (default true)'),
          description: z.string().optional().describe('Description for a new collection'),
          title: z.string().optional().describe('Title for text'),
          text: z.string().optional().describe('Markdown or plain text to index'),
          urls: z.array(z.string()).optional().describe('Web pages to fetch and index'),
          crawl: z.boolean().optional().describe('Follow same-site links from each URL'),
          maxPages: z.number().int().min(1).max(1000).optional().describe('Page limit when crawling (default 25)'),
          paths: z.array(z.string()).optional().describe('Absolute paths of files or folders')
        }
      },
      (args) =>
        logged('rag_index', args, async () => {
          const text = await indexKnowledge(this.deps.rag, args, {
            resolvePath: async (p) => {
              if (!isAbsolute(p)) throw new Error(`Use an absolute path: ${p}`)
              await stat(p).catch(() => {
                throw new Error(`Not found: ${p}`)
              })
              return resolve(p)
            }
          })
          return { content: [{ type: 'text', text }] }
        })
    )

    server.registerTool(
      'tool_create',
      {
        title: 'Create tool',
        description: TOOL_CREATE_DESCRIPTION,
        inputSchema: {
          name: z.string().describe('snake_case tool name'),
          description: z.string().describe('What the tool does and when to call it'),
          kind: z.enum(['http', 'javascript', 'command', 'prompt']),
          params: z
            .array(z.object({ name: z.string(), type: z.enum(['string', 'number', 'boolean', 'json']).optional(), description: z.string().optional(), required: z.boolean().optional() }))
            .optional()
            .describe('Arguments, referenced in templates as {{name}}'),
          config: z.record(z.string(), z.unknown()).describe('Kind-specific settings (see description)'),
          replace: z.boolean().optional().describe('Update a tool created earlier through MCP or chat')
        }
      },
      (args) =>
        logged('tool_create', args, async () => {
          const { tool, text } = createTool(this.deps.custom, args, 'mcp')
          return { content: [{ type: 'text', text }], structuredContent: { id: tool.id, name: tool.name, kind: tool.kind, enabled: tool.enabled } }
        })
    )

    server.registerTool(
      'skill_create',
      {
        title: 'Create skill',
        description: SKILL_CREATE_DESCRIPTION,
        inputSchema: {
          name: z.string().describe('kebab-case name'),
          description: z.string().describe('What the skill does and when to use it'),
          instructions: z.string().describe('The SKILL.md body in Markdown'),
          files: z.array(z.object({ path: z.string(), content: z.string() })).optional().describe('Supporting files by relative path')
        }
      },
      (args) => logged('skill_create', args, async () => ({ content: [{ type: 'text', text: await createSkill(this.deps.skills, args) }] }))
    )

    server.registerTool(
      'code_search',
      {
        title: 'Search code symbols',
        description: TOOLS[8].description,
        inputSchema: {
          path: z.string().describe('Absolute path to a local workspace folder'),
          query: z.string().describe('Symbol name, keyword, or signature terms'),
          limit: z.number().int().min(1).max(50).optional().describe('Max symbols to return (default 15)')
        }
      },
      (args) =>
        logged('code_search', args, async () => {
          if (!isAbsolute(args.path)) throw new Error(`Use an absolute path: ${args.path}`)
          const root = resolve(args.path)
          const st = await stat(root).catch(() => null)
          if (!st?.isDirectory()) throw new Error(`Not a directory: ${root}`)
          const hits = await searchCodeIndex(root, args.query, args.limit ?? 15)
          return {
            content: [{ type: 'text', text: hits.map((h) => `${h.path}:${h.line} [${h.kind}] ${h.signature}`).join('\n') || 'No matching symbols found.' }],
            structuredContent: { hits }
          }
        })
    )

    if (this.deps.agents) {
      const agents = this.deps.agents
      server.registerTool(
        'agent_list',
        {
          title: 'List agents',
          description: TOOLS[9].description,
          inputSchema: { query: z.string().optional().describe('Filter by name or purpose') }
        },
        (args) =>
          logged('agent_list', args, async () => {
            const q = args.query?.toLowerCase()
            const list = agents
              .list()
              .filter((a) => !q || a.name.toLowerCase().includes(q) || a.purpose.toLowerCase().includes(q))
              .map((a) => ({ id: a.id, name: a.name, purpose: a.purpose, model: a.model, memory: a.memory }))
            return {
              content: [{ type: 'text', text: list.map((a) => `- ${a.name} (${a.id}): ${a.purpose || 'General assistant'}`).join('\n') || 'No saved agents.' }],
              structuredContent: { agents: list }
            }
          })
      )
    }

    if (this.deps.workflows) {
      const workflows = this.deps.workflows
      server.registerTool(
        'workflow_list',
        {
          title: 'List workflows',
          description: TOOLS[10].description,
          inputSchema: {}
        },
        (args) =>
          logged('workflow_list', args, async () => {
            const list = workflows.list().map((w) => ({
              id: w.id,
              name: w.name,
              description: w.description,
              cron: w.cron,
              cronEnabled: w.cronEnabled,
              workspace: w.workspace
            }))
            return {
              content: [{ type: 'text', text: list.map((w) => `- ${w.name} (${w.id})${w.cron ? ` [${w.cron}${w.cronEnabled ? ' on' : ' off'}]` : ''}: ${w.description || ''}`).join('\n') || 'No workflows.' }],
              structuredContent: { workflows: list }
            }
          })
      )

      server.registerTool(
        'workflow_run',
        {
          title: 'Run workflow',
          description: TOOLS[11].description,
          inputSchema: {
            workflow: z.string().describe('Workflow id or exact name'),
            input: z.unknown().optional().describe('Optional JSON input passed to the workflow'),
            wait: z.boolean().optional().describe('Wait for completion (default false — starts in background)')
          }
        },
        (args) =>
          logged('workflow_run', args, async () => {
            const all = workflows.list()
            const target = all.find((w) => w.id === args.workflow || w.name.toLowerCase() === args.workflow.toLowerCase())
            if (!target) throw new Error(`Unknown workflow "${args.workflow}"`)
            const run = args.wait ? await workflows.run(target.id, args.input, 'manual') : workflows.startRun(target.id, args.input, 'manual')
            return {
              content: [{ type: 'text', text: `${args.wait ? 'Completed' : 'Started'} workflow "${target.name}" (run ${run.id}, status: ${run.status})${run.error ? ` — ${run.error}` : ''}` }],
              structuredContent: { runId: run.id, workflowId: target.id, status: run.status, error: run.error ?? null }
            }
          })
      )
    }

    if (this.deps.boards) {
      const boards = this.deps.boards
      server.registerTool(
        'board_overview',
        {
          title: 'Board overview',
          description: TOOLS[12].description,
          inputSchema: {}
        },
        (args) =>
          logged('board_overview', args, async () => {
            const ov = boards.overview()
            const tickets = ov.tickets.map((t) => ({
              key: t.key,
              title: t.title,
              stage: t.stage,
              pipelineStatus: t.pipeline?.status ?? null,
              pr: t.pipeline?.pr?.url ?? null
            }))
            const activeProject = ov.projects.find((p) => p.id === ov.projectId) ?? null
            const header = activeProject ? `Board: ${activeProject.name} (${tickets.length} tickets)` : 'No board connected.'
            return {
              content: [{ type: 'text', text: [header, ...tickets.map((t) => `- ${t.key} [${t.stage}${t.pipelineStatus ? ` / ${t.pipelineStatus}` : ''}]: ${t.title}${t.pr ? ` (${t.pr})` : ''}`)].join('\n') }],
              structuredContent: { connected: !!ov.connection, project: activeProject, tickets }
            }
          })
      )
    }

    if (this.deps.runs) {
      const runs = this.deps.runs
      server.registerTool(
        'local_models',
        {
          title: 'List local models',
          description: TOOLS[13].description,
          inputSchema: {}
        },
        (args) =>
          logged('local_models', args, async () => {
            const runners = runs.list().map((r) => {
              const st = runs.statusOf(r.id)
              return { id: r.id, name: r.name, mode: r.mode ?? 'chat', state: st.state, port: r.port, url: st.url ?? null, modelPath: r.modelPath }
            })
            return {
              content: [{ type: 'text', text: runners.map((r) => `- ${r.name} [${r.mode}] (${r.state}, port ${r.port}${r.url ? `, ${r.url}` : ''})`).join('\n') || 'No local runners configured.' }],
              structuredContent: { runners }
            }
          })
      )
    }

    if (this.deps.swatches) {
      const swatches = this.deps.swatches
      server.registerTool(
        'swatch_list',
        {
          title: 'List swatches',
          description: TOOLS[14].description,
          inputSchema: {}
        },
        (args) =>
          logged('swatch_list', args, async () => {
            const list = swatches.list().map((s) => ({
              id: s.id,
              title: s.title,
              format: s.format,
              version: s.version,
              links: swatches.links(s.id)
            }))
            return {
              content: [{ type: 'text', text: list.map((s) => `- ${s.title} (${s.id}, v${s.version}, ${s.format})${s.links[0] ? `: ${s.links[0].url}` : ''}`).join('\n') || 'No swatches published.' }],
              structuredContent: { swatches: list }
            }
          })
      )
    }
    return server
  }

  private async logged(tool: string, args: unknown, fn: () => Promise<ToolResult>, app: string, ua: string): Promise<ToolResult> {
    this.countCall(ua, app)
    const usage = this.deps.usage
    const call = async (): Promise<ToolResult> => {
      const started = Date.now()
      try {
        const out = await fn()
        this.record({ at: started, tool, args, ok: true, durationMs: Date.now() - started, direction: 'in', peer: app })
        usage?.tool(tool, 'mcp', Date.now() - started, true)
        const a = args as { name?: unknown; file?: unknown }
        if (tool === 'skill_use' && typeof a?.name === 'string' && !a.file) usage?.skill(a.name, 'mcp')
        return out
      } catch (err) {
        this.record({ at: started, tool, args, ok: false, durationMs: Date.now() - started, error: errorMessage(err), direction: 'in', peer: app })
        usage?.tool(tool, 'mcp', Date.now() - started, false)
        return { content: [{ type: 'text', text: `Error: ${errorMessage(err)}` }], isError: true }
      }
    }
    return usage ? usage.run({ source: 'mcp' }, call) : call()
  }

  private record(entry: McpCallLog): void {
    this.recent = [entry, ...this.recent].slice(0, 50)
    this.ctx.emit('mcp', this.status())
  }
}

/** The first port from `from` that nothing is listening on (null if none of the next 20 is free). */
function freePort(from: number): Promise<number | null> {
  const tryPort = (p: number) =>
    new Promise<boolean>((resolve) => {
      const s = createNetServer()
      s.once('error', () => resolve(false))
      s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)))
    })
  return (async () => {
    for (let p = from; p < from + 20 && p <= 65535; p++) if (await tryPort(p)) return p
    return null
  })()
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > 4_000_000) {
        reject(new Error('Request too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined)
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}
