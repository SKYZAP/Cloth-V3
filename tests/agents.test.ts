import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall, type TranscriptContext } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import type { ToolTrace } from '../src/shared/types'
import { openDb } from '../src/main/core/db'
import { plainSecrets } from '../src/main/core/context'
import { createServices } from '../src/main/services'
import { REPO, makeServices } from './helpers'
import { weekDayStarts } from '../src/main/agent/agents'
import { wait } from '@shared/time'

let faux: ReturnType<typeof registerFauxProvider> | null = null
afterEach(() => {
  faux?.unregister()
  faux = null
})

const systemText = (ctx: TranscriptContext) => JSON.stringify(ctx.messages.filter((m) => (m.role as string) === 'system'))

function oldInstall(rows: { id: string; name: string; builtin: string | null; config: object }[]) {
  const dataDir = mkdtempSync(join(tmpdir(), 'cloth-old-'))
  const dbFile = join(dataDir, 'cloth.db')
  const db = openDb(dbFile)
  const insert = db.prepare('INSERT INTO agents (id, name, builtin, config, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)')
  for (const r of rows) insert.run(r.id, r.name, r.builtin, JSON.stringify(r.config))
  db.close()
  return { services: createServices({ dataDir, dbFile, secrets: plainSecrets, emit: () => undefined, sidecarsDir: join(REPO, 'sidecars'), examplesDir: join(REPO, 'resources', 'examples') }) }
}

