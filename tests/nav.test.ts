import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prefs', () => ({ remember: () => undefined }))

interface Nav {
  PAGE_NAV: { page: string; matches: string[] }[]
  PAGE_PLACES: { page: string }[]
  placeOf(page: string): string
}

interface Preload {
  PAGE_LOADERS: Record<string, unknown>
  isPage(id: string | null): boolean
}

const loadMod = <T>(path: string): Promise<T> => import(path)
const { PAGE_NAV, PAGE_PLACES, placeOf } = await loadMod<Nav>('../src/renderer/src/lib/nav')
const { PAGE_LOADERS, isPage } = await loadMod<Preload>('../src/renderer/src/lib/preload')

describe('where pages live', () => {
  it('every page a user could have saved still opens, belongs to one sidebar entry, and can be found by name', () => {
    const saved = ['dashboard', 'chat', 'boards', 'knowledge', 'memories', 'skills', 'agents', 'workflows', 'providers', 'run', 'arena', 'evals', 'design', 'settings', 'swatches']
    expect(Object.keys(PAGE_LOADERS).sort()).toEqual([...saved].sort())
    for (const page of saved) {
      expect(isPage(page), page).toBe(true)
      expect(PAGE_NAV.filter((n) => n.matches.includes(page)), page).toHaveLength(1)
    }
    expect(PAGE_PLACES.map((p) => p.page).sort()).toEqual(saved.filter((p) => p !== 'chat' && p !== 'evals').sort())
  })

  it('says where a page is, using the sidebar’s names', () => {
    expect(placeOf('skills')).toBe('Library › Skills')
    expect(placeOf('dashboard')).toBe('Settings › Usage')
    expect(placeOf('boards')).toBe('Boards')
  })
})

describe('Settings on a computer', () => {
  it('opens over the page you were on, and going anywhere closes it', async () => {
    vi.resetModules()
    vi.stubGlobal('window', { cloth: { platform: 'darwin', onEvent: () => () => undefined }, addEventListener: () => undefined })
    vi.stubGlobal('localStorage', { getItem: () => 'boards', setItem: () => undefined, removeItem: () => undefined })
    const { useApp } = await loadMod<{ useApp: { getState(): { page: string; settingsOpen: boolean; setPage(p: string): void } } }>('../src/renderer/src/lib/store')
    useApp.getState().setPage('settings')
    expect(useApp.getState()).toMatchObject({ page: 'boards', settingsOpen: true })
    useApp.getState().setPage('chat')
    expect(useApp.getState()).toMatchObject({ page: 'chat', settingsOpen: false })
    vi.unstubAllGlobals()
  })
})

describe('the page opened at start', () => {
  const startWith = async (saved: string | null) => {
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'cloth.page' ? saved : null), setItem: () => undefined, removeItem: () => undefined })
    return (await loadMod<{ useApp: { getState(): { page: string } } }>('../src/renderer/src/lib/store')).useApp.getState().page
  }
  it('falls back to Chat for someone who was last on the retired Tools or Extensions page', async () => {
    expect(await startWith('tools')).toBe('chat')
    expect(await startWith('mcp')).toBe('chat')
  })

  beforeAll(() => vi.stubGlobal('window', { cloth: { platform: 'darwin', onEvent: () => () => undefined }, addEventListener: () => undefined }))
  afterAll(() => vi.unstubAllGlobals())

  it('is the saved one, or Chat when that page is gone', async () => {
    expect(await startWith('dashboard')).toBe('dashboard')
    expect(await startWith('inbox')).toBe('chat')
    expect(await startWith('settings')).toBe('chat')
    expect(await startWith('toString')).toBe('chat')
    expect(await startWith(null)).toBe('chat')
  })
})
