import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { cutOffEmpty, silentEmptyReply } from '../src/main/agent/compaction'
import { BUILTIN_SKILLS } from '../src/main/skills/builtin'
import { buildTools } from '../src/main/agent/tools'
import { makeServices } from './helpers'

describe('agent reliability upgrades', () => {
  it('silentEmptyReply catches both length cutoffs and stop-with-no-text/thinking-only turns', () => {
    const emptyStop: AgentMessage = {
      role: 'assistant',
      content: [{ type: 'thinking', thinking: 'Still pondering...' }],
      api: 'openai-responses',
      provider: 'openai',
      model: 'test',
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: 'stop',
      timestamp: Date.now()
    }
    const emptyLength: AgentMessage = { ...emptyStop, stopReason: 'length' }
    const validText: AgentMessage = { ...emptyStop, content: [{ type: 'text', text: 'Done.' }] }
    const validTool: AgentMessage = { ...emptyStop, content: [{ type: 'toolCall', id: 'tc1', name: 'read', arguments: {} }] }
    const abortedEmpty: AgentMessage = { ...emptyStop, stopReason: 'aborted' }

    expect(cutOffEmpty(emptyLength)).toBe(true)
    expect(cutOffEmpty(emptyStop)).toBe(false)
    expect(silentEmptyReply(emptyLength)).toBe(true)
    expect(silentEmptyReply(emptyStop)).toBe(true)
    expect(silentEmptyReply(validText)).toBe(false)
    expect(silentEmptyReply(validTool)).toBe(false)
    expect(silentEmptyReply(abortedEmpty)).toBe(false)
  })

  it('mcp_discover uses tokenized scored matching so multi-word queries return tools on call #1', async () => {
    const { services } = makeServices()
    const mcp = services.mcpClients
    const serverId = 'mcp_pw_test'
    services.settings.update({
      mcpClients: [
        {
          id: serverId,
          name: 'playwright',
          transport: 'stdio',
          command: 'echo',
          args: [],
          env: {},
          enabled: true,
          defaultOn: true,
          approval: 'auto'
        }
      ]
    })
    services.ctx.kv.set(`mcp.knownTools.${serverId}`, [
      { name: 'browser_navigate', description: 'Navigate to a URL' },
      { name: 'browser_console_messages', description: 'Returns all console messages of the page' },
      { name: 'browser_evaluate', description: 'Evaluate JavaScript expression on page' },
      { name: 'browser_take_screenshot', description: 'Capture a screenshot of the current page' }
    ])

    const entries = await mcp.discover([serverId], {
      query: 'playwright page console errors evaluate javascript navigate',
      server: 'playwright',
      load: false
    })
    expect(entries).toHaveLength(1)
    expect(entries[0]!.tools.map((t) => t.name)).toContain('browser_navigate')
    expect(entries[0]!.tools.map((t) => t.name)).toContain('browser_console_messages')
    expect(entries[0]!.tools.map((t) => t.name)).toContain('browser_evaluate')

    const fallback = await mcp.discover([serverId], {
      query: 'zzznonexistent',
      server: 'playwright',
      load: false
    })
    expect(fallback).toHaveLength(1)
    expect(fallback[0]!.tools.length).toBe(4)
  })

  it('skill_use handles missing skills gracefully with closest suggestions instead of throwing ENOENT', async () => {
    const { services } = makeServices()
    services.settings.update({ toolPacks: { '3d': true } })
    await services.skills.create({
      name: 'threejs-environments',
      description: 'Three.js photorealism',
      body: '# Three.js'
    })
    const tools = buildTools(
      { rag: services.rag, skills: services.skills, web: services.web, custom: services.custom },
      { workspace: null, skillsEnabled: true, collectionIds: [], knowledgeEnabled: false, customTools: false }
    )
    const skillUse = tools.find((t) => t.name === 'skill_use')!
    const res = await skillUse.execute('call1', { name: 'threejs-missing-skill' }, undefined, undefined)
    const text = res.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')
    expect(text).toContain('is not installed')
    expect(text).toContain('threejs-environments')
  })

  it('threejs-environments built-in skill enforces analytical GI, zero-moire ceiling, and multi-view look_at_swatch', () => {
    const skill = BUILTIN_SKILLS.find((s) => s.name === 'threejs-environments')
    expect(skill).toBeTruthy()
    expect(skill!.body).toContain('sculta_eval')
    expect(skill!.body).toContain('terrain_generate')
    expect(skill!.body).toContain('views:')
    expect(skill!.body).toContain('uGiPos[24]')
    expect(skill!.body).toContain('requestPointerLock')
  })
})
