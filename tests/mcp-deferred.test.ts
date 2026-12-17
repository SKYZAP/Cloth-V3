import { describe, expect, it } from 'vitest'
import { buildTools, type ToolScope } from '../src/main/agent/tools'
import { makeServices } from './helpers'

describe('Deferred MCP, mid-turn tool reload and outbound hub', () => {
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
