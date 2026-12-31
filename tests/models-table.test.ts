import { describe, expect, it } from 'vitest'
import { localPlan } from '../src/shared/local-plan'
import type { Hardware } from '../src/shared/types'
import { byProvider, canDo, costText, families, jobOf, rowOrder, offerRows, priceCell, sameModel, type Row } from '../src/renderer/src/pages/models/table'

const row = (id: string, provider: string, over: Partial<Row> = {}): Row =>
  ({ key: `${provider}:${id}`, id, name: id, kind: 'cloud', caps: ['tools'], ctx: 128_000, price: { input: 1, output: 2 }, free: false, provider: { name: provider, enabled: true }, ...over }) as Row

describe('the All models page', () => {
  it('puts the models in use first, then sorts names with numbers in order and the same model by provider', () => {
    const rows = [row('qwen3-30b', 'B', { source: 'B' }), row('qwen3-4b', 'Z', { source: 'Z' }), row('qwen3-4b', 'A', { source: 'A' }), row('zephyr', 'A')]
    expect(rowOrder(rows, (r) => (r.id === 'zephyr' ? 0 : 1)).map((r) => r.key)).toEqual(['A:zephyr', 'A:qwen3-4b', 'Z:qwen3-4b', 'B:qwen3-30b'])
  })

  it('groups cloud models by provider and leaves out the ones on this device', () => {
    const at = (id: string, name: string, pid: string) => row(id, name, { provider: { id: pid, name, enabled: true } as Row['provider'] })
    const groups = byProvider([at('m1', 'OpenRouter', 'p2'), at('m2', 'Anthropic', 'p1'), at('m3', 'OpenRouter', 'p2'), { ...at('m4', 'Here', 'p3'), kind: 'runner' } as Row])
    expect(groups.map((g) => [g.name, g.rows.map((r) => r.id)])).toEqual([['Anthropic', ['m2']], ['OpenRouter', ['m1', 'm3']]])
  })

  it('finds the same model at other providers, whatever prefix they add', () => {
    const rows = [row('openai/gpt-5.2', 'OpenRouter'), row('gpt-5.2', 'OpenAI'), row('gpt-5.2-mini', 'OpenAI')]
    expect(sameModel(rows, rows[1]).map((r) => r.key)).toEqual(['OpenRouter:openai/gpt-5.2', 'OpenAI:gpt-5.2'])
  })

  it('writes prices so small ones stay readable', () => {
    const at = (input: number, output: number) => priceCell(row('m', 'A', { price: { input, output } }), 'input')
    expect([at(3, 15), at(0.075, 0.3), at(0.02, 0), at(0, 0), at(0, 5)]).toEqual(['$3.00', '$0.075', '$0.02', 'Free', '$0'])
    expect(priceCell(row('m', 'A', { price: null }), 'input')).toBe('—')
  })

  it('lists models you can download with their size, and marks the ones that are too big', () => {
    const hardware: Hardware = { gpus: [{ name: 'Apple M2 GPU', totalMiB: 11 * 1024, freeMiB: null, vendor: 'apple' }], ramMiB: 16 * 1024, recommendedBackend: 'metal', source: 'system' }
    const model = (id: string, sizeGB: number, downloaded = false) => ({ id, sizeGB, recipe: 'llamacpp', downloaded, loaded: false, suggested: true, labels: ['tool-calling'] })
    const rows = offerRows(localPlan({ hardware, runners: [], featured: [], lemonade: [model('Small-GGUF', 4), model('Huge-GGUF', 40), model('Here-GGUF', 4, true)] }))
    expect(rows.map((r) => [r.name, r.choice?.place === 'too-big', r.choice?.downloadGB])).toEqual([['Small', false, 4], ['Huge', true, 40]])
  })
})

describe('one row for each model', () => {
  it('puts the versions of a model behind one row, the plain one first', () => {
    const at = (id: string) => ({ ...row(id, 'OpenRouter'), provider: { id: 'p', name: 'OpenRouter' } as Row['provider'] })
    const list = families([at('qwen/coder:free'), at('qwen/coder'), at('qwen/coder-2026-09'), at('qwen/coder-30b'), at('claude-opus-5-6')])
    expect(list.map((f) => [f.name, f.versions.map((v) => v.label)])).toEqual([
      ['qwen/coder', ['Standard', '2026-09', 'Free']],
      ['qwen/coder-30b', ['Standard']],
      ['claude-opus-5-6', ['Standard']]
    ])
  })

  it('says what a model is for, what it can do and what it costs', () => {
    expect([jobOf(row('a', 'A')), jobOf(row('b', 'A', { caps: ['image'] })), jobOf(row('c', 'A', { caps: ['embedding'] }))]).toEqual(['chats', 'images', 'document search'])
    expect([canDo(row('a', 'A', { caps: ['reasoning', 'tools'] })), canDo(row('a', 'A', { caps: [] }))]).toEqual(['Tools, Thinking', 'Chat only'])
    expect([costText(row('a', 'A')), costText(row('a', 'A', { price: null })), costText(row('a', 'A', { free: true }))]).toEqual(['$1.00 in, $2.00 out per 1M tokens', 'Paid by use', 'Free'])
  })
})
