import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { confine } from '../src/main/agent/workspace'
import { buildTools, type ToolScope } from '../src/main/agent/tools'
import { makeServices } from './helpers'

describe('Swarm blackboard, bounded recursion and multi-root workspaces', () => {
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
