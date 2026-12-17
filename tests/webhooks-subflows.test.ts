import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WorkflowEdge, WorkflowNode } from '@shared/types'
import { createMultiRepoWorktrees, removeWorkerTree } from '../src/main/agent/worktrees'
import { git } from '../src/main/panel/git'
import { makeServices } from './helpers'

function node(id: string, type: WorkflowNode['type'], data: Record<string, unknown> = {}, x = 0): WorkflowNode {
  return { id, type, position: { x, y: 0 }, data: { key: id, ...data } }
}

function edge(source: string, target: string, sourceHandle?: string, targetHandle?: string): WorkflowEdge {
  return { id: `${source}->${target}`, source, target, ...(sourceHandle ? { sourceHandle } : {}), ...(targetHandle ? { targetHandle } : {}) }
}

describe('Webhooks, sub-workflows and multi-repo worktrees', () => {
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
