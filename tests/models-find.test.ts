import { describe, expect, it } from 'vitest'
import { localPlan } from '../src/shared/local-plan'
import type { Hardware, HubFiles, HubModel, LemonadeModel, LemonadeStatus, SystemUsage } from '../src/shared/types'
import { foundKey, joinFound, modelKey, quantIn, reposOf, searchHits, versionsOf } from '../src/renderer/src/pages/models/find'
import { makeRoom, memoryNow } from '../src/renderer/src/pages/models/room'
import { hubTags, lemonadeTags } from '../src/renderer/src/pages/models/tags'

const mac: Hardware = { gpus: [{ name: 'Apple M2 GPU', totalMiB: 11 * 1024, freeMiB: null, vendor: 'apple' }], ramMiB: 16 * 1024, recommendedBackend: 'metal', source: 'system' }
const lemon = (id: string, over: Partial<LemonadeModel> = {}): LemonadeModel => ({ id, sizeGB: 3, recipe: 'llamacpp', downloaded: false, loaded: false, suggested: true, labels: ['tool-calling'], ...over })
const hub = (id: string, over: Partial<HubModel> = {}): HubModel => ({ id, author: id.split('/')[0], name: id.split('/')[1], downloads: 10, likes: 1, gated: false, params: 4e9, contextLength: 32768, reasoning: null, ...over }) as HubModel

const join = (query: string, catalog: LemonadeModel[], found: HubModel[]) => joinFound({ query, catalog, hub: found, plan: localPlan({ hardware: mac, runners: [], featured: [], lemonade: catalog }) })

describe('searching Lemonade and Hugging Face at once', () => {
  it('shows a model that is on both once, with both sources', () => {
    const found = join('qwen', [lemon('Qwen3-4B-GGUF', { checkpoint: 'unsloth/Qwen3-4B-GGUF:Q4_K_M' })], [hub('unsloth/Qwen3-4B-GGUF', { reasoning: 'toggle' }), hub('bartowski/Qwen3-4B-GGUF')])
    expect(found.map((f) => [f.name, f.on, f.maker])).toEqual([
      ['Qwen3-4B', ['Lemonade', 'Hugging Face'], 'unsloth']
    ])
    expect(found[0]).toMatchObject({ sizeGB: 3, tags: ['chat', 'tools', 'thinking'] })
  })

  it('joins by name when Lemonade does not say which repository it uses', () => {
    const found = join('gemma', [lemon('Gemma-3-4b-it-GGUF')], [hub('ggml-org/gemma-3-4b-it-GGUF')])
    expect(found).toHaveLength(1)
    expect(found[0].on).toEqual(['Lemonade', 'Hugging Face'])
  })

  it('leaves out models that are already here, and ones the words do not match', () => {
    expect(join('qwen', [lemon('Qwen3-4B-GGUF', { downloaded: true }), lemon('Gemma-GGUF')], [])).toEqual([])
  })

  it('marks a model as too big only when even a small version would not fit', () => {
    const found = join('llama', [], [hub('meta/Llama-405B-GGUF', { params: 405e9 }), hub('meta/Llama-8B-GGUF', { params: 8e9 }), hub('meta/Llama-X-GGUF', { params: null })])
    expect(found.map((f) => f.place)).toEqual(['too-big', null, null])
  })
})

describe('one model, all its versions', () => {
  const file = (quant: string, size: number, over = {}) => ({ quant, files: [{ path: `${quant}.gguf`, size }], size, fit: 'gpu' as const, needGB: 1, recommended: false, ...over })
  const files = (repo: string, groups: HubFiles['groups']): HubFiles => ({ repo, groups, projectors: [] })

  it('reads the version out of a name, and treats names that differ only by it as one model', () => {
    expect(['unsloth/Qwen3.5-9B-GGUF:Qwen3.5-9B-UD-Q4_K_XL.gguf', 'Qwen3.5-9B-Q4-K-M', 'a:Q4_0', 'Bonsai-2-27B-PTQ1_0', 'x-F16.gguf', 'Qwen3-4B'].map(quantIn)).toEqual(['UD-Q4_K_XL', 'Q4_K_M', 'Q4_0', 'PTQ1_0', 'F16', null])
    expect(new Set(['Qwen3.5-9B-GGUF', 'Qwen3.5 9B', 'user.Qwen3.5-9B-Q4-K-M', 'Qwen_Qwen3.5-9B-GGUF'].map(modelKey)).size).toBe(1)
    expect(new Set(['Qwen3.5-9B', 'Qwen3-9B', 'Qwen3.5-9B-Coder', 'Qwen3.5-0.9B'].map(modelKey)).size).toBe(4)
  })

  it('lists the versions of every uploader once, smallest first, and marks the installed one', () => {
    const [found] = join('qwen', [lemon('Qwen3-4B-GGUF', { checkpoint: 'unsloth/Qwen3-4B-GGUF:Q4_K_M' })], [hub('unsloth/Qwen3-4B-GGUF'), hub('bartowski/Qwen_Qwen3-4B-GGUF')])
    const repos = reposOf(found)
    expect(repos.map((r) => r.id)).toEqual(['unsloth/Qwen3-4B-GGUF', 'bartowski/Qwen_Qwen3-4B-GGUF'])
    const here = [{ key: 'l:mine', name: 'Qwen3-4B-Q8-0', tags: [], on: [], onDisk: true, downloading: false, quant: 'Q8_0' }]
    const versions = versionsOf(found, [
      { hub: repos[0], files: files(repos[0].id, [file('Q4_K_M', 3 * 1024 ** 3), file('Q8_0', 5 * 1024 ** 3)]) },
      { hub: repos[1], files: files(repos[1].id, [file('Q2_K', 1024 ** 3), file('Q8_0', 5 * 1024 ** 3)]) }
    ], here)
    expect(versions.map((v) => [v.name, v.maker, v.installed, v.best])).toEqual([
      ['Q2_K', 'bartowski', null, false],
      ['Q4_K_M', 'unsloth', null, true],
      ['Q8_0', 'unsloth', 'l:mine', false]
    ])
  })

  it('puts an installed version and the ones to download in one result', () => {
    const offers = join('qwen', [], [hub('unsloth/Qwen3-4B-GGUF')])
    const hits = searchHits({ here: [{ key: 'l:Qwen3-4B-Q8-0', name: 'Qwen3-4B-Q8-0', tags: ['chat'], on: ['Lemonade'], onDisk: true, downloading: false }], offers, words: 'qwen', source: 'all', started: {} })
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ on: ['Lemonade', 'Hugging Face'], here: [{ key: 'l:Qwen3-4B-Q8-0' }], found: { hub: { id: 'unsloth/Qwen3-4B-GGUF' } } })
  })
})

