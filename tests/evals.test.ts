import { fauxAssistantMessage } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import { describe, expect, it } from 'vitest'
import { EvalService } from '../src/main/evals'
import type { ProviderService } from '../src/main/providers/providers'
import { problemOf, whatIsChecked } from '../src/shared/evals'
import { makeServices, until } from './helpers'

const model = { providerId: 'p', modelId: 'm' }

function evalsWith(answer: (prompt: string, signal?: AbortSignal) => Promise<string>, prepare?: () => Promise<void>) {
  const { services } = makeServices()
  const providers = { list: () => [], complete: async (_ref: unknown, o: { prompt: string; signal?: AbortSignal }) => ({ text: await answer(o.prompt, o.signal) }) }
  return new EvalService(services.ctx, providers as unknown as ProviderService, { prepare })
}

describe('test sets', () => {
  it('says what went wrong for each failed test', async () => {
    const evals = evalsWith(async (prompt) => {
      if (prompt === 'broken') throw new Error('The server hung up')
      return prompt === 'empty' ? '  ' : 'It is Paris'
    })
    const report = await evals.runSuite({
      name: 'Mine',
      models: [model],
      cases: [
        { id: 'a', prompt: 'capital', contains: ['Paris'] },
        { id: 'b', prompt: 'empty' },
        { id: 'c', prompt: 'broken' },
        { id: 'd', prompt: 'capital', contains: ['Rome'] }
      ]
    })
    const problems = report.cases.map((c) => problemOf(c.results[0]))
    expect(problems.slice(0, 3)).toEqual([null, 'The answer was empty', 'The server hung up'])
    expect(problems[3]).toContain('Rome')
    expect(report.summary[0]).toMatchObject({ passed: 1, total: 4 })
    expect(evals.history()[0].id).toBe(report.id)
  })

  it('reports a model that could not be started instead of asking it', async () => {
    let asked = 0
    const evals = evalsWith(async () => `${++asked}`, async () => {
      throw new Error('Not enough memory')
    })
    const report = await evals.runSuite({ name: 'Mine', models: [model], cases: [{ id: 'a', prompt: 'hi' }] })
    expect(problemOf(report.cases[0].results[0])).toBe('Not enough memory')
    expect(asked).toBe(0)
  })

  it('can be cancelled, keeps no report, and can run again', async () => {
    let hang = true
    let asked = 0
    const evals = evalsWith((_prompt, signal) => (asked++, hang ? new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')))) : Promise.resolve('ok')))
    const run = evals.runSuite({ name: 'Mine', models: [model], cases: [{ id: 'a', prompt: 'hi' }] })
    await until(() => asked === 1)
    await expect(evals.runSuite({ name: 'Two', models: [model], cases: [{ id: 'a', prompt: 'hi' }] })).rejects.toThrow('already running')
    evals.cancel()
    await expect(run).rejects.toThrow('Test cancelled')
    expect(evals.history()).toEqual([])
    hang = false
    expect((await evals.runSuite({ name: 'Mine', models: [model], cases: [{ id: 'a', prompt: 'hi' }] })).summary[0].passed).toBe(1)
  })

  it('saves, changes and removes your own sets, and keeps the one that comes with Cloth', () => {
    const evals = evalsWith(async () => '')
    const [builtin] = evals.sets()
    const mine = evals.saveSet({ name: ' Mine ', cases: [{ id: 'a', prompt: 'hi' }] })
    expect(evals.saveSet({ ...mine, name: 'Renamed' }).id).toBe(mine.id)
    expect(evals.sets().filter((s) => s.id === mine.id).map((s) => s.name)).toEqual(['Renamed'])
    expect(() => evals.saveSet({ ...builtin, name: 'x' })).toThrow(/comes with Cloth/)
    evals.removeSet(builtin.id)
    expect(evals.removeSet(mine.id).map((s) => s.id)).toContain(builtin.id)
    expect(evals.sets().some((s) => s.id === mine.id)).toBe(false)
  })

  it('describes in words what a test checks', () => {
    expect(whatIsChecked({ id: 'a', prompt: 'p' })).toBe('Only that the model answers.')
    expect(whatIsChecked({ id: 'a', prompt: 'p', contains: ['Paris'], jsonValid: true })).toBe('The answer includes “Paris”, is valid JSON.')
  })
})

describe('one-shot calls with tools', () => {
  it('does not ask again when a thinking model answers with only a tool call', async () => {
    const { services } = makeServices()
    const faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux-tool' })
    faux.setResponses([fauxAssistantMessage([{ type: 'thinking', thinking: 'I should read it' }, { type: 'toolCall', id: 't1', name: 'read_file', arguments: { path: 'a.txt' } }], { stopReason: 'toolUse' }), fauxAssistantMessage('again')])
    try {
      const provider = services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
      await services.providers.complete({ providerId: provider.id, modelId: 'faux-1' }, { prompt: 'read a.txt' })
      expect(faux.state.callCount).toBe(1)
    } finally {
      faux.unregister()
    }
  })
})
