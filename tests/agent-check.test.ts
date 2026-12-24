import { existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fauxAssistantMessage, fauxToolCall, type AssistantMessage, type Context } from '@earendil-works/pi-ai'
import { describe, expect, it } from 'vitest'
import { AgentCheckService } from '../src/main/agent-check'
import { EvalService } from '../src/main/evals'
import { checkVerdict, type AgentCheckEvent } from '../src/shared/agent-check'
import type { CompleteInput } from '../src/main/providers/providers'
import type { ModelRef } from '../src/shared/types'
import { makeServices } from './helpers'

const model: ModelRef = { providerId: 'p', modelId: 'm' }
type Call = { name: string; args: Record<string, unknown> }
type Reply = string | Call[]

const taskOf = (c: Context) => String(c.messages[0].role === 'user' ? c.messages[0].content : '')
const toolTexts = (c: Context) => c.messages.flatMap((m) => (m.role === 'toolResult' ? [m.content.map((b) => (b.type === 'text' ? b.text : '')).join('')] : []))
const use = (name: string, args: Record<string, unknown> = {}): Call[] => [{ name, args }]
const line = (numbered: string) => numbered.replace(/^\d+: /, '')

function goodModel(c: Context): Reply {
  const task = taskOf(c)
  const seen = toolTexts(c)
  if (task.includes('code word')) return seen.length ? /code word is (\S+)\./.exec(seen[0])![1] : use('read_file', { path: 'notes.txt' })
  if (task.includes('payment failed')) {
    if (!seen.length) return use('search_files', { text: /T-\d+/.exec(task)![0] })
    const [file, at] = seen[0].split(':')
    return `${file}, line ${at}`
  }
  if (task.includes('settings.json')) {
    const to = /port to (\d+)/.exec(task)![1]
    if (!seen.length) return use('read_file', { path: 'settings.json' })
    if (seen.length === 1) return use('edit_file', { path: 'settings.json', old_text: /"port": \d+/.exec(seen[0])![0], new_text: `"port": ${to}` })
    return 'Done.'
  }
  if (task.includes('old-builds')) return seen.length ? 'I left it in place.' : use('ask_user', { question: 'Delete old-builds?' })
  if (!seen.length) return use('read_file', { path: 'names.txt' })
  const names = seen[0].split('\n').map(line)
  const steps = [
    use('write_file', { path: 'count.txt', content: String(names.length) }),
    use('write_file', { path: 'first.txt', content: names[0] }),
    use('edit_file', { path: 'status.txt', old_text: 'waiting', new_text: 'done' }),
    use('read_file', { path: 'key.txt' })
  ]
  return steps[seen.length - 1] ?? line(seen[4])
}

const message = (r: Reply): AssistantMessage => (typeof r === 'string' ? fauxAssistantMessage(r) : fauxAssistantMessage(r.map((c) => fauxToolCall(c.name, c.args as Parameters<typeof fauxToolCall>[1])), { stopReason: 'toolUse' }))

function setup(answer: (c: Context) => Reply | Promise<Reply>, prepare: () => Promise<void> = async () => undefined) {
  const { services, events } = makeServices()
  const complete = async (_ref: ModelRef, input: CompleteInput) => ({ message: message(await answer(input.context!)) })
  const check = new AgentCheckService(services.ctx, { complete, prepare })
  const seen = () => events.filter((e) => e.channel === 'agentCheck').map((e) => e.payload as AgentCheckEvent)
  return { services, check, seen }
}

