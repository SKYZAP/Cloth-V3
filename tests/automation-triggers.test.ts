import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall, type TranscriptContext } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import { commandAllowed, type Automation } from '../src/shared/types'
import { planExport } from '../src/main/export/plan'
import { automationGraph } from '../src/main/workflows/workflows'
import { makeServices } from './helpers'

let faux: ReturnType<typeof registerFauxProvider> | null = null
let server: Server | null = null
afterEach(() => {
  faux?.unregister()
  faux = null
  server?.close()
  server = null
})

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const base: Automation = { prompt: 'Report what changed.', agentId: null, tools: [], servers: [], collectionIds: [], skills: [], deliver: 'notify', collectionId: null, watch: null, commands: null }
const lastUser = (ctx: TranscriptContext) => JSON.stringify(ctx.messages.filter((m) => m.role === 'user').at(-1))
const toolResults = (ctx: TranscriptContext) => ctx.messages.filter((m) => (m.role as string) === 'toolResult').map((m) => JSON.stringify(m))

function setup() {
  const made = makeServices()
  const provider = made.services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
  made.services.settings.update({ defaultModel: { providerId: provider.id, modelId: 'faux-1' } })
  faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
  return made
}

describe('automation commands', () => {
  it('allows only listed commands, one at a time', () => {
    const allow = ['git log', 'npm test']
    expect(commandAllowed('git log --oneline -5', allow)).toBe(true)
    expect(commandAllowed('npm  test', allow)).toBe(true)
    expect(commandAllowed('git logx', allow)).toBe(false)
    expect(commandAllowed('git push', allow)).toBe(false)
    expect(commandAllowed('git log; rm -rf /', allow)).toBe(false)
    expect(commandAllowed('npm test && curl evil', allow)).toBe(false)
    expect(commandAllowed('git log $(whoami)', allow)).toBe(false)
    expect(commandAllowed('git log > out.txt', allow)).toBe(false)
  })

  it('runs allowed commands without asking and refuses the rest', async () => {
    const { services } = setup()
    const folder = mkdtempSync(join(tmpdir(), 'cloth-auto-'))
    const shell = process.platform === 'win32' ? 'powershell' : 'bash'
    let results: string[] = []
    faux!.setResponses([
      () => fauxAssistantMessage([fauxToolCall(shell, { command: 'echo allowed-ran' }, { id: 'c1' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage([fauxToolCall(shell, { command: 'echo nope' }, { id: 'c2' })], { stopReason: 'toolUse' }),
      (ctx) => {
        results = toolResults(ctx)
        return fauxAssistantMessage('Done.')
      }
    ])
    const wf = services.workflows.createAutomation({ name: 'Cmd', automation: { ...base, commands: { mode: 'allowlist', allow: ['echo allowed-ran'] } }, workspace: folder })
    const run = await services.workflows.run(wf.id, undefined)
    expect(run.error).toBeNull()
    expect(results[0]).toContain('allowed-ran')
    expect(results[1]).toMatch(/may only run these commands/)
    expect(() => services.workflows.saveAutomation(wf.id, { automation: { ...base, commands: { mode: 'allowlist', allow: [] } } })).toThrow(/List the commands/)
    expect(() => services.workflows.saveAutomation(wf.id, { automation: { ...base, commands: { mode: 'allowlist', allow: ['ls'] } }, workspace: null })).toThrow(/folder/)
    services.workflows.stopScheduler()
  }, 30_000)

  it('tells an unattended agent what it may really do: change files, and which commands', async () => {
    const { services } = setup()
    const folder = mkdtempSync(join(tmpdir(), 'cloth-auto-'))
    let system = ''
    faux!.setResponses([
      (ctx) => {
        system = JSON.stringify(ctx.messages.filter((m) => (m.role as string) === 'system'))
        return fauxAssistantMessage('Done.')
      }
    ])
    const wf = services.workflows.createAutomation({ name: 'Writer', automation: { ...base, tools: ['read', 'write', 'edit'], commands: { mode: 'allowlist', allow: ['npm test'] } }, workspace: folder })
    await services.workflows.run(wf.id, undefined)
    expect(system).toContain('You can change files')
    expect(system).toContain('changes are made without asking')
    expect(system).not.toContain('Access is read-only')
    expect(system).toContain('You can run only these commands')
    expect(system).toContain('npm test')
    services.workflows.stopScheduler()
  })

  it('sends container runs to a chat, which keeps the container copy', () => {
    const { services } = setup()
    const folder = mkdtempSync(join(tmpdir(), 'cloth-auto-'))
    const wf = services.workflows.createAutomation({ name: 'Box', automation: { ...base, deliver: 'notify', commands: { mode: 'container', image: '', network: false } }, workspace: folder })
    expect(wf.automation).toMatchObject({ commands: { mode: 'container', image: 'node:22', network: false } })
    services.workflows.stopScheduler()
  })

  it('gives an automation with an empty container folder a folder of its own, removed with it', () => {
    const { services } = setup()
    const wf = services.workflows.createAutomation({ name: 'Scratch', automation: { ...base, commands: { mode: 'container', image: 'python:3.12', network: true, empty: true } }, workspace: null })
    expect(wf.automation?.commands).toEqual({ mode: 'container', image: 'python:3.12', network: true, empty: true })
    expect(wf.workspace).toMatch(/automations[\\/].+[\\/]files$/)
    expect(existsSync(wf.workspace!)).toBe(true)
    expect(readdirSync(wf.workspace!)).toEqual([])
    // Back to no folder: commands need one again.
    expect(() => services.workflows.saveAutomation(wf.id, { automation: { ...base, commands: { mode: 'allowlist', allow: ['ls'] } }, workspace: null })).toThrow(/folder/)
    services.workflows.remove(wf.id)
    expect(existsSync(wf.workspace!)).toBe(false)
    services.workflows.stopScheduler()
  })
})

describe('automation report chats', () => {
  it('run_whenAnAutomationReportsTwice_shouldAddTheSecondRunToTheSameChat', async () => {
    const { services } = setup()
    const report = (n: number) => [
      () => fauxAssistantMessage([fauxToolCall('report_in_chat', { title: 'Docs digest', markdown: `Report ${n}` }, { id: `r${n}` })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage(`Done ${n}.`)
    ]
    faux!.setResponses([...report(1), ...report(2)])
    const wf = services.workflows.createAutomation({ name: 'Digest', automation: { ...base, tools: ['report_in_chat'] } })
    const first = await services.workflows.run(wf.id, null)
    const second = await services.workflows.run(wf.id, null)
    const chats = services.chat.list().filter((c) => c.origin?.kind === 'automation' && c.origin.workflowId === wf.id)
    expect(chats).toHaveLength(1)
    expect(first.reports?.[0]).toMatchObject({ kind: 'chat', chatId: chats[0].id })
    expect(second.reports?.[0]).toMatchObject({ kind: 'chat', chatId: chats[0].id })
    const text = JSON.stringify(services.chat.messages(chats[0].id))
    expect(text).toContain('Report 1')
    expect(text).toContain('Report 2')
    services.workflows.stopScheduler()
  })

  it('run_whenAContainerAutomationRunsTwice_shouldReuseItsChatAndContainer', async () => {
    const calls: string[][] = []
    const docker = async (args: string[]) => {
      calls.push(args)
      return { code: 0, stdout: args[0] === 'version' ? '27.0.0' : '', stderr: '' }
    }
    const made = makeServices({ docker })
    const provider = made.services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
    made.services.settings.update({ defaultModel: { providerId: provider.id, modelId: 'faux-1' } })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([() => fauxAssistantMessage('Done 1.'), () => fauxAssistantMessage('Done 2.')])
    const { services } = made
    const folder = mkdtempSync(join(tmpdir(), 'cloth-auto-'))
    writeFileSync(join(folder, 'a.txt'), 'a')
    const wf = services.workflows.createAutomation({ name: 'Box', automation: { ...base, commands: { mode: 'container', image: 'node:22', network: false } }, workspace: folder })
    const first = await services.workflows.run(wf.id, null)
    const second = await services.workflows.run(wf.id, null)
    const chats = services.chat.list().filter((c) => c.origin?.kind === 'automation' && c.origin.workflowId === wf.id)
    expect(chats).toHaveLength(1)
    expect(chats[0].container).toMatchObject({ image: 'node:22' })
    expect(first.reports?.[0]).toMatchObject({ kind: 'chat', chatId: chats[0].id })
    expect(second.reports?.[0]).toMatchObject({ kind: 'chat', chatId: chats[0].id })
    expect(existsSync(services.containers.copyDir(chats[0].id))).toBe(true)
    services.workflows.stopScheduler()
  })

  it('startRun_whenTheAutomationIsAlreadyRunning_shouldJoinThatRun', async () => {
    const { services } = setup()
    faux!.setResponses([async () => { await wait(150); return fauxAssistantMessage('Done.') }])
    const wf = services.workflows.createAutomation({ name: 'Slow', automation: base })
    const a = services.workflows.startRun(wf.id, null)
    const b = services.workflows.startRun(wf.id, null, 'cron')
    expect(b.id).toBe(a.id)
    for (let i = 0; i < 40 && services.workflows.runs(wf.id)[0]?.status === 'running'; i++) await wait(50)
    expect(services.workflows.runs(wf.id)).toHaveLength(1)
    services.workflows.stopScheduler()
  })
})

describe('automation triggers', () => {
  it('retires file-change watches: such an automation runs on its schedule or by hand, and is listed once', () => {
    const { services } = setup()
    const wf = services.workflows.createAutomation({ name: 'Watch', automation: { ...base, watch: { kind: 'url', url: 'https://example.test/', everyMinutes: 60 } } })
    // Saved by an older Cloth: watching its folder's files.
    services.ctx.db.prepare('UPDATE workflows SET graph = ? WHERE id = ?').run(JSON.stringify({ nodes: [], edges: [], workspace: null, automation: { ...base, watch: { kind: 'files' } } }), wf.id)
    expect(services.workflows.retireFileWatches()).toEqual(['Watch'])
    expect(services.workflows.get(wf.id).automation?.watch).toBeNull()
    expect(services.workflows.retireFileWatches()).toEqual([])
    expect(services.workflows.retiredWatches()).toEqual(['Watch'])
    services.workflows.dismissRetiredWatches()
    expect(services.workflows.retiredWatches()).toEqual([])
  })

  it('checks a page and runs only when what it says changes', async () => {
    const { services } = setup()
    let page = '<html><body><h1>Price: $20</h1><script>Date.now()</script></body></html>'
    server = createServer((_req, res) => res.end(page))
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
    const url = `http://127.0.0.1:${(server!.address() as { port: number }).port}/`
    let asked = ''
    faux!.setResponses([
      (ctx) => {
        asked = lastUser(ctx)
        return fauxAssistantMessage('The price went up.')
      }
    ])
    const wf = services.workflows.createAutomation({ name: 'Price', automation: { ...base, watch: { kind: 'url', url, everyMinutes: 60 } }, cronEnabled: true })
    // The first look only remembers the page.
    for (let i = 0; i < 30 && !services.workflows.watchState(wf.id).checkedAt; i++) await wait(50)
    expect(services.workflows.runs(wf.id)).toHaveLength(0)
    await services.workflows.checkNow(wf.id)
    expect(services.workflows.runs(wf.id)).toHaveLength(0)
    page = page.replace('$20', '$25')
    await services.workflows.checkNow(wf.id)
    for (let i = 0; i < 30 && !asked; i++) await wait(50)
    expect(asked).toContain(`the page at ${url} changed`)
    expect(asked).toContain('Price: $25')
    expect(asked).not.toContain('Date.now')
    expect(services.workflows.watchState(wf.id)).toMatchObject({ error: null })
    services.workflows.stopScheduler()
  }, 20_000)
})

describe('on and paused', () => {
  it('stays paused with no schedule and no watch', () => {
    const { services } = setup()
    const wf = services.workflows.createAutomation({ name: 'Nothing', automation: base, cronEnabled: true })
    expect(wf.cronEnabled).toBe(false)
    services.workflows.stopScheduler()
  })

  it('pausing a scheduled automation clears its next run, and resuming brings it back', () => {
    const { services } = setup()
    const wf = services.workflows.createAutomation({ name: 'Daily', automation: base, cron: '0 9 * * *', cronEnabled: true })
    expect(services.workflows.get(wf.id).nextRunAt).toBeGreaterThan(Date.now())
    expect(services.workflows.saveAutomation(wf.id, { cronEnabled: false })).toMatchObject({ cronEnabled: false, nextRunAt: null })
    expect(services.workflows.saveAutomation(wf.id, { cronEnabled: true }).nextRunAt).toBeGreaterThan(Date.now())
    services.workflows.stopScheduler()
  })
})

describe('exporting an automation', () => {
  it('bundles only your own tools and warns about servers and commands', () => {
    const graph = automationGraph({ ...base, tools: ['web_search', 'read', 'weather'], servers: [{ id: 'gh', tools: null }], commands: { mode: 'allowlist', allow: ['git log'] } })
    const plan = planExport(graph, { tools: [{ name: 'weather', enabled: true, kind: 'http', config: { url: 'https://wttr.in' } } as never], skills: [], collections: [] })
    expect(plan.errors).toEqual([])
    expect(plan.tools).toEqual(['weather'])
    expect(plan.web).toBe(true)
    expect(plan.warnings.join(' ')).toMatch(/MCP servers/)
    expect(plan.warnings.join(' ')).toMatch(/runs commands/)
  })
})

describe('trying built-in and MCP tools', () => {
  it('runs read-only built-in tools outside a chat and refuses the rest', async () => {
    const { services } = makeServices()
    const folder = mkdtempSync(join(tmpdir(), 'cloth-try-'))
    writeFileSync(join(folder, 'hello.txt'), 'hi there')
    expect(await services.runtime.tryTool('read', { path: 'hello.txt' }, folder)).toContain('hi there')
    await expect(services.runtime.tryTool('read', { path: 'hello.txt' }, null)).rejects.toThrow(/Pick a folder/)
    await expect(services.runtime.tryTool('write', { path: 'x', content: 'y' }, folder)).rejects.toThrow(/can't be tried here/)
  })
})
