import { describe, expect, it, vi } from 'vitest'
import type { LemonadeService } from '../src/main/run/lemonade'
import { loadStartModels } from '../src/main/run/prepare'
import type { RunService } from '../src/main/run/run'

const setup = () => {
  const loaded: string[] = []
  const lemonade: Partial<LemonadeService> = {
    ensureRunning: vi.fn(async () => undefined) as unknown as LemonadeService['ensureRunning'],
    models: async () => [{ id: 'Here', recipe: 'llamacpp', downloaded: true, loaded: false, suggested: false, labels: [] }],
    load: (async (input: { modelName: string }) => void loaded.push(input.modelName)) as unknown as LemonadeService['load'],
    syncProvider: (async () => undefined) as LemonadeService['syncProvider']
  }
  const runs = { list: () => [{ id: 'bonsai' }, { id: 'other' }], ensureRunning: async (id: string, opts?: { exclusiveVram?: boolean }) => void loaded.push(opts?.exclusiveVram ? `${id} alone` : id) }
  return { loaded, services: { lemonade: lemonade as LemonadeService, runs: runs as unknown as RunService } }
}

describe('models that load when Cloth starts', () => {
  it('loads every one, side by side, and goes on when one is gone', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { loaded, services } = setup()
    await loadStartModels(services, ['run-lemonade::Deleted', 'run-lemonade::Here', 'run-bonsai::a', 'run-other::b', 'run-gone::c', 'nonsense'])
    expect(loaded).toEqual(['Here', 'bonsai', 'other'])
  })
})
