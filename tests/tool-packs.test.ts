import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { fauxAssistantMessage, fauxToolCall, getCurrentTools, type TranscriptContext } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import { toolPackReport, newChatScope } from '../src/main/agent/pack-report'
import { BUILTIN_NAMES, type ToolScope } from '../src/main/agent/tools'
import { BUILTIN_SKILLS, seedBuiltinSkills } from '../src/main/skills/builtin'
import { packOf, packOn, packsAskedFor, TOOL_PACKS } from '../src/shared/tool-packs'
import { makeServices, until } from './helpers'

const NO_MODEL = { providerId: '', modelId: '' }

function repo(): string {
  const folder = mkdtempSync(join(tmpdir(), 'cloth-packs-'))
  writeFileSync(join(folder, 'a.ts'), 'export function hello(name: string) { return name }\n')
  execFileSync('git', ['init', '-q'], { cwd: folder })
  return folder
}

type Services = ReturnType<typeof makeServices>['services']
const offered = (s: Services, scope: ToolScope) => (JSON.parse(s.runtime.toolDefinitions(scope)) as { name: string }[]).map((t) => t.name)
const usable = (s: Services, scope: ToolScope) => s.runtime.toolset({ model: NO_MODEL, scope }).map((t) => t.name)
const chatScope = (s: Services, extra: Partial<ToolScope> = {}): ToolScope => ({ ...newChatScope(s), sessionId: `ses_${Math.random()}`, packs: undefined, workspace: repo(), ...extra })

describe('tool packs', () => {
  it('puts every built-in tool in exactly one pack', () => {
    const listed = TOOL_PACKS.flatMap((p) => p.tools)
    expect(new Set(listed).size).toBe(listed.length)
    expect(BUILTIN_NAMES.filter((n) => !packOf(n))).toEqual([])
  })

  it('keeps 3D and audio off until settings turn them on, and the rest on until settings turn them off', () => {
    expect(TOOL_PACKS.filter((p) => !packOn({ toolPacks: {} }, p.id)).map((p) => p.id)).toEqual(['3d', 'audio'])
    expect(packOn({ toolPacks: { '3d': true } }, '3d')).toBe(true)
    expect(packOn({ toolPacks: { web: false, core: false } }, 'web')).toBe(false)
    expect(packOn({ toolPacks: { core: false } }, 'core')).toBe(true)
  })

  it('knows which packs a message asks for', () => {
    expect([...packsAskedFor('Fix the typo in the header')]).toEqual([])
    expect([...packsAskedFor('Read https://example.com/docs first')]).toEqual(['web'])
    expect([...packsAskedFor('Open http://localhost:3000')]).toEqual([])
    expect([...packsAskedFor('Call publish_swatch')]).toEqual(['pages'])
  })

  it('counts only the tools a chat is sent, not every tool it could load', () => {
    const { services: s } = makeServices()
    const tool = (name: string) => ({ name, description: 'x'.repeat(4000), parameters: {} })
    const sent = (names: string[]) => s.runtime.sentSize(chatScope(s), [{ role: 'system', content: [], toolsAdded: names.map(tool), timestamp: 1 }, { role: 'user', content: [{ type: 'text', text: 'Fix the typo' }], timestamp: 2 }] as never)
    expect(sent(['read', 'publish_swatch', 'web_search'])).toBe(sent(['read']))
    expect(sent(['read', 'grep'])).toBeGreaterThan(sent(['read']))
  })

  it('offers a new chat the core tools and leaves out what is switched off', () => {
    const { services: s } = makeServices()
    const scope = chatScope(s, { webEnabled: true })
    expect(offered(s, scope)).toEqual(expect.arrayContaining(['read', 'edit', 'grep', 'ask_user', 'skill_use', 'load_tools']))
    expect(offered(s, scope).filter((n) => packOf(n) !== 'core')).toEqual([])
    expect(usable(s, scope)).toContain('web_search')
    expect(usable(s, scope)).not.toContain('sculta_eval')
    s.settings.update({ toolPacks: { '3d': true, web: false } })
    expect(usable(s, scope)).toContain('sculta_eval')
    expect(usable(s, scope)).not.toContain('web_search')
    expect(offered(s, scope)).not.toContain('sculta_eval')
  })

  it('loads a pack on request, explains it, and says when one is switched off', async () => {
    const { services: s } = makeServices()
    const scope = chatScope(s, { webEnabled: true })
    const load = s.runtime.toolset({ model: NO_MODEL, scope }).find((t) => t.name === 'load_tools')!
    const out = JSON.stringify((await load.execute('1', { packs: ['web', '3d', 'nope'] })).content)
    expect(out).toContain('web_search')
    expect(out).toContain('cite web results')
    expect(out).toContain('3d is switched off')
    expect(out).toContain('There is no pack')
    expect(offered(s, scope)).toEqual(expect.arrayContaining(['web_search', 'web_fetch']))
    expect(offered(s, scope)).not.toContain('publish_swatch')
  })

  it('always gives Plan, Build and /openspec their tools, even with the pack switched off', () => {
    const { services: s } = makeServices()
    s.settings.update({ toolPacks: { plans: false } })
    expect(offered(s, chatScope(s))).not.toContain('task')
    expect(offered(s, chatScope(s, { permissions: () => 'plan' }))).toContain('present_plan')
    for (const stage of ['grill', 'tickets', 'build', 'review'] as const)
      expect(offered(s, chatScope(s, { workflow: () => ({ kind: 'spec-ship', stage, slug: null, squadId: 'sq' }) }))).toEqual(expect.arrayContaining(['finish_stage', 'task', 'todo_write']))
    expect(offered(s, chatScope(s, { openspec: () => ({ step: 'propose', change: null, waitAfterPropose: false, startedAt: 0 }) }))).toEqual(expect.arrayContaining(['openspec', 'openspec_step', 'task']))
  })

  it('keeps giving automations, flows and agents the tools they name', async () => {
    const { services: s } = makeServices()
    const headless = chatScope(s, { sessionId: undefined })
    expect(offered(s, headless)).toEqual(expect.arrayContaining(['code_search', 'run_script']))
    expect(offered(s, headless)).not.toContain('load_tools')
    expect(offered(s, headless)).not.toContain('polyhaven_search')
    expect(offered(s, { ...headless, onlyTools: ['polyhaven_search', 'read'] }).sort()).toEqual(['polyhaven_search', 'read'])
    const agent = chatScope(s)
    await s.runtime.systemPrompt(agent, 'Make the models with sculta_eval and look things up with session_search.')
    expect(offered(s, agent)).toEqual(expect.arrayContaining(['sculta_eval', 'session_search']))
  })
})

