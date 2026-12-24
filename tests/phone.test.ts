import { describe, expect, it } from 'vitest'
import type { LemonadeModel, LemonadeStatus, PendingApproval, Runner, ToolTrace, WorkflowRunSummary } from '../src/shared/types'
import { reviewOf } from '../src/renderer/src/mobile/changes'
import { fillGaps, plainError } from '../src/renderer/src/mobile/compat'
import { allowLabel, alwaysLabel, answeredElsewhere, approvalRisks, groupRuns, missedLine, runLine } from '../src/renderer/src/mobile/inbox-items'
import { memoryLine, phoneModels, quickLoad, readiness } from '../src/renderer/src/mobile/phone-models'
import { ApprovalService } from '../src/main/agent/workspace'
import { DEFAULT_SETTINGS } from '../src/shared/settings-defaults'

const approval = (over: Record<string, unknown> = {}): PendingApproval => ({ id: 'apr_1', sessionId: 's', toolCallId: null, kind: 'command', command: 'npm i x && git push', createdAt: 1, ...over }) as PendingApproval

describe('phone inbox', () => {
  it('shows every risk the desktop lists', () => {
    const risks = [
      { id: 'install', title: 'Installs a package', detail: 'x', serious: false },
      { id: 'push', title: 'Publishes to GitHub', detail: '', serious: true }
    ]
    expect(approvalRisks(approval({ risk: 'Installs packages', risks }))).toEqual(risks)
    expect(allowLabel(approval({ risks }))).toBe('Allow both')
  })

  it('falls back to the single text of an older desktop, and survives odd lists', () => {
    expect(approvalRisks(approval({ risk: 'Installs packages' }))).toEqual([{ id: 'risk', title: 'Installs packages', detail: '', serious: false }])
    expect(approvalRisks(approval({ risk: 'Installs packages', risks: [] }))).toHaveLength(1)
    expect(approvalRisks(approval({ risks: [null, {}, { detail: 'Only a detail' }] }))).toEqual([{ id: 'risk-2', title: 'Only a detail', detail: '', serious: false }])
    expect(approvalRisks(approval())).toEqual([])
    expect(allowLabel(approval())).toBe('Run')
  })

  it('offers to stop asking only where the desktop does', () => {
    expect(alwaysLabel(approval(), 'manual')).toBe('Switch this chat to Auto')
    expect(alwaysLabel(approval(), 'plan')).toBeNull()
    expect(alwaysLabel(approval({ kind: 'computer' }), 'manual')).toBeNull()
    expect(alwaysLabel(approval({ kind: 'tool', tool: { server: 'github', name: 'merge' } }), 'auto')).toBe('Always allow github here')
  })

  it('knows when an approval or a question was answered somewhere else', async () => {
    const service = new ApprovalService(() => {})
    const decision = service.request({ sessionId: 's', toolCallId: null, kind: 'command', command: 'ls' })
    const [waiting] = service.listAll()
    service.resolve(waiting.id, 'allow')
    expect(await decision).toBe('allow')
    const caught = (fn: () => void) => {
      try {
        fn()
      } catch (err) {
        return err
      }
      return null
    }
    expect(answeredElsewhere(caught(() => service.resolve(waiting.id, 'allow')))).toBe(true)
    expect(answeredElsewhere(caught(() => service.answer('ask_gone', 'yes')))).toBe(true)
    expect(answeredElsewhere(new Error('Lost the connection to your PC'))).toBe(false)
  })

  it('splits automation runs into now, today and older failures', () => {
    const now = new Date(2026, 5, 10, 18).getTime()
    const run = (id: string, status: WorkflowRunSummary['status'], startedAt: number, error: string | null = null): WorkflowRunSummary => ({ id, workflowId: 'w', trigger: 'cron', status, startedAt, durationMs: null, steps: 1, error, failedStep: null })
    const morning = new Date(2026, 5, 10, 7).getTime()
    const before = new Date(2026, 5, 8, 7).getTime()
    const groups = groupRuns([run('a', 'running', now), run('b', 'ok', morning), run('c', 'error', before, 'No network'), run('d', 'ok', before)], now)
    expect(groups.running.map((r) => r.id)).toEqual(['a'])
    expect(groups.today.map((r) => r.id)).toEqual(['b'])
    expect(groups.failed.map((r) => r.id)).toEqual(['c'])
    expect(runLine(groups.today[0], now)).toMatch(/^Finished, .*7/)
    expect(runLine(groups.failed[0], now)).toMatch(/^No network, /)
    expect(missedLine({ id: 'w', name: 'Check', count: 2, last: morning, why: 'asleep' }, now, 'Mac')).toMatch(/^Your Mac was asleep, .*7.*2 runs missed$/)
  })
})

