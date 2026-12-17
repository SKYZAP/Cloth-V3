import { describe, expect, it } from 'vitest'
import type { WorkflowEdge, WorkflowNode } from '@shared/types'
import { executeGraph, WorkflowPausedError } from '../src/main/workflows/engine'
import { makeServices } from './helpers'

function node(id: string, type: WorkflowNode['type'], data: Record<string, unknown> = {}, x = 0): WorkflowNode {
  return { id, type, position: { x, y: 0 }, data: { key: id, ...data } }
}

function edge(source: string, target: string, sourceHandle?: string, targetHandle?: string): WorkflowEdge {
  return { id: `${source}->${target}`, source, target, ...(sourceHandle ? { sourceHandle } : {}), ...(targetHandle ? { targetHandle } : {}) }
}

describe('Workflow DAG: parallel runs, retries, checkpoints and approval pause', () => {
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