describe('agents', () => {
  it('starts with three built-in agents, which can be edited but not deleted', () => {
    const { services } = makeServices()
    const list = services.agents.list()
    expect(list.map((a) => a.builtin)).toEqual(['reviewer', 'designer', 'merger', 'researcher'])
    const reviewer = services.agents.builtin('reviewer')
    expect(() => services.agents.remove(reviewer.id)).toThrow(/built in/)
    const edited = services.agents.update(reviewer.id, { name: 'Renamed', instructions: 'Cite files as path:line.', fileAccess: 'write' })
    expect(edited.name).toBe('Code reviewer')
    expect(edited.instructions).toBe('Cite files as path:line.')
    expect(edited.fileAccess).toBe('read')
  })

  it('keeps old Scout and Worker rows out of every list and lookup, moving their instructions to Settings › Helper agents once', () => {
    const { services } = oldInstall([
      { id: 'agt_scout', name: 'Scout', builtin: 'scout', config: { instructions: 'Cite files as path:line.', fileAccess: 'read' } },
      { id: 'agt_worker', name: 'Worker', builtin: 'worker', config: { instructions: 'Keep diffs small.', fileAccess: 'write' } }
    ])
    const list = services.agents.list()
    expect(list.map((a) => a.name)).not.toContain('Scout')
    expect(list.map((a) => a.name)).not.toContain('Worker')
    expect(services.agents.find('agt_scout')).toBeNull()
    expect(services.agents.byName('worker')).toBeNull()
    expect(services.agents.byName('scout')).toBeNull()
    expect(services.ctx.db.prepare("SELECT COUNT(*) AS n FROM agents WHERE builtin IN ('scout', 'worker')").get()).toMatchObject({ n: 2 })
    expect(services.settings.get().subagents.instructions).toBe('Cite files as path:line.')
    services.settings.update({ subagents: { ...services.settings.get().subagents, instructions: '' } })
    services.agents.list()
    expect(services.settings.get().subagents.instructions).toBe('')
  })

  it('has a read-only Researcher and Code reviewer built in', () => {
    const { services } = makeServices()
    expect(services.agents.builtin('researcher')).toMatchObject({ name: 'Researcher', webEnabled: true, knowledgeEnabled: true, fileAccess: 'read', shell: false })
    const reviewer = services.agents.builtin('reviewer')
    expect(reviewer).toMatchObject({ name: 'Code reviewer', fileAccess: 'read', shell: false })
    expect(reviewer.instructions).toContain('never edit files')
    expect(services.agents.update(reviewer.id, { fileAccess: 'write', shell: true })).toMatchObject({ fileAccess: 'read', shell: false })
  })

  it('turns an agent the user already named Researcher into the built-in, keeping its setup', () => {
    const { services } = oldInstall([{ id: 'agt_mine', name: 'researcher', builtin: null, config: { purpose: 'Mine', instructions: 'MY-NOTES', asChat: true, asSubagent: false, fileAccess: 'write' } }])
    const list = services.agents.list()
    expect(list.filter((a) => a.name === 'Researcher')).toHaveLength(1)
    const r = services.agents.builtin('researcher')
    expect(r).toMatchObject({ id: 'agt_mine', name: 'Researcher', instructions: 'MY-NOTES', fileAccess: 'read' })
    expect(r).not.toHaveProperty('asChat')
  })

  it('creates agents from templates with unique names', () => {
    const { services } = makeServices()
    const a = services.agents.create({ template: 'code-tour' })
    expect(a).toMatchObject({ name: 'Code tour guide', codeIntel: true, fileAccess: 'read', builtin: null })
    expect(a.instructions).toContain('Refer to files')
    const b = services.agents.create({ template: 'code-tour' })
    expect(b.name).toBe('Code tour guide 2')
    expect(() => services.agents.update(b.id, { name: 'code tour guide' })).toThrow(/already/)
  })

  it('sets a chat up from an agent and sends its instructions', async () => {
    const { services } = makeServices()
    const provider = services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
    const agent = services.agents.create({ name: 'Reviewer', purpose: 'Reviews code.', instructions: 'AGENT-MARKER: be strict.', webEnabled: true, skillsAlways: ['x'], fileAccess: 'write' })
    const chat = services.chat.create({ model: { providerId: provider.id, modelId: 'faux-1' }, knowledgeEnabled: false, workspace: mkdtempSync(join(tmpdir(), 'cloth-agent-')), fileAccess: 'read' })
    const set = services.chat.useAgent(chat.id, agent.id)
    expect(set).toMatchObject({ agentId: agent.id, webEnabled: true, skillsAlways: ['x'] })
    expect(set.fileAccess).toBe('read')

    const seen: TranscriptContext[] = []
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([(ctx) => (seen.push(ctx), fauxAssistantMessage('ok'))])
    await services.chat.send(chat.id, 'hi')
    for (let i = 0; i < 100 && services.chat.isRunning(chat.id); i++) await wait(10)
    expect(systemText(seen[0])).toContain('AGENT-MARKER')
    expect(systemText(seen[0])).toContain('working as the')
    expect(systemText(seen[0])).not.toContain('- Reviewer: Reviews code.')

    expect(services.chat.useAgent(chat.id, null).agentId).toBeNull()
  })

  it('lets the main agent delegate to a saved agent by name', async () => {
    const env = makeServices()
    const { services } = env
    const root = mkdtempSync(join(tmpdir(), 'cloth-agent-'))
    writeFileSync(join(root, 'notes.txt'), 'hello\n')
    const provider = services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
    services.agents.create({ name: 'Note taker', purpose: 'Summarises notes.', instructions: 'DELEGATE-MARKER', fileAccess: 'read' })
    const chat = services.chat.create({ model: { providerId: provider.id, modelId: 'faux-1' }, workspace: root, fileAccess: 'write', autoApprove: 'edits', subagents: true, knowledgeEnabled: false, skillsEnabled: false, customTools: false })
    let parentSystem = ''
    let childSystem = ''
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([
      (ctx) => {
        parentSystem = systemText(ctx)
        return fauxAssistantMessage([fauxToolCall('task', { description: 'Summarise notes', prompt: 'Read notes.txt and summarise it.', agent: 'note taker' }, { id: 't1' })], { stopReason: 'toolUse' })
      },
      (ctx) => {
        childSystem = systemText(ctx)
        return fauxAssistantMessage('It says hello.')
      },
      fauxAssistantMessage('Done.')
    ])
    await services.chat.send(chat.id, 'summarise my notes')
    for (let i = 0; i < 300 && services.chat.isRunning(chat.id); i++) await wait(10)
    expect(parentSystem).toContain('- Note taker: Summarises notes.')
    expect(childSystem).toContain('DELEGATE-MARKER')
    expect(childSystem).toContain('read-only scout')
    const task = services.chat
      .messages(chat.id)
      .flatMap((m) => m.blocks)
      .filter((b) => b.type === 'tool')
      .map((b) => (b as { trace: ToolTrace }).trace)
      .find((t) => t.id === 't1')!
    expect(task.status).toBe('ok')
    expect(task.subagent).toMatchObject({ agent: 'Note taker', role: 'scout' })
  })

  it('hands design work to the built-in Designer, with its design skills always on', async () => {
    const { services } = makeServices()
    for (const name of ['ui-ux-pro-max', 'frontend-design', 'web-design-guidelines']) await services.skills.create({ name, description: `${name} rules`, body: `${name.toUpperCase()}-BODY` })
    const designer = services.agents.builtin('designer')
    expect(designer).toMatchObject({ name: 'Designer', fileAccess: 'write', skillsAlways: ['ui-ux-pro-max', 'frontend-design', 'web-design-guidelines'] })
    expect(() => services.agents.remove(designer.id)).toThrow(/built in/)

    const root = mkdtempSync(join(tmpdir(), 'cloth-agent-'))
    const provider = services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
    const chat = services.chat.create({ model: { providerId: provider.id, modelId: 'faux-1' }, workspace: root, fileAccess: 'write', autoApprove: 'edits', subagents: true, knowledgeEnabled: false, skillsEnabled: false, customTools: false })
    let parentSystem = ''
    let childSystem = ''
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([
      (ctx) => {
        parentSystem = systemText(ctx)
        return fauxAssistantMessage([fauxToolCall('task', { description: 'Design the page', prompt: 'Build a landing page.', agent: 'Designer' }, { id: 't1' })], { stopReason: 'toolUse' })
      },
      (ctx) => {
        childSystem = systemText(ctx)
        return fauxAssistantMessage('Built it.')
      },
      fauxAssistantMessage('Done.')
    ])
    await services.chat.send(chat.id, 'make me a landing page')
    for (let i = 0; i < 300 && services.chat.isRunning(chat.id); i++) await wait(10)
    expect(parentSystem).toContain('- Designer: Designs and builds UI')
    expect(parentSystem).not.toContain('- Scout:')
    for (const name of ['ui-ux-pro-max', 'frontend-design', 'web-design-guidelines']) {
      expect(childSystem).toContain(`## Skill: ${name} (always on)`)
      expect(childSystem).toContain(`${name.toUpperCase()}-BODY`)
    }
    expect(childSystem).toContain('DESIGN.md')
    const task = services.chat
      .messages(chat.id)
      .flatMap((m) => m.blocks)
      .filter((b) => b.type === 'tool')
      .map((b) => (b as { trace: ToolTrace }).trace)
      .find((t) => t.id === 't1')!
    expect(task.subagent).toMatchObject({ agent: 'Designer', role: 'worker' })
    expect(services.agents.activity()[designer.id]).toMatchObject({ jobs: 1, failed: 0, days: [0, 0, 0, 0, 0, 0, 1], running: 0 })
  })

  it("counts each agent's jobs per day over the last week and knows what runs now", () => {
    const { services, events } = makeServices()
    const ctx = services.ctx
    const [a] = services.agents.list()
    const usage = services.providers.usage
    const now = Date.now()
    usage.agentRun(a.id, 'scout', 10, true)
    usage.agentRun(a.id, 'scout', 10, false)
    const starts = weekDayStarts(now)
    ctx.db.prepare("UPDATE usage_events SET at = ? WHERE rowid = (SELECT MIN(rowid) FROM usage_events WHERE kind = 'agent')").run(starts[4] + 1000)
    usage.agentRun(a.id, 'scout', 10, true)
    ctx.db.prepare("UPDATE usage_events SET at = ? WHERE rowid = (SELECT MAX(rowid) FROM usage_events WHERE kind = 'agent')").run(starts[0] - 1000)
    expect(services.agents.activity(now)[a.id]).toMatchObject({ jobs: 2, failed: 1, days: [0, 0, 0, 0, 1, 0, 1], running: 0 })

    services.agents.jobStarted(a.id, 'Review the diff')
    expect(services.agents.activity(now)[a.id]).toMatchObject({ running: 1, current: 'Review the diff' })
    services.agents.jobEnded(a.id, 'Review the diff', true)
    expect(events.filter((e) => e.channel === 'agents').map((e) => e.payload)).toEqual([
      { type: 'job', agentId: a.id, state: 'start', description: 'Review the diff' },
      { type: 'job', agentId: a.id, state: 'done', description: 'Review the diff' }
    ])
    expect(services.agents.activity(now)[a.id].running).toBe(0)
    expect(services.agents.activity(now)[a.id].current).toBeUndefined()
  })

  it('starts the week at local midnight six days ago', () => {
    const now = new Date(2026, 10, 11, 15, 30).getTime()
    const s = weekDayStarts(now)
    expect(s).toHaveLength(7)
    expect(new Date(s[0])).toEqual(new Date(2026, 10, 5))
    expect(new Date(s[6])).toEqual(new Date(2026, 10, 11))
  })

  it('refuses to delegate to an agent that does not exist', async () => {
    const { services } = makeServices()
    const provider = services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
    services.agents.create({ name: 'Helper' })
    const chat = services.chat.create({ model: { providerId: provider.id, modelId: 'faux-1' }, subagents: true, knowledgeEnabled: false })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([fauxAssistantMessage([fauxToolCall('task', { description: 'x', prompt: 'y', agent: 'Nobody' }, { id: 't1' })], { stopReason: 'toolUse' }), fauxAssistantMessage('ok')])
    await services.chat.send(chat.id, 'go')
    for (let i = 0; i < 300 && services.chat.isRunning(chat.id); i++) await wait(10)
    const task = services.chat
      .messages(chat.id)
      .flatMap((m) => m.blocks)
      .filter((b) => b.type === 'tool')
      .map((b) => (b as { trace: ToolTrace }).trace)
      .find((t) => t.id === 't1')!
    expect(task.status).toBe('error')
    expect(task.result).toMatch(/no agent called "Nobody"/)
  })

  it('runs a saved agent as a flow step, and writes it into the step for an export', async () => {
    const { services } = makeServices()
    const provider = services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
    await services.skills.create({ name: 'keep', description: 'Kept', body: 'x' })
    await services.skills.create({ name: 'drop', description: 'Dropped', body: 'x' })
    const agent = services.agents.create({ name: 'Summariser', purpose: 'Summarises text.', instructions: 'FLOW-AGENT-MARKER', webEnabled: true, skillsOff: ['drop'], model: { providerId: provider.id, modelId: 'faux-1' } })
    let system = ''
    let tools: string[] = []
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([
      (ctx) => {
        system = systemText(ctx)
        tools = (ctx.messages as unknown as { role: string; toolsAdded?: { name: string }[] }[]).filter((m) => m.role === 'system').flatMap((m) => (m.toolsAdded ?? []).map((t) => t.name))
        return fauxAssistantMessage('Short summary.')
      }
    ])
    const wf = services.workflows.create({ name: 'Summarise' })
    services.workflows.save(wf.id, {
      nodes: [
        { id: 't', type: 'trigger', position: { x: 0, y: 0 }, data: { key: 'trigger' } },
        { id: 'a', type: 'agent', position: { x: 1, y: 0 }, data: { key: 'agent', prompt: 'Summarise {{input.text}}', agentId: agent.id, system: 'Keep it short.' } }
      ],
      edges: [{ id: 'e', source: 't', target: 'a' }]
    })
    const run = await services.workflows.run(wf.id, { text: 'hello' })
    expect(run.error).toBeNull()
    expect(system).toContain('FLOW-AGENT-MARKER')
    expect(system).toContain('Keep it short.')
    expect(system).toContain('- keep: Kept')
    expect(system).not.toContain('- drop:')
    expect(tools).toContain('web_search')

    const inlined = await services.workflows.withAgentsInlined(services.workflows.get(wf.id))
    const step = inlined.nodes.find((n) => n.id === 'a')!
    expect(step.data.agentId).toBeUndefined()
    expect(step.data).toMatchObject({ webEnabled: true, skills: ['keep'] })
    expect(String(step.data.system)).toContain('FLOW-AGENT-MARKER')

    services.agents.remove(agent.id)
    const failed = await services.workflows.run(wf.id, { text: 'hello' })
    expect(failed.error).toMatch(/was deleted/)
  })
})
