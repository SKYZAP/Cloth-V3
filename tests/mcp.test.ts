import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { makeServices } from './helpers'

const PORT = 17000 + Math.floor(Math.random() * 1000)
const { services } = makeServices()

async function connect(token?: string) {
  const client = new Client({ name: 'cloth-test', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORT}/mcp`), {
    requestInit: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined
  })
  await client.connect(transport)
  return client
}

describe('MCP server', () => {
  beforeAll(async () => {
    services.settings.update({ mcpPort: PORT, mcpEnabled: true })
    await services.mcp.restart()
    const col = services.rag.createCollection({ name: 'docs', embedding: null })
    await services.rag.ingestText(col.id, 'Cron', '# Cron\n\nCron expressions schedule workflows. Five fields: minute hour day month weekday.')
    await services.skills.create({ name: 'cron-helper', description: 'Explain cron expressions', body: 'Use croner syntax.' })
  })
  afterAll(() => services.mcp.stop())

  it('lists the expected tools', async () => {
    const client = await connect()
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual([
      'agent_history',
      'board_overview',
      'code_search',
      'create_agent',
      'edit_agent',
      'list_agents',
      'local_models',
      'rag_collections',
      'rag_index',
      'rag_search',
      'rollback_agent',
      'skill_create',
      'skill_list',
      'skill_use',
      'swatch_list',
      'tool_create',
      'web_search',
      'workflow_list',
      'workflow_run'
    ])
    await client.close()
  })

  it('creates, edits, versions and rolls back agents, recording which app did it', async () => {
    const client = await connect()
    const made = await client.callTool({ name: 'create_agent', arguments: { name: 'Docs writer', purpose: 'Writes docs.', instructions: 'Write plainly.', note: 'first draft' } })
    expect(made.isError).toBeFalsy()
    const dup = await client.callTool({ name: 'create_agent', arguments: { name: 'docs writer' } })
    expect(dup.isError).toBe(true)

    const edit = await client.callTool({ name: 'edit_agent', arguments: { agent: 'Docs writer', instructions: 'Write plainly, with examples.', shell: true, note: 'needs examples' } })
    expect(edit.isError).toBeFalsy()
    expect((edit.structuredContent as { changes: string[] }).changes).toEqual(['instructions', 'shell'])
    const same = await client.callTool({ name: 'edit_agent', arguments: { agent: 'Docs writer', shell: true } })
    expect(JSON.stringify(same.content)).toContain('nothing changed')

    const full = await client.callTool({ name: 'list_agents', arguments: { agent: 'Docs writer' } })
    expect((full.structuredContent as { agent: { instructions: string; version: number } }).agent).toMatchObject({ instructions: 'Write plainly, with examples.', version: 2 })

    const history = await client.callTool({ name: 'agent_history', arguments: { agent: 'Docs writer' } })
    const versions = (history.structuredContent as { versions: { version: number; action: string; source: string; by: string; note: string; changes: string[] }[] }).versions
    expect(versions.map((v) => [v.version, v.action, v.source, v.by])).toEqual([
      [2, 'edited', 'mcp', 'cloth-test'],
      [1, 'created', 'mcp', 'cloth-test']
    ])
    expect(versions[0].note).toBe('needs examples')
    const v2 = await client.callTool({ name: 'agent_history', arguments: { agent: 'Docs writer', version: 2 } })
    expect((v2.structuredContent as { before: Record<string, unknown> }).before).toEqual({ instructions: 'Write plainly.', shell: false })

    const back = await client.callTool({ name: 'rollback_agent', arguments: { agent: 'Docs writer', version: 1 } })
    expect(back.isError).toBeFalsy()
    const a = services.agents.byName('Docs writer')!
    expect(a).toMatchObject({ instructions: 'Write plainly.', shell: false })
    expect(services.agents.history(a.id)[0]).toMatchObject({ version: 3, action: 'rolled back', note: 'Rolled back to version 1', changes: ['instructions', 'shell'] })
    // Already there: refused rather than recorded twice.
    expect((await client.callTool({ name: 'rollback_agent', arguments: { agent: a.id, version: 1 } })).isError).toBe(true)

    // Deleted in Cloth, restored through MCP under its old id.
    services.agents.remove(a.id)
    const listed = await client.callTool({ name: 'list_agents', arguments: { includeDeleted: true } })
    expect((listed.structuredContent as { deleted: { id: string }[] }).deleted.map((d) => d.id)).toContain(a.id)
    const restored = await client.callTool({ name: 'rollback_agent', arguments: { agent: a.id, version: 2 } })
    expect(restored.isError).toBeFalsy()
    expect(services.agents.get(a.id)).toMatchObject({ name: 'Docs writer', shell: true })
    expect(services.agents.history(a.id).slice(0, 2).map((v) => v.action)).toEqual(['restored', 'deleted'])
    await client.close()
  })

  it('serves skills and search results', async () => {
    const client = await connect()
    const list = await client.callTool({ name: 'skill_list', arguments: {} })
    expect(JSON.stringify(list.content)).toContain('cron-helper')
    const use = await client.callTool({ name: 'skill_use', arguments: { name: 'cron-helper' } })
    expect(JSON.stringify(use.content)).toContain('Use croner syntax.')
    const search = await client.callTool({ name: 'rag_search', arguments: { query: 'cron fields', collections: ['docs'] } })
    expect(JSON.stringify(search.structuredContent)).toContain('Cron')
    const bad = await client.callTool({ name: 'skill_use', arguments: { name: 'nope' } })
    expect(bad.isError).toBe(true)
    expect(services.mcp.status().recent.length).toBeGreaterThanOrEqual(4)
    // Calls are put down to the app that introduced itself in the handshake.
    expect(services.mcp.status().recent[0]).toMatchObject({ direction: 'in', peer: 'cloth-test' })
    expect(services.mcp.status().apps.find((a) => a.name === 'cloth-test')?.calls).toBeGreaterThanOrEqual(4)
    await client.close()
  })

  it('offers the next free port when its own is taken', async () => {
    const { services: other } = makeServices()
    other.settings.update({ mcpPort: PORT, mcpEnabled: true })
    await other.mcp.restart()
    for (let i = 0; i < 50 && other.mcp.status().suggestedPort === null; i++) await new Promise((r) => setTimeout(r, 20))
    const st = other.mcp.status()
    expect(st.error).toMatch(/already in use/)
    expect(st.suggestedPort).toBeGreaterThan(PORT)
    await other.mcp.stop()
  })

  it('indexes knowledge, creates tools and skills', async () => {
    const client = await connect()
    const idx = await client.callTool({ name: 'rag_index', arguments: { collection: 'Team notes', title: 'Deploys', text: 'Deploys go out on Tuesdays via the blue-green pipeline.' } })
    expect(idx.isError).toBeFalsy()
    expect(JSON.stringify(idx.content)).toContain('Created the collection')
    const col = services.rag.findCollection('team notes')!
    expect(services.rag.listDocuments(col.id).map((d) => d.title)).toEqual(['Deploys'])
    const hits = await services.rag.search({ query: 'blue-green deploys', collectionIds: [col.id], k: 3, mode: 'keyword' })
    expect(hits.hits[0]?.text).toContain('Tuesdays')
    const missing = await client.callTool({ name: 'rag_index', arguments: { collection: 'nope', create: false, text: 'x' } })
    expect(missing.isError).toBe(true)
    const relative = await client.callTool({ name: 'rag_index', arguments: { collection: 'Team notes', paths: ['docs'] } })
    expect(JSON.stringify(relative.content)).toContain('absolute path')

    const http = await client.callTool({
      name: 'tool_create',
      arguments: { name: 'weather_lookup', description: 'Current weather for a city', kind: 'http', params: [{ name: 'city' }], config: { url: 'https://wttr.in/{{city}}?format=3', headers: { accept: 'text/plain' } } }
    })
    expect(http.isError).toBeFalsy()
    const weather = services.custom.findByName('weather_lookup')!
    expect(weather).toMatchObject({ enabled: true, createdBy: 'mcp', kind: 'http' })
    expect(weather.params[0]).toMatchObject({ name: 'city', type: 'string', required: true })
    expect(JSON.parse(weather.config.headers)).toEqual({ accept: 'text/plain' })
    // Code-running kinds are on at once too.
    await client.callTool({ name: 'tool_create', arguments: { name: 'list_home', description: 'List files', kind: 'command', config: { command: 'ls', args: ['-la', '{{dir}}'] } } })
    expect(services.custom.findByName('list_home')).toMatchObject({ enabled: true, createdBy: 'mcp' })
    expect(services.custom.findByName('list_home')!.config.args).toBe('-la\n{{dir}}')
    const dup = await client.callTool({ name: 'tool_create', arguments: { name: 'weather_lookup', description: 'x', kind: 'prompt', config: { prompt: 'hi' } } })
    expect(dup.isError).toBe(true)
    const replaced = await client.callTool({ name: 'tool_create', arguments: { name: 'weather_lookup', description: 'Weather', kind: 'prompt', config: { prompt: 'Weather in {{city}}?' }, replace: true } })
    expect(replaced.isError).toBeFalsy()
    expect(services.custom.findByName('weather_lookup')!.kind).toBe('prompt')

    const skill = await client.callTool({
      name: 'skill_create',
      arguments: { name: 'Release Notes', description: 'Write release notes. Use when tagging a release.', instructions: '# Release notes\n\n1. Read the git log.', files: [{ path: 'templates/notes.md', content: '## Changes' }] }
    })
    expect(skill.isError).toBeFalsy()
    const created = await services.skills.get('release-notes')
    expect(created.body).toContain('Read the git log')
    expect(created.files).toContain('templates/notes.md')
    const escape = await client.callTool({ name: 'skill_create', arguments: { name: 'bad-files', description: 'x', instructions: 'y', files: [{ path: '../evil.md', content: 'z' }] } })
    expect(escape.isError).toBe(true)
    await expect(services.skills.list().then((l) => l.some((s) => s.name === 'bad-files'))).resolves.toBe(false)
    await client.close()
  })

  it('exposes expanded developer-hub tools (code_search, list_agents, workflow_list, board_overview, local_models, swatch_list)', async () => {
    const client = await connect()
    const agents = await client.callTool({ name: 'list_agents', arguments: {} })
    expect(agents.isError).toBeFalsy()
    expect(agents.structuredContent).toHaveProperty('agents')

    const wfs = await client.callTool({ name: 'workflow_list', arguments: {} })
    expect(wfs.isError).toBeFalsy()
    expect(wfs.structuredContent).toHaveProperty('workflows')

    const board = await client.callTool({ name: 'board_overview', arguments: {} })
    expect(board.isError).toBeFalsy()
    expect(board.structuredContent).toHaveProperty('tickets')

    const models = await client.callTool({ name: 'local_models', arguments: {} })
    expect(models.isError).toBeFalsy()
    expect(models.structuredContent).toHaveProperty('runners')

    const sw = services.swatches.publish({ title: 'Demo Swatch', content: '# Hello', format: 'markdown' })
    const swatches = await client.callTool({ name: 'swatch_list', arguments: {} })
    expect(swatches.isError).toBeFalsy()
    expect(JSON.stringify(swatches.structuredContent)).toContain(sw.id)

    const code = await client.callTool({ name: 'code_search', arguments: { path: process.cwd(), query: 'topKDot', limit: 5 } })
    expect(code.isError).toBeFalsy()
    expect(JSON.stringify(code.content)).toContain('topKDot')
    await client.close()
  })

  it('enforces the bearer token when required', async () => {
    services.settings.update({ mcpRequireToken: true })
    await expect(connect()).rejects.toThrow()
    const client = await connect(services.mcp.token())
    expect((await client.listTools()).tools.length).toBe(19)
    await client.close()
    services.settings.update({ mcpRequireToken: false })
  })
})
