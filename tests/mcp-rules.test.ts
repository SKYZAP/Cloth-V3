import { afterEach, describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { fromMcpFile, toMcpFile } from '../src/main/mcp/mcp-file'
import { ruleFor, rulesOf, withRule } from '../src/shared/mcp-rules'
import type { McpClientConfig, McpRules } from '../src/shared/types'
import type { ToolScope } from '../src/main/agent/tools'
import { makeServices } from './helpers'

const FIXTURE = resolve(__dirname, 'fixtures', 'echo-mcp.mjs')
const echo = (rules?: McpRules, approval: 'ask' | 'auto' = 'ask'): McpClientConfig => ({ id: 'mcs_echo', name: 'echo', command: process.execPath, args: [FIXTURE], env: { READ_TOOL: '1' }, enabled: true, defaultOn: true, approval, ...(rules ? { rules } : {}) })
const scope: ToolScope = { collectionIds: [], skillsEnabled: false, workspace: null, mcpServers: ['mcs_echo'], unattended: () => true }

let stop: (() => Promise<void>) | null = null
afterEach(async () => {
  await stop?.()
  stop = null
})

describe('what a connection may do', () => {
  it('starts from the old ask or auto setting, and changes one part at a time', () => {
    expect(rulesOf(echo())).toEqual({ read: 'ask', change: 'ask' })
    expect(rulesOf(echo(undefined, 'auto'))).toEqual({ read: 'allow', change: 'allow' })
    const looks = withRule(echo(), 'read', 'allow')
    expect(looks).toEqual({ rules: { read: 'allow', change: 'ask' }, approval: 'ask' })
    expect(withRule({ ...echo(), ...looks }, 'change', 'allow').approval).toBe('auto')
    expect(ruleFor({ ...echo(), ...looks }, true)).toBe('allow')
    expect(ruleFor({ ...echo(), ...looks }, undefined)).toBe('ask')
  })

  it('keeps the rules in mcp.json, and asks when the file has one it does not know', () => {
    const file = toMcpFile([echo({ read: 'allow', change: 'off' })], () => undefined)
    expect(fromMcpFile(file, {}, () => '').clients[0].rules).toEqual({ read: 'allow', change: 'off' })
    expect(fromMcpFile({ mcpServers: { x: { command: 'x', rules: { read: 'sure' } } } }, {}, () => '').clients[0].rules).toEqual({ read: 'ask', change: 'ask' })
  })

  it('takes away tools that are off, even from a run that approves everything', async () => {
    const { services } = makeServices()
    stop = () => services.mcpClients.stopAll()
    services.settings.update({ mcpClients: [echo({ read: 'allow', change: 'allow' }, 'auto')] })
    await services.mcpClients.start('mcs_echo')
    const [tool] = services.mcpClients.tools(scope).filter((t) => t.name === 'mcp__echo__echo')
    expect((await tool.execute('t1', { text: 'hi' })).content).toEqual([{ type: 'text', text: 'echo: hi' }])

    services.settings.update({ mcpClients: [echo({ read: 'allow', change: 'off' })] })
    expect(services.mcpClients.tools(scope).map((t) => t.name)).toEqual(['mcp__echo__look'])
    expect((await services.mcpClients.discover(['mcs_echo'], { load: false }))[0].tools.map((t) => t.name)).toEqual(['look'])
    await expect(tool.execute('t2', { text: 'hi' })).rejects.toThrow(/turned this echo tool off/)
  }, 30_000)

  it('says what each tool other apps get needs', () => {
    const needs = Object.fromEntries(makeServices().services.mcp.status().tools.map((t) => [t.name, t.needs]))
    expect(needs).toMatchObject({ rag_search: 'read', workflow_run: 'run', skill_create: 'change' })
  })
})
