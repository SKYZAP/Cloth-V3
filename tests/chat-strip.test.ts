import { describe, expect, it } from 'vitest'
import type { PendingApproval, PendingQuestion, ToolTrace, UiMessage } from '../src/shared/types'
import { leadingWay, matchCommands, SLASH_COMMANDS } from '../src/shared/slash'
import { recentFolders } from '../src/renderer/src/lib/folders'
import { changedSteps, openPlanOf, splitStep } from '../src/renderer/src/lib/plan'
import { buildStrip, finishedOf, placeholderFor, runningFor, stepWindow, took, type PlaceholderInput, type StripInput } from '../src/renderer/src/lib/strip'
import { buildWorkBar } from '../src/renderer/src/lib/workbar'

let n = 0
const user = (over: Partial<UiMessage> = {}): UiMessage => ({ id: `u${++n}`, role: 'user', blocks: [{ type: 'text', text: 'Go' }], timestamp: n, ...over }) as UiMessage
const reply = (traces: Partial<ToolTrace>[], over: Partial<UiMessage> = {}): UiMessage =>
  ({ id: `a${++n}`, role: 'assistant', blocks: traces.map((t, i) => ({ type: 'tool', trace: { id: `t${n}-${i}`, name: 'read', args: {}, status: 'done', ...t } })), timestamp: n, ...over }) as UiMessage
const plan = (steps: string[], title = 'Add login') => ({ name: 'present_plan', plan: { title, steps, notes: '' } }) as Partial<ToolTrace>
const todos = (...statuses: string[]) => ({ name: 'todo_write', args: { todos: statuses.map((status, i) => ({ content: `Step ${i + 1}`, status })) } }) as Partial<ToolTrace>

const input = (over: Partial<StripInput> = {}): StripInput => {
  const messages = over.messages ?? []
  return { mode: 'chat', running: false, messages, approvals: [], questions: [], plan: null, workflow: null, openspec: null, bar: buildWorkBar(messages), finished: null, toReview: 0, container: null, now: '', ...over }
}

describe('the strip above the message box', () => {
  it('is quiet when nothing runs, and offers changes that are there', () => {
    expect(buildStrip(input())).toMatchObject({ tone: 'idle', title: 'Ready', action: null })
    expect(buildStrip(input({ toReview: 2 }))).toMatchObject({ tone: 'idle', detail: '2 files changed', action: 'changes' })
  })

  it('shows the task list with the current step, and the current action when there is no list', () => {
    const messages = [user(), reply([todos('completed', 'in_progress', 'pending')])]
    const strip = buildStrip(input({ running: true, messages }))
    expect(strip.tone).toBe('work')
    expect(strip.steps.map((s) => s.status)).toEqual(['done', 'now', 'next'])
    expect(strip.progress).toBeNull()
    expect(strip.oneStep).toBe(true)
    const between = [user(), reply([todos('completed', 'completed', 'pending')])]
    expect(buildStrip(input({ running: true, messages: between, now: 'Reading app.ts' }))).toMatchObject({ title: 'Reading app.ts', detail: '2 of 3 done', steps: [], progress: null })
    expect(buildStrip(input({ running: true, messages: [user(), reply([{}])], now: 'Reading app.ts' }))).toMatchObject({ title: 'Reading app.ts', steps: [], progress: null })
  })

  it('puts an approval, then a question, before everything else', () => {
    const approvals = [{ id: 'a', kind: 'command', command: 'npm test' }] as unknown as PendingApproval[]
    const questions = [{ id: 'q', question: 'Which port?' }] as unknown as PendingQuestion[]
    expect(buildStrip(input({ running: true, approvals, questions }))).toMatchObject({ tone: 'ask', detail: 'Run npm test', action: 'request' })
    expect(buildStrip(input({ running: true, questions }))).toMatchObject({ tone: 'ask', detail: 'Which port?' })
  })

  it('shows the Build path, with your own steps marked and Apply only in a container', () => {
    const workflow = { kind: 'spec-ship' as const, stage: 'build' as const, slug: 'login' }
    const strip = buildStrip(input({ mode: 'spec', running: true, workflow }))
    expect(strip.steps.map((s) => [s.text, s.status])).toEqual([['Spec', 'done'], ['You approve it', 'done'], ['Build', 'now'], ['Review', 'next']])
    expect(strip.oneStep).toBeFalsy()
    expect(buildStrip(input({ mode: 'spec', running: true, workflow, autonomous: true })).steps.map((s) => s.text)).toEqual(['Spec', 'Build', 'Review'])
    expect(buildStrip(input({ mode: 'spec', running: true, workflow, container: { waiting: 0 } })).steps.at(-1)).toMatchObject({ text: 'You apply it', status: 'next', you: true })
  })

  it('turns green when a run ends and says when it was stopped', () => {
    expect(buildStrip(input({ messages: [user(), reply([{}])], finished: { ms: 65_000 } }))).toMatchObject({ tone: 'done', title: 'Done in 1 min 5 s', action: null, progress: null })
    expect(buildStrip(input({ finished: { ms: 10, error: 'Aborted' } }))).toMatchObject({ tone: 'idle', title: 'Stopped' })
  })

  it('is not green when the reply failed and the chat already shows why', () => {
    const messages = [user(), reply([{}])]
    expect(buildStrip(input({ messages, finished: finishedOf({ failed: true }, 900) }))).toMatchObject({ tone: 'idle', title: 'Stopped with a problem', action: null, halted: true })
    expect(buildStrip(input({ messages, finished: finishedOf({}, 900) })).tone).toBe('done')
  })

  it('asks to apply changes that wait in the container', () => {
    expect(buildStrip(input({ container: { waiting: 3 } }))).toMatchObject({ tone: 'ask', detail: '3 files changed in the container', action: 'apply' })
  })

  it('keeps the current step in view in a long list', () => {
    const steps = Array.from({ length: 9 }, (_, i) => ({ key: String(i), text: String(i), status: i < 5 ? ('done' as const) : i === 5 ? ('now' as const) : ('next' as const) }))
    const view = stepWindow(steps, 4)
    expect(view.shown.map((s) => s.key)).toContain('5')
    expect(view.before + view.shown.length + view.after).toBe(9)
    expect(stepWindow(steps, 1).shown.map((s) => s.key)).toEqual(['5'])
  })

  it('writes times plainly', () => {
    expect(runningFor(65_000)).toBe('1:05')
    expect(took(200)).toBe('1 s')
  })
})

