import { describe, expect, it } from 'vitest'
import { localPlan } from '../src/shared/local-plan'
import type { Hardware, HubModel, LemonadeModel, LemonadeStatus, SystemUsage } from '../src/shared/types'
import { joinFound } from '../src/renderer/src/pages/models/find'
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
      ['Qwen3-4B', ['Lemonade', 'Hugging Face'], 'unsloth'],
      ['Qwen3-4B', ['Hugging Face'], 'bartowski']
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

  it('splits what is used between loaded models and other apps', () => {
    const usage = { ramTotalMiB: 16 * 1024, ramUsedMiB: 10 * 1024, gpu: null, loaded: [{ id: 'a', name: 'Bonsai', aboutMiB: 4 * 1024 }] } as unknown as SystemUsage
    const now = memoryNow({ hardware: mac, usage, status: { loadedModels: [] } as unknown as LemonadeStatus, models: [], config: null })
    expect(now).toMatchObject({ totalGB: 16, freeGB: 6, otherGB: 6, onCard: false, loaded: [{ key: 'r:a', name: 'Bonsai', gb: 4 }] })
  })
})
