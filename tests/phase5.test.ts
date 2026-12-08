import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Runner, WorkflowEdge, WorkflowNode } from '@shared/types'
import { executeGraph, WorkflowPausedError } from '../src/main/workflows/engine'
import { confine } from '../src/main/agent/workspace'
import { buildTools, type ToolScope } from '../src/main/agent/tools'
import { gradeDeterministic } from '../src/main/evals'
import { buildCommand } from '../src/main/run/run'
import { ComputerController } from '../src/main/computer/tool'
import { buildXvfbRunArgs, createContainerComputerController } from '../src/main/computer/xvfb'
import { createMultiRepoWorktrees, removeWorkerTree } from '../src/main/agent/worktrees'
import { git } from '../src/main/panel/git'
import type { Input, Point } from '../src/main/computer/input'
import type { ScreenDisplay } from '../src/main/computer/coords'
import { makeServices } from './helpers'

function node(id: string, type: WorkflowNode['type'], data: Record<string, unknown> = {}, x = 0): WorkflowNode {
  return { id, type, position: { x, y: 0 }, data: { key: id, ...data } }
}

function edge(source: string, target: string, sourceHandle?: string, targetHandle?: string): WorkflowEdge {
  return { id: `${source}->${target}`, source, target, ...(sourceHandle ? { sourceHandle } : {}), ...(targetHandle ? { targetHandle } : {}) }
}

describe('Phase 5: Parallel Workflow DAG, Retries, Checkpoints & Approval Pause', () => {
  it('executes independent DAG branches in parallel and retries flaky nodes with backoff', async () => {
    const nodes = [
      node('start', 'trigger', {}, 0),
      node('branchA', 'transform', {}, 100),
      node('branchB', 'transform', { retries: 2, retryDelayMs: 15 }, 100),
      node('join', 'output', {}, 200)
    ]
    const edges = [edge('start', 'branchA'), edge('start', 'branchB'), edge('branchA', 'join'), edge('branchB', 'join')]

    let activeNow = 0
    let maxConcurrent = 0
    let bAttempts = 0

    const res = await executeGraph(
      { nodes, edges },
      { x: 1 },
      async (n) => {
        if (n.id === 'start') return { output: 'go' }
        if (n.id === 'branchA' || n.id === 'branchB') {
          activeNow++
          maxConcurrent = Math.max(maxConcurrent, activeNow)
          await new Promise((r) => setTimeout(r, 40))
          activeNow--
          if (n.id === 'branchB') {
            bAttempts++
            if (bAttempts < 3) throw new Error('transient network error')
            return { output: 'B-ok' }
          }
          return { output: 'A-ok' }
        }
        return { output: 'joined' }
      },
      new AbortController().signal,
      { maxParallel: 4 }
    )

    expect(maxConcurrent).toBe(2)
    expect(bAttempts).toBe(3)
    expect(res.output).toBe('joined')
    expect(res.traces.find((t) => t.nodeId === 'branchB')?.retries).toBe(2)
  })

  it('runs bounded concurrent loops while preserving result order', async () => {
    const nodes = [
      node('loop', 'loop', { mode: 'each', items: '{{input}}', concurrency: 3 }, 0),
      node('work', 'transform', {}, 100),
      node('out', 'output', {}, 200)
    ]
    const edges = [edge('loop', 'work', 'body'), edge('work', 'loop', undefined, 'next'), edge('loop', 'out', 'done')]
    let maxConc = 0
    let cur = 0
    const res = await executeGraph(
      { nodes, edges },
      [1, 2, 3, 4, 5],
      async (n, { prev }) => {
        if (n.id === 'work') {
          cur++
          maxConc = Math.max(maxConc, cur)
          await new Promise((r) => setTimeout(r, (6 - Number(prev)) * 10))
          cur--
          return { output: Number(prev) * 10 }
        }
        return { output: prev }
      },
      new AbortController().signal
    )
    expect(maxConc).toBeGreaterThanOrEqual(2)
    expect(res.output).toEqual([10, 20, 30, 40, 50])
  })

  it('pauses at approval nodes with a saved checkpoint and resumes without re-running earlier nodes', async () => {
    const { services } = makeServices()
    const created = services.workflows.create({ name: 'Approval flow' })
    const wf = services.workflows.save(created.id, {
      nodes: [
        node('t', 'trigger', { webhookSecret: 's3cr3t' }, 0),
        node('prep', 'transform', { code: 'return (input.n || 1) * 5' }, 100),
        node('gate', 'approval', {}, 200),
        node('done', 'transform', { code: 'return `approved:${nodes.prep}`' }, 300)
      ],
      edges: [edge('t', 'prep'), edge('prep', 'gate'), edge('gate', 'done', 'approved')]
    })

    // Webhook secret validation
    expect(() => services.workflows.triggerWebhook(wf.id, { n: 2 }, { secret: 'wrong' })).toThrow(/Invalid webhook secret/)

    // First run pauses cleanly at the approval node
    const paused = await services.workflows.run(wf.id, { n: 7 }, 'manual')
    expect(paused.status).toBe('waiting')
    expect(paused.checkpoint?.waitingNodeId).toBe('gate')
    expect(paused.checkpoint?.results['prep']?.output).toBe(35)

    // Resume with approval decision — finishes without error and keeps upstream prep result
    const resumed = await services.workflows.resumeRun(paused.id, { approved: true, note: 'ship it' })
    expect(resumed.status).toBe('ok')
    expect(resumed.output).toBe('approved:35')
  })

  it('throws WorkflowPausedError directly from executeGraph when onApproval returns pause', async () => {
    const nodes = [node('t', 'trigger'), node('gate', 'approval')]
    const edges = [edge('t', 'gate')]
    await expect(
      executeGraph({ nodes, edges }, 'hi', async () => ({ output: 'ok' }), new AbortController().signal, {
        onApproval: async () => 'pause'
      })
    ).rejects.toBeInstanceOf(WorkflowPausedError)
  })
})