describe('the placeholder', () => {
  const at = (over: Partial<PlaceholderInput>) => placeholderFor({ model: true, running: false, approvals: 0, questions: 0, mode: 'chat', armed: false, plan: null, gate: null, apply: false, built: false, ...over })
  it('says what Enter does now', () => {
    expect(at({ running: true })).toMatch(/after this step/)
    expect(at({ running: true, questions: 1 })).toMatch(/type your answer/)
    expect(at({ plan: 'asking' })).toBe('Say what to change in the plan')
    expect(at({ mode: 'spec', armed: true })).toBe('Describe what to build')
    expect(at({ model: false })).toMatch(/model/)
  })
})

describe('the plan on the message box', () => {
  it('opens for the latest plan only and marks the steps that changed', () => {
    const first = [user(), reply([plan(['Add a form', 'Add a route'])])]
    expect(openPlanOf(first, true)).toBeNull()
    expect(openPlanOf(first, false)).toMatchObject({ changed: [], updated: false })
    const second = [...first, user(), reply([plan(['Add a form', 'Add a safe route'])])]
    expect(openPlanOf(second, false)).toMatchObject({ changed: [1], updated: true })
    expect(openPlanOf([...second, user({ planApproval: 'auto' })], false)).toBeNull()
  })

  it('ignores spacing and case when it compares steps', () => {
    expect(changedSteps({ steps: ['Add  a form'] }, { steps: ['add a form', 'New'] })).toEqual([1])
  })

  it('splits a step into a title and its detail', () => {
    expect(splitStep('**Add a form**: name and email')).toEqual({ title: 'Add a form', detail: 'name and email' })
    expect(splitStep('Add a form')).toEqual({ title: 'Add a form', detail: '' })
  })
})

describe('slash commands', () => {
  it('keeps the groups in order and finds commands by name, old name or description', () => {
    expect(matchCommands('', SLASH_COMMANDS).map((c) => c.name)).toEqual(SLASH_COMMANDS.map((c) => c.name))
    expect(matchCommands('squad', SLASH_COMMANDS)[0].name).toBe('squads')
    expect(matchCommands('clear', SLASH_COMMANDS).map((c) => c.name)).toContain('new')
    expect(matchCommands('markdown', SLASH_COMMANDS).map((c) => c.name)).toEqual(['export'])
    expect(SLASH_COMMANDS.map((c) => c.name)).not.toContain('spec2ship')
  })

  it('reads a way to work typed at the start of a message', () => {
    expect(leadingWay('/plan add login')).toEqual({ name: 'plan', rest: 'add login' })
    expect(leadingWay('/openspec')).toEqual({ name: 'openspec', rest: '' })
    expect(leadingWay('use /plan here')).toBeNull()
    expect(leadingWay('/planner x')).toBeNull()
  })
})

describe('recent folders', () => {
  it('lists the newest first, once each, without the current one', () => {
    const chats = [
      { workspace: '/a', updatedAt: 1 },
      { workspace: '/b', updatedAt: 5 },
      { workspace: '/a', updatedAt: 9 },
      { workspace: '/here', updatedAt: 10 },
      { workspace: null, updatedAt: 11 }
    ]
    expect(recentFolders(chats, [{ folder: '/p' }], '/here').map((f) => f.path)).toEqual(['/a', '/b', '/p'])
  })
})
