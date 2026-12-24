import { describe, expect, it } from 'vitest'
import { localPlan, memoryRoom, roomGB } from '../src/shared/local-plan'
import type { Hardware, LemonadeModel } from '../src/shared/types'
import { makeServices } from './helpers'

const mac = (gb: number): Hardware => ({ gpus: [{ name: 'Apple M2 Pro GPU', totalMiB: gb * 1024 * 0.7, freeMiB: null, vendor: 'apple' }], ramMiB: gb * 1024, recommendedBackend: 'metal', source: 'system' })
const pc = (gpuGB: number, ramGB: number): Hardware => ({ gpus: gpuGB ? [{ name: 'Radeon RX', totalMiB: gpuGB * 1024, freeMiB: null, vendor: 'amd' }] : [], ramMiB: ramGB * 1024, recommendedBackend: 'vulkan', source: 'system' })
const lem = (id: string, sizeGB: number, more: Partial<LemonadeModel> = {}): LemonadeModel => ({ id, sizeGB, recipe: 'llamacpp', downloaded: false, loaded: false, suggested: true, labels: ['tool-calling'], ...more })

const { services } = makeServices()
const featured = services.runs.featuredModels()
const runners = services.runs.list()

describe('models that fit this computer', () => {
  it('never offers or recommends one that is too big', () => {
    for (const hardware of [mac(8), mac(16), mac(64), pc(4, 16), pc(24, 32), pc(0, 8)]) {
      const plan = localPlan({ hardware, featured, runners, lemonade: [lem('Tiny', 0.6), lem('Mid-GGUF', 5), lem('Huge', 60), lem('Had', 55, { downloaded: true })] })
      const limit = roomGB(memoryRoom(hardware))
      expect(plan.choices.every((c) => c.needGB <= limit)).toBe(true)
      expect(plan.best!.needGB).toBeLessThanOrEqual(limit)
      expect(plan.tooBig).toBeGreaterThan(0)
    }
  })

  it('prefers a model that is already here over a download', () => {
    const plan = localPlan({ hardware: mac(16), featured, runners, lemonade: [lem('Here-GGUF', 5, { downloaded: true }), lem('Tiny', 0.6, { downloaded: true }), lem('Other', 6)] })
    expect(plan.best).toMatchObject({ name: 'Here', installed: true, downloadGB: null })
  })

  it('offers a download with its size when nothing is here', () => {
    const best = localPlan({ hardware: mac(16), featured, runners, lemonade: [] }).best
    expect(best).toMatchObject({ installed: false, source: 'runner' })
    expect(best!.downloadGB).toBeGreaterThan(1)
  })

  it('has nothing to offer when nothing fits, and skips models that cannot chat', () => {
    const plan = localPlan({ hardware: pc(0, 2), featured, runners, lemonade: [lem('Embed', 0.1, { labels: ['embeddings'], downloaded: true })] })
    expect(plan.best).toBeNull()
    expect(plan.choices).toEqual([])
  })
})