describe('phone changes', () => {
  it('adds up each file and undoes the newest edit first', () => {
    const traces = [
      { id: 't1', changes: [{ path: 'src/login.ts', kind: 'modify', diff: 'one', added: 3, removed: 2 }] },
      { id: 't2', changes: [{ path: 'src/new.ts', kind: 'create', diff: 'two', added: 7, removed: 0 }] },
      { id: 't3', changes: [{ path: 'src/login.ts', kind: 'modify', diff: 'three', added: 1, removed: 0 }] },
      { id: 't4', changes: [{ path: 'old.ts', kind: 'modify', diff: 'four', added: 1, removed: 1, undone: true }] },
      { id: 't5' }
    ] as Pick<ToolTrace, 'id' | 'changes'>[]
    const review = reviewOf(traces)
    expect(review.undoable).toEqual(['t3', 't2', 't1'])
    expect(review).toMatchObject({ added: 12, removed: 3 })
    expect(review.files.map((f) => [f.name, f.folder, f.isNew, f.undone, f.diffs.length])).toEqual([
      ['login.ts', 'src', false, false, 2],
      ['new.ts', 'src', true, false, 1],
      ['old.ts', '', false, true, 1]
    ])
  })
})

describe('phone models', () => {
  const model = (over: Partial<LemonadeModel>): LemonadeModel => ({ id: 'm', downloaded: true, loaded: false, labels: [], recipe: 'llamacpp', ...over })
  const status = (loaded: LemonadeStatus['loadedModels']): LemonadeStatus => ({ state: 'running', installed: true, binaryPath: null, version: '1', port: 1, url: '', managed: true, loadedModels: loaded })
  const runner = { id: 'r1', name: 'Bonsai', modelPath: '/m.gguf', contextSize: 32768, source: null } as Runner

  it('puts loaded models first and folds away the ones chats cannot use', () => {
    const groups = phoneModels({
      runners: [runner],
      statuses: { r1: { id: 'r1', state: 'running' } },
      models: [model({ id: 'qwen', sizeGB: 0.7, labels: ['tool-calling'] }), model({ id: 'sd', recipe: 'sd-cpp', labels: ['image'] }), model({ id: 'nomic-embed' }), model({ id: 'cloud', downloaded: false })],
      status: status([]),
      config: null,
      usage: { cpuPct: 0, cores: 1, ramUsedMiB: 0, ramTotalMiB: 1, gpu: null, loaded: [{ id: 'r1', name: 'Bonsai', aboutMiB: 2048, measured: true }] }
    })
    expect(groups.inUse.map((m) => m.name)).toEqual(['Bonsai'])
    expect(memoryLine(groups.inUse[0])).toBe('Using 2.0 GB.')
    expect(readiness(groups.inUse[0])).toBe('Ready for chats and agents.')
    expect(groups.ready.map((m) => [m.name, m.detail])).toEqual([
      ['qwen', '0.7 GB, chat and tools'],
      ['sd', 'makes images']
    ])
    expect(groups.other.map((m) => m.name)).toEqual(['nomic-embed'])
  })

  it('says when a loaded model has too little context, and does not invent memory', () => {
    const { inUse } = phoneModels({ runners: [], statuses: {}, models: [model({ id: 'tiny' })], status: status([{ model_name: 'tiny', recipe_options: { ctx_size: 4096 } }]), config: null, usage: null })
    expect(readiness(inUse[0])).toMatch(/too small/)
    expect(memoryLine(inUse[0])).toBe('')
  })

  it('loads with the options saved for the model, within its limit', () => {
    expect(quickLoad(model({ id: 'a', contextWindow: 131072 }), null)).toEqual({ modelName: 'a', ctxSize: 32768 })
    expect(quickLoad(model({ id: 'a', maxContextWindow: 40960, recipeOptions: { ctx_size: 65536, llamacpp_backend: 'vulkan', llamacpp_args: '--temp 0.2' } }), null)).toEqual({ modelName: 'a', ctxSize: 40960, llamacppBackend: 'vulkan', llamacppArgs: '--temp 0.2' })
    expect(quickLoad(model({ id: 'sd', recipe: 'sd-cpp' }), null)).toEqual({ modelName: 'sd' })
  })
})

describe('phone and desktop on different versions', () => {
  it('fills settings an older desktop does not know', () => {
    const settings = fillGaps('settings.get', { remotePort: 9000 }) as typeof DEFAULT_SETTINGS
    expect(settings.remotePort).toBe(9000)
    expect(settings.toolPacks).toEqual({})
    expect(settings.theme).toBe('dark')
  })

  it('turns missing lists into empty ones and leaves other answers alone', () => {
    expect(fillGaps('chat.allAttention', null)).toEqual({ approvals: [], questions: [] })
    expect(fillGaps('workflows.overview', {})).toEqual({ flows: [], recent: [], missed: [] })
    expect(fillGaps('chat.list', [1])).toEqual([1])
  })

  it('explains a call the desktop does not have', () => {
    expect(plainError('Unknown API lemonade.models', 'darwin')).toMatch(/^Cloth on your Mac is an older version/)
    expect(plainError('Port in use')).toBe('Port in use')
  })
})
