import { describe, expect, it } from 'vitest'
import { localPlan } from '../src/shared/local-plan'
import type { Hardware } from '../src/shared/types'
import { costCell, offerRows, priceCell, rowStatus, sameModel, sortRows, type Row } from '../src/renderer/src/pages/models/table'

const row = (id: string, provider: string, over: Partial<Row> = {}): Row =>
  ({ key: `${provider}:${id}`, id, name: id, kind: 'cloud', caps: ['tools'], ctx: 128_000, price: { input: 1, output: 2 }, free: false, provider: { name: provider, enabled: true }, ...over }) as Row
const ids = (rows: Row[]) => rows.map((r) => r.id)

describe('the All models table', () => {
  it('sorts names with numbers in order and the same model by provider', () => {
    const rows = [row('qwen3-30b', 'B'), row('qwen3-4b', 'Z'), row('qwen3-4b', 'A')]
    expect(sortRows(rows, { key: 'id', dir: 1 }).map((r) => r.key)).toEqual(['A:qwen3-4b', 'Z:qwen3-4b', 'B:qwen3-30b'])
  })

  it('sorts local models as free and keeps unknown prices last both ways', () => {
    const rows = [row('unknown', 'A', { price: null }), row('dear', 'A', { price: { input: 5, output: 25 } }), row('local', 'PC', { free: true, price: null }), row('cheap', 'A', { price: { input: 0.1, output: 0.4 } })]
    expect(ids(sortRows(rows, { key: 'cost', dir: 1 }))).toEqual(['local', 'cheap', 'dear', 'unknown'])
    expect(ids(sortRows(rows, { key: 'cost', dir: -1 }))).toEqual(['dear', 'cheap', 'local', 'unknown'])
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

  it('shows the cost of a model, or nothing when nobody set one', () => {
    expect(costCell(row('m', 'A', { price: { input: 3, output: 15 } }))).toBe('$3.00 in, $15.00 out')
    expect(costCell(row('m', 'A', { free: true, price: null }))).toBe('Free')
    expect(costCell(row('m', 'A', { price: null }))).toBeNull()
  })

  it('says what state a model is in, busiest news first', () => {
    const provider = (enabled: boolean) => ({ provider: { name: 'A', enabled } }) as Partial<Row>
    expect(rowStatus(row('m', 'A'), {}).label).toBe('Ready')
    expect(rowStatus(row('m', 'A'), { inUse: true }).label).toBe('In use')
    expect(rowStatus(row('m', 'A', provider(false)), {}).label).toBe('Turned off')
    expect(rowStatus(row('m', 'A'), { inUse: true, starting: true }).label).toBe('Loading')
    expect(rowStatus(row('m', 'A'), { starting: true, downloading: 40 }).label).toBe('Downloading, 40%')
    expect(rowStatus(row('m', 'A'), { downloading: null }).label).toBe('Downloading')
  })

  it('lists models you can download with their size, and marks the ones that are too big', () => {
    const hardware: Hardware = { gpus: [{ name: 'Apple M2 GPU', totalMiB: 11 * 1024, freeMiB: null, vendor: 'apple' }], ramMiB: 16 * 1024, recommendedBackend: 'metal', source: 'system' }
    const model = (id: string, sizeGB: number, downloaded = false) => ({ id, sizeGB, recipe: 'llamacpp', downloaded, loaded: false, suggested: true, labels: ['tool-calling'] })
    const rows = offerRows(localPlan({ hardware, runners: [], featured: [], lemonade: [model('Small-GGUF', 4), model('Huge-GGUF', 40), model('Here-GGUF', 4, true)] }))
    expect(rows.map((r) => [r.name, rowStatus(r, {}).label, r.choice?.downloadGB])).toEqual([['Small', 'Download', 4], ['Huge', 'Too big', 40]])
    expect(ids(sortRows([...rows].reverse(), { key: 'status', dir: 1 }))).toEqual(['Small-GGUF', 'Huge-GGUF'])
  })
})