describe('Phase 5: Swarm Blackboard, Bounded Recursion & Multi-Root Workspaces', () => {
  it('supports shared blackboard notes, file ownership claims, and depth-2 recursion cap', async () => {
    const { services } = makeServices()
    const scope0: ToolScope = { collectionIds: [], skillsEnabled: false, workspace: null, sessionId: 'ses_swarm', subagents: true, depth: 0 }
    const scope1: ToolScope = { ...scope0, depth: 1 }
    const scope2: ToolScope = { ...scope0, depth: 2 }

    // Depth 0 & 1 get `task`, depth 2 is strictly a leaf
    const m = { providerId: '', modelId: '' }
    expect(services.runtime.toolset({ model: m, scope: scope0 }).some((t) => t.name === 'task')).toBe(true)
    expect(services.runtime.toolset({ model: m, scope: scope1 }).some((t) => t.name === 'task')).toBe(true)
    expect(services.runtime.toolset({ model: m, scope: scope2 }).some((t) => t.name === 'task')).toBe(false)

    // Blackboard write, claim conflict detection, and read
    const toolsA = buildTools({ rag: services.rag, skills: services.skills, web: services.web, custom: services.custom, blackboard: services.runtime.blackboard }, { ...scope1, agentId: 'worker-a' })
    const toolsB = buildTools({ rag: services.rag, skills: services.skills, web: services.web, custom: services.custom, blackboard: services.runtime.blackboard }, { ...scope1, agentId: 'worker-b' })
    const writeA = toolsA.find((t) => t.name === 'blackboard_write')!
    const writeB = toolsB.find((t) => t.name === 'blackboard_write')!
    const readB = toolsB.find((t) => t.name === 'blackboard_read')!

    await writeA.execute('1', { key: 'api-contract', value: 'POST /v2/orders returns { id }', claim_file: 'src/orders.ts', tags: ['api'] })
    const conflict = await writeB.execute('2', { claim_file: 'src/orders.ts' })
    expect(JSON.stringify(conflict.content)).toContain('already claimed by worker-a')
    const seen = await readB.execute('3', { tag: 'api' })
    expect(JSON.stringify(seen.content)).toContain('POST /v2/orders')
  })

  it('allows multi-root read-only access via extraRoots while blocking writes and external paths', async () => {
    const primary = mkdtempSync(join(tmpdir(), 'cloth-ws1-'))
    const secondary = mkdtempSync(join(tmpdir(), 'cloth-ws2-'))
    const outside = mkdtempSync(join(tmpdir(), 'cloth-ws3-'))
    try {
      const f2 = join(secondary, 'shared.ts')
      const f3 = join(outside, 'secret.txt')
      writeFileSync(f2, 'export const shared = 42')
      writeFileSync(f3, 'nope')

      // Allowed for read with extraRoots
      const resolved = await confine(primary, f2, { read: true, extraRoots: [secondary] })
      expect(resolved.toLowerCase()).toContain('shared.ts')
      // Blocked for write even with extraRoots
      await expect(confine(primary, f2, { read: false, extraRoots: [secondary] })).rejects.toThrow(/outside the workspace/)
      // Blocked for unrelated directory
      await expect(confine(primary, f3, { read: true, extraRoots: [secondary] })).rejects.toThrow(/outside the workspace/)
    } finally {
      rmSync(primary, { recursive: true, force: true })
      rmSync(secondary, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })
})

describe('Phase 5: Scoped Memory Hierarchy & FTS5 Cross-Chat Session Search', () => {
  it('saves, deduplicates, recalls scoped memories and distills explicit directives', () => {
    const { services } = makeServices()
    const m1 = services.memories.save({ scope: 'global', scopeId: 'global', content: 'Prefer TypeScript strict mode', tags: ['ts'] })
    const m1dup = services.memories.save({ scope: 'global', scopeId: 'global', content: 'Prefer TypeScript strict mode', tags: ['ts', 'style'] })
    expect(m1dup.id).toBe(m1.id)
    services.memories.save({ scope: 'repo', scopeId: '/work/app', content: 'Run vitest with BypassSandbox on Windows', tags: ['test'] })

    const hits = services.memories.search({
      query: 'vitest Windows',
      scopes: [
        { scope: 'global', scopeId: 'global' },
        { scope: 'repo', scopeId: '/work/app' }
      ]
    })
    expect(hits[0]?.content).toContain('vitest')

    const distilled = services.memories.distillFromMessages(
      'ses_1',
      [{ role: 'user', content: 'Please always format dates in ISO-8601 UTC format.', timestamp: Date.now() }],
      { scope: 'global', scopeId: 'global' }
    )
    expect(distilled.length).toBe(1)
    expect(distilled[0].content.toLowerCase()).toContain('iso-8601')
  })

  it('does not auto-distill meta-commands like "remember all these key details" or turns where memory_save already ran', () => {
    const { services } = makeServices()
    const now = Date.now()

    // 1. Exact user repro: user asks to remember prior chat details, assistant invokes memory_save.
    const withToolSave = services.memories.distillFromMessages(
      'ses_game',
      [
        { role: 'user', content: 'remember all these key details in memory', timestamp: now },
        {
          role: 'assistant',
          content: [{ type: 'toolCall', id: 'tc1', name: 'memory_save', arguments: { scope: 'global', content: 'The First Descendant patch notes...' } }],
          api: 'openai-completions',
          provider: 'p',
          model: 'm',
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason: 'toolUse',
          timestamp: now + 1
        },
        {
          role: 'toolResult',
          toolCallId: 'tc1',
          toolName: 'memory_save',
          content: [{ type: 'text', text: 'Saved [global] memory' }],
          isError: false,
          timestamp: now + 2
        }
      ],
      { scope: 'global', scopeId: 'global' }
    )
    expect(withToolSave).toHaveLength(0)

    // 2. Meta/anaphoric commands without self-contained facts must never be auto-distilled even without tool calls.
    for (const prompt of [
      'remember all these key details in memory',
      'please remember this for later chats',
      'remember what we just discussed above',
      'remember the above summary in memory',
      'always remember those details please'
    ]) {
      const res = services.memories.distillFromMessages(
        'ses_meta',
        [{ role: 'user', content: prompt, timestamp: now }],
        { scope: 'global', scopeId: 'global' }
      )
      expect(res, `should skip meta-command: "${prompt}"`).toHaveLength(0)
    }

    // 3. Only inspects the latest user turn (so earlier deleted memories are not re-distilled on follow-up turns).
    const laterTurn = services.memories.distillFromMessages(
      'ses_later',
      [
        { role: 'user', content: 'Always use tabs instead of spaces in Go files.', timestamp: now },
        {
          role: 'assistant',
          content: [{ type: 'text', text: 'Got it.' }],
          api: 'openai-completions',
          provider: 'p',
          model: 'm',
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason: 'stop',
          timestamp: now + 1
        },
        { role: 'user', content: 'Thanks, now explain channels.', timestamp: now + 2 }
      ],
      { scope: 'global', scopeId: 'global' }
    )
    expect(laterTurn).toHaveLength(0)

    // 4. Genuine self-contained "remember that ..." directives still work when memory_save was NOT called.
    const concrete = services.memories.distillFromMessages(
      'ses_real',
      [{ role: 'user', content: 'Remember that our staging API runs on port 4040.', timestamp: now }],
      { scope: 'global', scopeId: 'global' }
    )
    expect(concrete).toHaveLength(1)
    expect(concrete[0].content).toContain('4040')
  })

  it('indexes and searches past chat transcripts via FTS5 session_search', () => {
    const { services } = makeServices()
    services.sessionSearch.indexSession('ses_old', 'Kubernetes ingress fix', [
      { role: 'user', content: 'Our nginx ingress returns 502 bad gateway on websocket upgrades', timestamp: 1 },
      { role: 'assistant', content: [{ type: 'text', text: 'Set proxy-read-timeout and Connection Upgrade headers.' }], api: 'openai-completions', provider: 'p', model: 'm', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'stop', timestamp: 2 }
    ])
    const hits = services.sessionSearch.search('websocket 502 gateway', { excludeSessionId: 'ses_cur' })
    expect(hits).toHaveLength(1)
    expect(hits[0].sessionId).toBe('ses_old')
    expect(hits[0].title).toBe('Kubernetes ingress fix')
  })
})

describe('Phase 5: Evals, Sandboxed run_script & Local Runner Speculative Decoding', () => {
  it('grades deterministic eval assertions cleanly', () => {
    const pass = gradeDeterministic('{"status":"ok","count":3}', { id: 'c1', prompt: 'p', contains: ['status'], notContains: ['error'], jsonValid: true, regex: '"count":\\s*\\d+' })
    expect(pass.passed).toBe(true)
    expect(pass.score).toBe(1)

    const fail = gradeDeterministic('error: nope', { id: 'c2', prompt: 'p', contains: ['ok'], notContains: ['error'], jsonValid: true })
    expect(fail.passed).toBe(false)
    expect(fail.failures.length).toBe(3)
  })

  it('executes sandboxed run_script with cloth SDK and blocks process/require access', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-script-'))
    try {
      writeFileSync(join(dir, 'data.json'), JSON.stringify({ items: [10, 20, 30] }))
      const { services } = makeServices()
      const scope: ToolScope = { collectionIds: [], skillsEnabled: false, customTools: true, workspace: dir, sessionId: 's1' }
      const tools = buildTools({ rag: services.rag, skills: services.skills, web: services.web, custom: services.custom }, scope)
      const rs = tools.find((t) => t.name === 'run_script')!

      const out = await rs.execute('c1', {
        code: `
          const raw = await cloth.readFile('data.json');
          const sum = JSON.parse(raw).items.reduce((a, b) => a + b, 0);
          cloth.log('computed', sum);
          return { sum, hasProcess: typeof process !== 'undefined', hasRequire: typeof require !== 'undefined' };
        `
      })
      const txt = out.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')
      expect(txt).toContain('"sum": 60')
      expect(txt).toContain('"hasProcess": false')
      expect(txt).toContain('"hasRequire": false')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('emits speculative decoding flags (-md / --spec-draft-n-max) in buildCommand', () => {
    const runner: Runner = {
      id: 'r_spec',
      name: 'Speculative',
      builtin: null,
      serverPath: 'llama-server',
      modelPath: '/models/main.gguf',
      mmprojPath: null,
      alias: 'main',
      port: 8091,
      contextSize: 8192,
      gpuLayers: -1,
      flashAttention: true,
      sampling: {},
      device: null,
      extraArgs: '',
      useInChats: true,
      reasoning: 'default',
      draftModelPath: '/models/draft-0.5b.gguf',
      draftMax: 8,
      idleMinutes: 10,
      source: null,
      createdAt: 0,
      updatedAt: 0
    }
    const cmd = buildCommand(runner, '/bin/llama-server')
    expect(cmd.args).toContain('-md')
    expect(cmd.args).toContain('/models/draft-0.5b.gguf')
    expect(cmd.args).toContain('--spec-draft-n-max')
    expect(cmd.args).toContain('8')
  })
})

describe('Phase 5: Batched & UI-Grounded Computer Use', () => {
  it('supports ui_tree inspection, grounded element clicking, and multi-action batch with a single screenshot', async () => {
    const calls: string[] = []
    let captures = 0
    let cursor: Point = { x: 10, y: 10 }
    const input: Input = {
      move: async (x, y) => {
        cursor = { x, y }
        calls.push(`move:${x},${y}`)
      },
      down: async () => {},
      up: async () => {},
      click: async (btn, count) => {
        calls.push(`click:${btn}:${count}`)
      },
      drag: async () => {},
      scroll: async () => {},
      typeText: async (text) => {
        calls.push(`type:${text}`)
      },
      key: async (k) => {
        calls.push(`key:${k}`)
      },
      holdKey: async () => {},
      cursor: async () => ({ ...cursor }),
      releaseAll: async () => {}
    }
    const display: ScreenDisplay = {
      id: 1,
      primary: true,
      bounds: { x: 0, y: 0, width: 1000, height: 600 },
      scaleFactor: 1,
      os: { x: 0, y: 0, width: 1000, height: 600 },
      pixels: { width: 1000, height: 600 },
      shot: { width: 1000, height: 600 }
    }
    const controller = new ComputerController({
      platform: 'win32',
      input: async () => input,
      displays: () => [display],
      capture: async () => {
        captures++
        return { data: 'AAAA', mimeType: 'image/png', width: 1000, height: 600, thumbnail: 'data:image/jpeg;base64,AA' }
      },
      zoom: async () => ({ data: 'AAAA', mimeType: 'image/png', width: 200, height: 200, thumbnail: '' }),
      uiTree: async (_d, q) =>
        [
          { name: 'Search box', role: 'Edit', rect: [100, 50, 300, 90] as [number, number, number, number], center: [200, 70] as [number, number] },
          { name: 'Submit', role: 'Button', rect: [320, 50, 400, 90] as [number, number, number, number], center: [360, 70] as [number, number] }
        ].filter((e) => !q || e.name.toLowerCase().includes(q.toLowerCase())),
      host: {
        permissions: async () => null,
        begin: async () => {},
        end: () => {},
        clothWindowAt: () => false,
        clothFocused: () => false,
        stopKeys: () => 'Ctrl+Alt+Esc'
      },
      sleep: async () => {}
    })

    const tool = controller.tool({
      owner: 'chat1',
      consent: { granted: () => true, ask: async () => true }
    })

    // 1. ui_tree inspection
    const tree = await tool.execute('t1', { action: 'ui_tree', text: 'Submit' })
    const treeText = tree.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')
    expect(treeText).toContain('[Button] "Submit" center=[360, 70]')
    expect(captures).toBe(0)

    // 2. Grounded element click
    await tool.execute('t2', { action: 'left_click', element: 'Submit' })
    expect(calls).toContain('move:360,70')
    expect(captures).toBe(1)

    // 3. Batch of 3 actions takes ONLY 1 additional screenshot!
    calls.length = 0
    const batched = await tool.execute('t3', {
      action: 'batch',
      actions: [
        { action: 'left_click', element: 'Search box' },
        { action: 'type', text: 'hello' },
        { action: 'key', text: 'Return' }
      ]
    })
    expect(calls).toEqual(['move:200,70', 'click:left:1', 'type:hello', 'key:Return'])
    expect(captures).toBe(2)
    expect(JSON.stringify(batched.content)).toContain('Ran 3 batched actions')
  })

  it('builds localhost-only Docker Xvfb/noVNC args and executes containerized xdotool/scrot computer actions', async () => {
    const { args, novncUrl } = buildXvfbRunArgs({ containerName: 'cloth-gui-test', vncPort: 6088, width: 1280, height: 720 })
    expect(args).toContain('127.0.0.1:6088:6080')
    expect(novncUrl).toContain('http://127.0.0.1:6088/vnc.html')

    const executed: string[] = []
    const { controller } = createContainerComputerController({
      containerName: 'cloth-gui-test',
      exec: async (cmdArgs) => {
        const sh = cmdArgs[cmdArgs.length - 1]
        executed.push(sh)
        return { code: 0, stdout: sh.includes('base64') ? 'AAAA' : '', stderr: '' }
      }
    })
    const tool = controller.tool({ owner: 'auto1', consent: { granted: () => true, ask: async () => true } })
    const out = await tool.execute('c1', { action: 'left_click', coordinate: [400, 300] })
    expect(executed.some((c) => c.includes('xdotool mousemove 400 300'))).toBe(true)
    expect(executed.some((c) => c.includes('xdotool click'))).toBe(true)
    expect(executed.some((c) => c.includes('scrot'))).toBe(true)
    expect(out.content.some((c) => c.type === 'image')).toBe(true)
  })
})

describe('Phase 5+: HTTP Webhooks, Sub-Workflows & Multi-Repo Worktrees', () => {
  it('triggers workflows via POST /hooks/:id with secret verification and executes subworkflow composition', async () => {
    const port = 18000 + Math.floor(Math.random() * 1000)
    const { services } = makeServices()
    services.settings.update({ mcpPort: port, mcpEnabled: true })
    await services.mcp.restart()
    try {
      const child = services.workflows.save(services.workflows.create({ name: 'Child double' }).id, {
        nodes: [node('t', 'trigger', {}, 0), node('dbl', 'transform', { code: 'return Number(input.val || 0) * 2' }, 100)],
        edges: [edge('t', 'dbl')]
      })
      const parent = services.workflows.save(services.workflows.create({ name: 'Parent webhook' }).id, {
        nodes: [
          node('t', 'trigger', { webhookSecret: 'hook-key' }, 0),
          node('sub', 'subworkflow', { workflowId: child.id }, 100),
          node('out', 'transform', { code: 'return prev + 1' }, 200)
        ],
        edges: [edge('t', 'sub'), edge('sub', 'out')]
      })

      // Direct subworkflow composition run
      const run = await services.workflows.run(parent.id, { val: 10 }, 'manual')
      expect(run.status).toBe('ok')
      expect(run.output).toBe(21)

      // HTTP webhook endpoint rejects missing/wrong secret with 401 and accepts valid secret with 202
      const bad = await fetch(`http://127.0.0.1:${port}/hooks/${parent.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-webhook-secret': 'wrong' },
        body: JSON.stringify({ val: 5 })
      })
      expect(bad.status).toBe(401)

      const good = await fetch(`http://127.0.0.1:${port}/hooks/${parent.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-webhook-secret': 'hook-key' },
        body: JSON.stringify({ val: 5 })
      })
      expect(good.status).toBe(202)
      const json = (await good.json()) as { ok: boolean; runId: string }
      expect(json.ok).toBe(true)
      expect(json.runId).toMatch(/^wfr_/)
    } finally {
      await services.mcp.stop()
    }
  })

  it('creates coordinated multi-repo worktrees across multiple git repositories', async () => {
    const r1 = mkdtempSync(join(tmpdir(), 'cloth-mr1-'))
    const r2 = mkdtempSync(join(tmpdir(), 'cloth-mr2-'))
    try {
      for (const r of [r1, r2]) {
        await git(r, ['init'])
        await git(r, ['config', 'user.email', 'test@cloth.local'])
        await git(r, ['config', 'user.name', 'Test'])
        writeFileSync(join(r, 'README.md'), 'hello\n')
        await git(r, ['add', '.'])
        await git(r, ['commit', '-m', 'init'])
      }
      const group = await createMultiRepoWorktrees([r1, r2], '.cloth-wt', { slug: 'billing', label: 'v2', id: 'mr1' })
      expect(group.failed).toHaveLength(0)
      expect(group.trees).toHaveLength(2)
      expect(group.trees[0].branch).toContain('cloth/billing')
      expect(group.trees[1].branch).toContain('cloth/billing')
      for (const t of group.trees) await removeWorkerTree(t, true)
    } finally {
      rmSync(r1, { recursive: true, force: true })
      rmSync(r2, { recursive: true, force: true })
    }
  })
})
