import { runInNewContext } from 'node:vm'
import type { NodeRunTrace, Workflow, WorkflowEdge, WorkflowNode } from '@shared/types'
import { errorMessage } from '../core/context'

export interface ExecInput {
  /** Values addressable from templates: `input`, every executed node's key, `prev`, and `loop` inside a loop body. */
  scope: Record<string, unknown>
  /** Output of the first active upstream node. */
  prev: unknown
  signal: AbortSignal
}

export interface ExecResult {
  output: unknown
  /** For branching nodes: the source handle that stays active. */
  branch?: string
}

export type Executor = (node: WorkflowNode, input: ExecInput) => Promise<ExecResult>

export interface EngineHooks {
  onUpdate?: (traces: NodeRunTrace[]) => void
  /** Max independent DAG nodes executing concurrently in a scope (default 4). */
  maxParallel?: number
  /** Previously completed node results for resuming from a saved checkpoint. */
  initialResults?: Record<string, ExecResult>
  /** Human-in-the-loop handler for `approval` nodes; returning 'pause' suspends the run cleanly with a checkpoint. */
  onApproval?: (
    node: WorkflowNode,
    prev: unknown,
    scope: Record<string, unknown>
  ) => Promise<{ approved: boolean; output?: unknown; note?: string } | 'pause'>
}

export class WorkflowError extends Error {}

