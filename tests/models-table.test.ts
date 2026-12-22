import { describe, expect, it } from 'vitest'
import { priceCell, sameModel, sortRows, type Row } from '../src/renderer/src/pages/models/table'

const row = (id: string, provider: string, over: Partial<Row> = {}): Row =>
  ({ key: `${provider}:${id}`, id, caps: ['tools'], ctx: 128_000, price: { input: 1, output: 2 }, free: false, provider: { name: provider, enabled: true }, ...over }) as Row
const ids = (rows: Row[]) => rows.map((r) => r.id)

describe('the Models Library table', () => {
  it('sorts names with numbers in order and the same model by provider', () => {
    const rows = [row('qwen3-30b', 'B'), row('qwen3-4b', 'Z'), row('qwen3-4b', 'A')]
    expect(sortRows(rows, { key: 'id', dir: 1 }).map((r) => r.key)).toEqual(['A:qwen3-4b', 'Z:qwen3-4b', 'B:qwen3-30b'])
  })

  it('sorts local models as free and keeps unknown prices last both ways', () => {
    const rows = [row('unknown', 'A', { price: null }), row('dear', 'A', { price: { input: 5, output: 25 } }), row('local', 'PC', { free: true, price: null }), row('cheap', 'A', { price: { input: 0.1, output: 0.4 } })]
    expect(ids(sortRows(rows, { key: 'input', dir: 1 }))).toEqual(['local', 'cheap', 'dear', 'unknown'])
    expect(ids(sortRows(rows, { key: 'output', dir: -1 }))).toEqual(['dear', 'cheap', 'local', 'unknown'])
  })

  it('keeps models with no context size last both ways', () => {
    const rows = [row('none', 'A', { ctx: null }), row('small', 'A', { ctx: 8_000 }), row('big', 'A', { ctx: 1_000_000 })]
    expect(ids(sortRows(rows, { key: 'ctx', dir: -1 }))).toEqual(['big', 'small', 'none'])
    expect(ids(sortRows(rows, { key: 'ctx', dir: 1 }))).toEqual(['small', 'big', 'none'])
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
})
