import { afterEach, describe, expect, it, vi } from 'vitest'
import { recall, remember } from '../src/renderer/src/lib/prefs'

const store = new Map<string, string>()
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k)
}
vi.stubGlobal('localStorage', storage)
afterEach(() => {
  store.clear()
  vi.restoreAllMocks()
})

describe('remember and recall', () => {
  it('saves, reads and removes a value', () => {
    remember('cloth.page', 'chat')
    expect(recall('cloth.page')).toBe('chat')
    remember('cloth.page', null)
    expect(recall('cloth.page')).toBeNull()
  })

  it('logs a full storage instead of throwing', () => {
    const say = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    expect(() => remember('cloth.draft.a', 'x'.repeat(10))).not.toThrow()
    expect(say).toHaveBeenCalledWith('[cloth] saving cloth.draft.a failed: QuotaExceededError')
  })

  it('reads nothing when storage is blocked', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(storage, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    expect(recall('cloth.page')).toBeNull()
  })
})