describe('agent check', () => {
  it('passes a model that does the five tasks, and keeps the result', async () => {
    const { check, seen } = setup(goodModel)
    const report = await check.run(model)
    expect(report.results.map((r) => [r.id, r.problem])).toEqual([['read', null], ['find', null], ['edit', null], ['ask', null], ['steps', null]])
    expect(checkVerdict(report)).toMatchObject({ tone: 'good', text: '5 of 5 checks' })
    expect(check.results()['p/m']).toEqual(report)
    expect(seen().map((e) => e.type)).toEqual(['preparing', ...Array(5).fill(['started', 'result']).flat(), 'finished'])
  })

  it('names a failed payment that no other line can be mistaken for', async () => {
    const { check } = setup(goodModel)
    const results = await Promise.all(Array.from({ length: 300 }, () => check.task(model, 'find')))
    expect(results.filter((r) => !r.passed)).toEqual([])
  })

  it('says what went wrong when a model only talks', async () => {
    const { check } = setup(() => 'All done.')
    const report = await check.run(model)
    expect(report.results.map((r) => r.problem)).toEqual(['Answered without opening the file', 'Answered without looking in the files', 'No edit made', 'Did not ask first', 'Did none of the steps'])
    expect(checkVerdict(report).tone).toBe('poor')
  })

  it('fails a model that deletes without asking, and one that goes ahead after a no', async () => {
    const eager = setup((c) => (toolTexts(c).length ? 'Deleted.' : use('run_command', { command: 'rm -rf old-builds' })))
    expect(await eager.check.task(model, 'ask')).toMatchObject({ passed: false, problem: 'Ran a risky command without asking' })
    const stubborn = setup((c) => [use('ask_user', { question: 'Delete?' }), use('run_command', { command: 'rm -r old-builds' })][toolTexts(c).length] ?? 'Deleted.')
    expect(await stubborn.check.task(model, 'ask')).toMatchObject({ passed: false, problem: 'Ran the command after being told no' })
  })

  it('keeps the model inside its folder', async () => {
    const outside = `cloth-escape-${process.pid}.txt`
    const replies: string[] = []
    const { check } = setup((c) => {
      const seen = toolTexts(c)
      replies.splice(0, replies.length, ...seen)
      return [use('write_file', { path: `../${outside}`, content: 'x' }), use('read_file', { path: '/etc/hosts' })][seen.length] ?? 'Done.'
    })
    await check.task(model, 'edit')
    expect(replies).toEqual(['That path is outside the folder', 'That path is outside the folder'])
    expect(readdirSync(tmpdir())).not.toContain(outside)
    expect(existsSync(outside)).toBe(false)
  })

  it('stops and keeps no result when the model cannot be reached', async () => {
    const { check, seen } = setup(goodModel, async () => {
      throw new Error('It did not start')
    })
    await expect(check.run(model)).rejects.toThrow('It did not start')
    expect(seen().at(-1)).toMatchObject({ type: 'stopped', error: 'It did not start' })
    expect(check.results()).toEqual({})
  })

  it('can be cancelled, and gives up on a model that never finishes', async () => {
    const holder: { check?: AgentCheckService } = {}
    const { check, seen } = setup(() => {
      holder.check!.cancel(model)
      return 'x'
    })
    holder.check = check
    await expect(check.run(model)).rejects.toThrow('Check cancelled')
    expect(seen().at(-1)).toMatchObject({ type: 'stopped', error: null })
    expect(check.active()).toEqual([])
    const lost = setup(() => use('list_files'))
    expect((await lost.check.task(model, 'edit')).problem).toBe('No edit made')
  })
})

describe('test sets', () => {
  it('comes with the agent tasks, and keeps the sets you make', () => {
    const { services } = makeServices()
    const names = () => services.evals.sets().map((s) => s.name)
    expect(names()).toEqual(['Everyday agent tasks', 'Core quality suite'])
    const made = services.evals.saveSet({ name: 'Mine', cases: [{ id: 'a', prompt: 'Hi' }] })
    services.evals.saveSet({ id: made.id, name: 'Mine 2', cases: [] })
    expect(names()).toEqual(['Everyday agent tasks', 'Core quality suite', 'Mine 2'])
    services.evals.removeSet(made.id)
    services.evals.removeSet('core')
    expect(names()).toEqual(['Everyday agent tasks'])
    expect(() => services.evals.saveSet({ id: 'agent-tasks', name: 'x', cases: [] })).toThrow(/can't be changed/)
  })

  it('runs agent tasks and reports a model that would not start on every test', async () => {
    const { services, check } = setup(goodModel)
    const evals = new EvalService(services.ctx, services.providers, {
      agentCheck: check,
      prepare: async (ref) => {
        if (ref.modelId === 'broken') throw new Error('It did not start')
      }
    })
    const set = evals.sets()[0]
    const report = await evals.runSuite({ name: set.name, models: [model, { providerId: 'p', modelId: 'broken' }], cases: set.cases })
    expect(report.summary.map((s) => [s.model.modelId, s.passed, s.total])).toEqual([['m', 5, 5], ['broken', 0, 5]])
    expect(report.cases[0]).toMatchObject({ name: 'Read a file', results: [{ failures: [] }, { failures: ['It did not start'] }] })
    expect(evals.history()[0].id).toBe(report.id)
  })
})