describe('packs in a running chat', () => {
  let faux: ReturnType<typeof registerFauxProvider> | undefined
  afterEach(() => faux?.unregister())

  it('shows the model only loaded packs, runs a tool called before its pack, and keeps the pack loaded', async () => {
    const { services: s } = makeServices()
    const p = s.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1' })
    const chat = s.chat.create({ model: { providerId: p.id, modelId: 'm' } })
    const seen: string[][] = []
    const look = (ctx: TranscriptContext) => seen.push(getCurrentTools(ctx.messages).map((t) => t.name))
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([
      (ctx) => (look(ctx), fauxAssistantMessage([fauxToolCall('todo_write', { todos: [{ content: 'One', status: 'pending' }] }, { id: 't' })], { stopReason: 'toolUse' })),
      (ctx) => (look(ctx), fauxAssistantMessage([fauxToolCall('load_tools', { packs: ['pages'] }, { id: 'l' })], { stopReason: 'toolUse' })),
      (ctx) => (look(ctx), fauxAssistantMessage('Done.')),
      (ctx) => (look(ctx), fauxAssistantMessage('Again.'))
    ])
    await s.chat.send(chat.id, 'Hello')
    await until(() => !s.chat.isRunning(chat.id))
    await s.chat.send(chat.id, 'And now?')
    await until(() => !s.chat.isRunning(chat.id))
    expect(seen).toHaveLength(4)
    expect(seen[0]).toContain('load_tools')
    expect(seen[0]).not.toContain('todo_write')
    expect(seen[1]).toContain('todo_write')
    expect(seen[1]).not.toContain('publish_swatch')
    expect(seen[2]).toContain('publish_swatch')
    expect(seen[3]).toEqual(expect.arrayContaining(['todo_write', 'publish_swatch']))
    const call = s.chat.messages(chat.id).flatMap((m) => m.blocks).find((b) => b.type === 'tool' && b.trace.id === 't')
    expect(call?.type === 'tool' && call.trace.status).toBe('ok')
  })
})

describe('what a new chat costs', () => {
  it('starts under 5,000 tokens with a folder open, where every tool at once took over 17,000', async () => {
    const { services: s } = makeServices()
    await seedBuiltinSkills(s.skills, s.ctx.kv, BUILTIN_SKILLS)
    s.settings.update({ defaultWorkspace: repo() })
    const report = await toolPackReport(s)
    const all = report.packs.reduce((n, p) => n + p.tokens, 0)
    const start = report.start.tools + report.start.instructions
    process.stdout.write(`new chat: ${start} tokens (tools ${report.start.tools}, instructions ${report.start.instructions}); every pack ${all}: ${report.packs.map((p) => `${p.id} ${p.tokens}`).join(', ')}\n`)
    expect(report.start.folder).toBeTruthy()
    expect(all).toBeGreaterThan(17_000)
    expect(start).toBeLessThan(5_000)
    expect(report.packs.every((p) => p.tokens > 0)).toBe(true)
    const chat = s.chat.create({})
    const usage = await s.chat.contextUsage(chat.id)
    expect(Math.abs(usage.tokens - start)).toBeLessThan(250)
  })
})