export class WorkflowPausedError extends Error {
  constructor(
    readonly nodeId: string,
    readonly traces: NodeRunTrace[],
    readonly checkpoint: { results: Record<string, ExecResult>; waitingNodeId: string }
  ) {
    super(`Workflow paused awaiting approval at node "${nodeId}"`)
  }
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new WorkflowError('Run cancelled'))
    const onAbort = () => {
      clearTimeout(timer)
      reject(new WorkflowError('Run cancelled'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Loop node handles: `body` runs once per iteration, `done` continues after the loop, `next` (target) closes the loop. */
export const LOOP_BODY = 'body'
export const LOOP_DONE = 'done'
export const LOOP_BACK = 'next'
export const MAX_LOOP_ITEMS = 1000
export const MAX_LOOP_ITERATIONS = 100

/** Edges that close a loop (body → loop's `next` handle). They are not part of the forward DAG. */
export function isLoopBack(e: WorkflowEdge): boolean {
  return e.targetHandle === LOOP_BACK
}

/** Topologically sort nodes over forward edges; throws on cycles that don't go through a loop node. */
export function topoSort(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowNode[] {
  const indeg = new Map(nodes.map((n) => [n.id, 0]))
  const out = new Map<string, string[]>()
  for (const e of edges) {
    if (isLoopBack(e) || !indeg.has(e.source) || !indeg.has(e.target)) continue
    indeg.set(e.target, indeg.get(e.target)! + 1)
    out.set(e.source, [...(out.get(e.source) ?? []), e.target])
  }
  // Stable: seed by canvas position (left→right, top→bottom).
  const byPos = (a: WorkflowNode, b: WorkflowNode) => a.position.x - b.position.x || a.position.y - b.position.y
  const queue = nodes.filter((n) => indeg.get(n.id) === 0).sort(byPos)
  const order: WorkflowNode[] = []
  const byId = new Map(nodes.map((n) => [n.id, n]))
  while (queue.length) {
    const n = queue.shift()!
    order.push(n)
    for (const t of out.get(n.id) ?? []) {
      indeg.set(t, indeg.get(t)! - 1)
      if (indeg.get(t) === 0) queue.push(byId.get(t)!)
    }
    queue.sort(byPos)
  }
  if (order.length !== nodes.length) throw new WorkflowError('The workflow contains a cycle — to repeat steps, use a Loop node and connect the last step back into its "next" handle')
  return order
}

/**
 * Loop bodies: every node reachable from a loop's `body` handle over forward edges. A node nested
 * in several loops belongs to the innermost one (the smallest body containing it).
 */
export function loopBodies(nodes: WorkflowNode[], edges: WorkflowEdge[]): { bodies: Map<string, Set<string>>; owner: Map<string, string | null> } {
  const out = new Map<string, WorkflowEdge[]>()
  for (const e of edges) if (!isLoopBack(e)) out.set(e.source, [...(out.get(e.source) ?? []), e])
  const bodies = new Map<string, Set<string>>()
  for (const loop of nodes.filter((n) => n.type === 'loop')) {
    const body = new Set<string>()
    const stack = (out.get(loop.id) ?? []).filter((e) => e.sourceHandle === LOOP_BODY).map((e) => e.target)
    while (stack.length) {
      const id = stack.pop()!
      if (id === loop.id || body.has(id)) continue
      body.add(id)
      for (const e of out.get(id) ?? []) stack.push(e.target)
    }
    bodies.set(loop.id, body)
  }
  const owner = new Map<string, string | null>()
  for (const n of nodes) {
    let best: string | null = null
    for (const [loopId, body] of bodies) if (body.has(n.id) && (!best || body.size < bodies.get(best)!.size)) best = loopId
    owner.set(n.id, best)
  }
  return { bodies, owner }
}

/** Resolve a loop's `items` field to an array: a lone {{path}} keeps its type; JSON text is parsed; other text splits into lines. */
export function resolveItems(template: string, scope: Record<string, unknown>): unknown[] {
  const src = String(template ?? '').trim() || '{{prev}}'
  const lone = src.match(/^\{\{\s*([\w$.[\]-]+)\s*\}\}$/)
  let value: unknown = lone ? lookup(scope, lone[1]) : renderTemplate(src, scope)
  if (typeof value === 'string') {
    const text = value.trim()
    try {
      value = JSON.parse(text)
    } catch {
      value = text ? text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : []
    }
  }
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') {
    // Common shapes from other nodes: { hits: [...] }, { results: [...] }, or a single array field.
    const arrays = Object.values(value).filter(Array.isArray)
    if (arrays.length === 1) return arrays[0] as unknown[]
    return Object.entries(value).map(([key, v]) => ({ key, value: v }))
  }
  return value === undefined || value === null || value === '' ? [] : [value]
}

interface LoopState {
  item: unknown
  index: number
  count: number | null
  results: unknown[]
  last: unknown
}

/**
 * Execute a workflow graph. A node runs when at least one incoming edge is active: its source
 * finished OK and, for branching sources, the edge leaves from the chosen handle. Nodes with
 * no active inputs are skipped, so condition nodes prune whole branches.
 *
 * Loop nodes run their body sub-graph once per item (`each`) or until an expression holds
 * (`until`), then activate their `done` handle with the collected results.
 */
export async function executeGraph(
  wf: Pick<Workflow, 'nodes' | 'edges'>,
  input: unknown,
  executor: Executor,
  signal: AbortSignal,
  hooks: EngineHooks = {}
): Promise<{ output: unknown; traces: NodeRunTrace[] }> {
  const order = topoSort(wf.nodes, wf.edges)
  const { bodies, owner } = loopBodies(wf.nodes, wf.edges)
  const incoming = new Map<string, WorkflowEdge[]>()
  const loopBack = new Map<string, WorkflowEdge[]>()
  for (const e of wf.edges) {
    const map = isLoopBack(e) ? loopBack : incoming
    map.set(e.target, [...(map.get(e.target) ?? []), e])
  }

  const traces: NodeRunTrace[] = order.map((n) => ({ nodeId: n.id, key: n.data.key, type: n.type, status: 'pending' }))
  const traceById = new Map(traces.map((t) => [t.nodeId, t]))
  const results = new Map<string, ExecResult>()
  const scope: Record<string, unknown> = { input }
  const maxParallel = Math.max(1, Math.min(hooks.maxParallel ?? 4, 16))
  // Hydrate checkpoint results when resuming a paused or failed run.
  if (hooks.initialResults) {
    for (const n of order) {
      const saved = hooks.initialResults[n.id]
      if (saved) {
        results.set(n.id, saved)
        scope[n.data.key] = saved.output
        const t = traceById.get(n.id)!
        t.status = 'ok'
        t.output = saved.output
      }
    }
  }
  const snapshotCheckpoint = (waitingNodeId?: string) => ({
    results: Object.fromEntries(results.entries()),
    ...(waitingNodeId ? { waitingNodeId } : {})
  })
  const emit = () => hooks.onUpdate?.(traces.map((t) => ({ ...t })))
  const check = () => {
    if (signal.aborted) throw new WorkflowError('Run cancelled')
  }

  const activeInputs = (node: WorkflowNode, resMap: Map<string, ExecResult> = results) =>
    (incoming.get(node.id) ?? []).filter((e) => {
      const r = resMap.get(e.source)
      if (!r) return false
      return r.branch === undefined || !e.sourceHandle || e.sourceHandle === r.branch
    })

  /** Execute one node with optional retries & exponential backoff. */
  const runNodeWithRetry = async (
    node: WorkflowNode,
    prev: unknown,
    localScope: Record<string, unknown>,
    t: NodeRunTrace
  ): Promise<ExecResult> => {
    if (node.type === 'approval') {
      if (hooks.onApproval) {
        t.status = 'waiting'
        emit()
        const dec = await hooks.onApproval(node, prev, localScope)
        if (dec === 'pause') throw new WorkflowPausedError(node.id, traces.map((x) => ({ ...x })), snapshotCheckpoint(node.id) as { results: Record<string, ExecResult>; waitingNodeId: string })
        if (!dec.approved) return { output: dec.output ?? { approved: false, note: dec.note ?? null, input: prev }, branch: 'rejected' }
        return { output: dec.output ?? { approved: true, note: dec.note ?? null, input: prev }, branch: 'approved' }
      }
      t.status = 'waiting'
      emit()
      throw new WorkflowPausedError(node.id, traces.map((x) => ({ ...x })), snapshotCheckpoint(node.id) as { results: Record<string, ExecResult>; waitingNodeId: string })
    }
    const maxRetries = Math.max(0, Math.min(Number(node.data.retries) || 0, 5))
    const baseDelay = Math.max(10, Math.min(Number(node.data.retryDelayMs) || 250, 30_000))
    let lastErr: unknown
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      check()
      if (attempt > 0) {
        t.retries = attempt
        emit()
        await sleepAbortable(baseDelay * Math.pow(2, attempt - 1), signal)
      }
      try {
        return node.type === 'loop' ? await runLoop(node, prev) : await executor(node, { scope: { ...localScope, prev }, prev, signal })
      } catch (err) {
        if (err instanceof WorkflowPausedError || signal.aborted || (err instanceof WorkflowError && node.type === 'loop')) throw err
        lastErr = err
      }
    }
    throw lastErr
  }

  /**
   * Run every node directly owned by `loopId` (null = top level) using a true parallel DAG scheduler:
   * nodes whose upstream dependencies in this scope have settled run concurrently up to `maxParallel`.
   */
  const runScope = async (
    loopId: string | null,
    resMap: Map<string, ExecResult> = results,
    localScope: Record<string, unknown> = scope,
    updateTraces = true
  ): Promise<void> => {
    const scopeNodes = order.filter((n) => owner.get(n.id) === loopId)
    const scopeIds = new Set(scopeNodes.map((n) => n.id))
    const pending = new Set<string>()
    const settled = new Set<string>()
    for (const n of scopeNodes) {
      if (resMap.has(n.id)) settled.add(n.id)
      else pending.add(n.id)
    }

    const readyNodes = (): WorkflowNode[] => {
      const ready: WorkflowNode[] = []
      for (const n of scopeNodes) {
        if (!pending.has(n.id)) continue
        const deps = (incoming.get(n.id) ?? []).filter((e) => scopeIds.has(e.source))
        if (deps.every((e) => settled.has(e.source))) ready.push(n)
      }
      return ready
    }

    while (pending.size > 0) {
      check()
      const wave = readyNodes()
      if (!wave.length) break
      // Execute ready wave in bounded concurrent batches (preserves order for sequential fallback when maxParallel=1).
      for (let i = 0; i < wave.length; i += maxParallel) {
        const batch = wave.slice(i, i + maxParallel)
        await Promise.all(
          batch.map(async (node) => {
            pending.delete(node.id)
            check()
            const edges = incoming.get(node.id) ?? []
            const active = activeInputs(node, resMap)
            const t = traceById.get(node.id)!
            if (edges.length && !active.length) {
              if (updateTraces && t.status === 'pending') t.status = 'skipped'
              settled.add(node.id)
              if (updateTraces) emit()
              return
            }
            const prev = active.length ? resMap.get(active[0].source)!.output : input
            const startedAt = Date.now()
            if (updateTraces) {
              t.status = 'running'
              t.startedAt = startedAt
              t.input = prev
              t.error = undefined
              emit()
            }
            try {
              const res = await runNodeWithRetry(node, prev, localScope, t)
              resMap.set(node.id, res)
              localScope[node.data.key] = res.output
              if (updateTraces) {
                t.status = 'ok'
                t.output = res.output
              }
            } catch (err) {
              if (err instanceof WorkflowPausedError) throw err
              if (err instanceof WorkflowError && node.type === 'loop') {
                if (updateTraces) {
                  t.status = 'error'
                  t.error = err.message
                  t.durationMs = Date.now() - startedAt
                  emit()
                }
                throw err
              }
              const msg = errorMessage(err)
              if (updateTraces) {
                t.status = 'error'
                t.error = msg
              }
              if (!node.data.continueOnError) {
                if (updateTraces) {
                  t.durationMs = Date.now() - startedAt
                  emit()
                }
                throw new WorkflowError(`${node.data.label || node.data.key}: ${msg}`)
              }
              resMap.set(node.id, { output: null })
              localScope[node.data.key] = null
            }
            settled.add(node.id)
            if (updateTraces) {
              t.durationMs = Date.now() - startedAt
              emit()
            }
          })
        )
      }
    }
  }

  const runLoop = async (loop: WorkflowNode, prev: unknown): Promise<ExecResult> => {
    const d = loop.data
    const body = bodies.get(loop.id) ?? new Set<string>()
    const mode = d.mode === 'until' ? 'until' : 'each'
    const items = mode === 'each' ? resolveItems(String(d.items ?? '{{prev}}'), { ...scope, prev }) : null
    if (items && items.length > MAX_LOOP_ITEMS) throw new WorkflowError(`${d.label || d.key}: ${items.length} items is more than the ${MAX_LOOP_ITEMS} a loop can take`)
    const max = Math.min(Math.max(Number(d.maxIterations) || 10, 1), MAX_LOOP_ITERATIONS)
    const count = items ? items.length : max
    const outerLoop = scope.loop
    const trace = traceById.get(loop.id)!
    const concurrency = mode === 'each' ? Math.max(1, Math.min(Number(d.concurrency) || 1, 8)) : 1

    if (mode === 'each' && concurrency > 1 && items && items.length > 1) {
      // Bounded concurrent loop execution with isolated per-item scopes and ordered result collection.
      const outResults = new Array<unknown>(items.length)
      let completed = 0
      let nextIdx = 0
      const worker = async () => {
        while (nextIdx < items.length) {
          check()
          const idx = nextIdx++
          const item = items[idx]
          const iterRes = new Map(results)
          for (const id of body) iterRes.delete(id)
          iterRes.set(loop.id, { output: item, branch: LOOP_BODY })
          const iterScope: Record<string, unknown> = { ...scope }
          const iterLoopState: LoopState = { item, index: idx, count: items.length, results: [], last: undefined }
          iterScope[loop.data.key] = iterLoopState
          iterScope.loop = iterLoopState
          await runScope(loop.id, iterRes, iterScope, false)
          outResults[idx] = iterationResult(loop, body, iterRes)
          completed++
          trace.iterations = completed
          for (const id of body) {
            const bt = traceById.get(id)
            if (bt && iterRes.has(id)) {
              bt.status = 'ok'
              bt.output = iterRes.get(id)!.output
              bt.iterations = (bt.iterations ?? 0) + 1
            }
          }
          emit()
        }
      }
      await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()))
      scope.loop = outerLoop
      for (const id of body) if (traceById.get(id)?.status === 'pending') traceById.get(id)!.status = 'skipped'
      return { output: outResults, branch: LOOP_DONE }
    }

    const state: LoopState = { item: items ? items[0] : prev, index: 0, count: items ? items.length : null, results: [], last: undefined }

    for (let i = 0; i < count; i++) {
      check()
      state.index = i
      state.item = items ? items[i] : i === 0 ? prev : state.last
      // Fresh results for the body each iteration, so branching and skips are per-iteration.
      for (const id of body) results.delete(id)
      results.set(loop.id, { output: state.item, branch: LOOP_BODY })
      scope[loop.data.key] = { ...state }
      scope.loop = scope[loop.data.key]
      trace.iterations = i + 1
      emit()
      await runScope(loop.id)
      for (const id of body) {
        const t = traceById.get(id)
        if (t && results.has(id)) t.iterations = (t.iterations ?? 0) + 1
      }

      const result = iterationResult(loop, body)
      state.results.push(result)
      state.last = result
      if (mode === 'until') {
        const stop = evaluate(String(d.until || 'true'), { input: scope.input, prev: result, loop: { ...state }, nodes: scope })
        if (stop) break
      }
    }

    scope.loop = outerLoop
    for (const id of body) if (traceById.get(id)?.status === 'pending') traceById.get(id)!.status = 'skipped'
    const output = mode === 'each' ? state.results : state.last
    return { output, branch: LOOP_DONE }
  }

  /** What one iteration produced: whatever feeds the loop's `next` handle, else the last body node that ran. */
  const iterationResult = (loop: WorkflowNode, body: Set<string>, resMap: Map<string, ExecResult> = results): unknown => {
    for (const e of loopBack.get(loop.id) ?? []) {
      const r = resMap.get(e.source)
      if (r && (r.branch === undefined || !e.sourceHandle || e.sourceHandle === r.branch)) return r.output
    }
    const last = [...order].reverse().find((n) => body.has(n.id) && resMap.has(n.id))
    return last ? resMap.get(last.id)!.output : null
  }

  await runScope(null)
  for (const t of traces) if (t.status === 'pending') t.status = 'skipped'
  emit()

  const top = order.filter((n) => owner.get(n.id) === null)
  const outputs = top.filter((n) => n.type === 'output' && results.has(n.id))
  let output: unknown
  if (outputs.length === 1) output = results.get(outputs[0].id)!.output
  else if (outputs.length > 1) output = Object.fromEntries(outputs.map((n) => [n.data.key, results.get(n.id)!.output]))
  else {
    const last = [...top].reverse().find((n) => results.has(n.id))
    output = last ? results.get(last.id)!.output : null
  }
  return { output, traces }
}