describe('what a model is good for', () => {
  it('gives image and search models one tag, and chat models what they can do', () => {
    expect(lemonadeTags(lemon('SDXL', { recipe: 'sd-cpp', labels: ['image'] }))).toEqual(['images'])
    expect(lemonadeTags(lemon('nomic-embed', { labels: ['embeddings'] }))).toEqual(['search'])
    expect(lemonadeTags(lemon('Qwen-VL', { labels: ['vision', 'reasoning', 'tool-calling'] }))).toEqual(['chat', 'tools', 'images', 'thinking'])
    expect(hubTags(hub('nomic-ai/nomic-embed-text-GGUF'))).toEqual(['search'])
    expect(hubTags(hub('Qwen/Qwen2.5-VL-7B-GGUF'))).toEqual(['chat', 'images'])
  })
})

describe('memory', () => {
  const loaded = [
    { key: 'l:small', name: 'Small', gb: 2 },
    { key: 'l:big', name: 'Big', gb: 6 }
  ]

  it('unloads the largest models first, and only as many as it needs', () => {
    expect(makeRoom(3, { freeGB: 4, loaded }, 'l:new')).toEqual([])
    expect(makeRoom(8, { freeGB: 4, loaded }, 'l:new').map((l) => l.name)).toEqual(['Big'])
    expect(makeRoom(11, { freeGB: 4, loaded }, 'l:new').map((l) => l.name)).toEqual(['Big', 'Small'])
  })

  it('unloads nothing when that would still not be enough', () => {
    expect(makeRoom(20, { freeGB: 4, loaded }, 'l:new')).toEqual([])
  })

  const loadedOnce = { ramTotalMiB: 16 * 1024, ramUsedMiB: 10 * 1024, gpu: null, loaded: [{ id: 'a', name: 'Bonsai', aboutMiB: 4 * 1024, onGpu: true }, { id: 'b', name: 'On the CPU', aboutMiB: 1024, onGpu: false }] } as unknown as SystemUsage
  const idle = { loadedModels: [] } as unknown as LemonadeStatus

  it('counts GPU memory and the models in it, not what other apps use', () => {
    const now = memoryNow({ hardware: mac, usage: loadedOnce, status: idle, models: [], config: null })
    const total = mac.gpus[0].totalMiB / 1024
    expect(now).toMatchObject({ totalGB: total, otherGB: 0, gpu: true, loaded: [{ key: 'r:a', name: 'Bonsai', gb: 4 }] })
    expect(now.freeGB).toBeCloseTo(total - 4)
  })

  it('counts all memory, with other apps, when there is no GPU', () => {
    const now = memoryNow({ hardware: { ...mac, gpus: [] }, usage: loadedOnce, status: idle, models: [], config: null })
    expect(now).toMatchObject({ totalGB: 16, freeGB: 6, otherGB: 5, gpu: false })
    expect(now.loaded.map((l) => l.name)).toEqual(['Bonsai', 'On the CPU'])
  })
})

describe('the Search models list', () => {
  const have = { key: 'l:Qwen3-4B-GGUF', name: 'Qwen3-4B', tags: ['chat' as const], on: ['Lemonade' as const], onDisk: true, downloading: false }
  const offers = joinFound({ query: 'qwen', catalog: [lemon('Qwen3-8B-GGUF')], hub: [hub('someone/Qwen-Tiny-GGUF')], plan: null })
  const names = (o: Partial<Parameters<typeof searchHits>[0]>) => searchHits({ here: [have], offers, words: 'qwen', source: 'all', started: {}, ...o }).map((h) => h.name)

  it('puts matching installed models first, then what can be downloaded', () => {
    expect(names({})[0]).toBe('Qwen3-4B')
    expect(names({})).toHaveLength(3)
    expect(names({ words: 'gemma', offers: [] })).toEqual([])
  })

  it('shows one source when asked', () => {
    expect(names({ source: 'Hugging Face' })).toEqual(['Qwen-Tiny'])
  })

  it('without a search leaves installed models out, except what is downloading or was just downloaded', () => {
    expect(names({ words: '', offers: [] })).toEqual([])
    expect(names({ words: '', offers: [], here: [{ ...have, onDisk: false, downloading: true }] })).toEqual(['Qwen3-4B'])
    expect(names({ words: '', offers: [], started: { [have.key]: ['Lemonade'] } })).toEqual(['Qwen3-4B'])
  })

  it('shows a model once while it downloads', () => {
    const found = offers.find((f) => f.catalog)!
    expect(names({ here: [{ ...have, key: foundKey(found)!, name: found.name, onDisk: false, downloading: true }] }).filter((n) => n === found.name)).toHaveLength(1)
  })
})