function evaluate(expression: string, context: Record<string, unknown>): boolean {
  try {
    return Boolean(runInNewContext(`(function(){ return (${expression}) })()`, { ...context, JSON, Math, Date }, { timeout: 500 }))
  } catch (err) {
    throw new WorkflowError(`Loop "until" expression failed: ${errorMessage(err)}`)
  }
}

/** `{{ path.to.value }}` interpolation. Objects render as JSON. Unknown paths render empty. */
export function renderTemplate(template: string, scope: Record<string, unknown>): string {
  return String(template ?? '').replace(/\{\{\s*([\w$.[\]-]+)\s*\}\}/g, (_, path: string) => {
    const value = lookup(scope, path)
    if (value === undefined || value === null) return ''
    return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  })
}

/**
 * Tool arguments: JSON text with {{templates}}, or an object whose values are filled in one by one —
 * a value that is exactly one "{{path}}" keeps the referenced value's type (an array stays an array).
 */
export function renderArgs(args: unknown, scope: Record<string, unknown>): Record<string, unknown> {
  if (args && typeof args === 'object' && !Array.isArray(args)) return renderValue(args, scope) as Record<string, unknown>
  const text = renderTemplate(String(args ?? '') || '{}', scope)
  try {
    const parsed = JSON.parse(text) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function renderValue(v: unknown, scope: Record<string, unknown>): unknown {
  if (typeof v === 'string') {
    const whole = /^\s*\{\{\s*([\w$.[\]-]+)\s*\}\}\s*$/.exec(v)
    return whole ? lookup(scope, whole[1]) : renderTemplate(v, scope)
  }
  if (Array.isArray(v)) return v.map((x) => renderValue(x, scope))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, renderValue(x, scope)]))
  return v
}

export function lookup(scope: unknown, path: string): unknown {
  let cur: unknown = scope
  for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.')) {
    if (cur === null || cur === undefined) return undefined
    if (typeof cur === 'string' && part !== 'length') {
      // Allow templating into JSON strings produced by earlier nodes.
      try {
        cur = JSON.parse(cur)
      } catch {
        return undefined
      }
    }
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}
