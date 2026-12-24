import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatSession } from '@shared/types'

const storageMap = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => storageMap.get(k) ?? null,
  setItem: (k: string, v: string) => void storageMap.set(k, v),
  removeItem: (k: string) => void storageMap.delete(k)
})

vi.mock('@/lib/prefs', () => ({
  recall: (k: string) => storageMap.get(k) ?? null,
  remember: (k: string, v: string | null) => {
    if (v === null) storageMap.delete(k)
    else storageMap.set(k, v)
  }
}))

vi.mock('@/components/ui', () => ({
  chooseAction: vi.fn(async () => 'cancel')
}))

const invokeMock = vi.fn<(...args: unknown[]) => Promise<{ ok: boolean; value?: unknown; error?: string }>>()
vi.stubGlobal('window', {
  matchMedia: () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  }),
  cloth: {
    platform: 'darwin',
    invoke: (...args: unknown[]) => invokeMock(...args),
    onEvent: () => () => undefined
  }
})

interface ThreadsStore {
  getState(): {
    sessions: ChatSession[]
    activeId: string | null
    create(projectId?: string | null): Promise<ChatSession | undefined>
    setActiveId(id: string | null, opts?: { openPage?: boolean; mobileOpen?: boolean }): void
    setDraftPresent(id: string, present: boolean): void
    markKept(id: string): void
    showGroup(group: string): void
    archive(id: string, on: boolean): Promise<void>
  }
  setState(patch: Record<string, unknown>): void
}

interface AppStore {
  getState(): { setPage(p: string): void }
  setState(patch: Record<string, unknown>): void
}

interface RuntimeStore {
  setState(patch: Record<string, unknown>): void
}

const loadMod = (p: string): Promise<Record<string, any>> => import(p)
const threadsMod = await loadMod('../src/renderer/src/lib/threads')
const storeMod = await loadMod('../src/renderer/src/lib/store')
const runtimeMod = await loadMod('../src/renderer/src/lib/chatRuntime')
const preloadMod = await loadMod('../src/renderer/src/lib/preload')

const ensureThreadsBridge = threadsMod.ensureThreadsBridge as () => void
const groupShown = threadsMod.groupShown as (st: unknown) => string
const newChatHere = threadsMod.newChatHere as () => Promise<ChatSession | undefined>
const isEmptyEphemeralChat = threadsMod.isEmptyEphemeralChat as (
  session: ChatSession | undefined,
  opts: { isEphemeral: boolean; hasDraft: boolean; running: boolean }
) => boolean
const useThreads = threadsMod.useThreads as ThreadsStore
const useApp = storeMod.useApp as AppStore
const useChatRuntime = runtimeMod.useChatRuntime as RuntimeStore
const ensurePageLoaded = preloadMod.ensurePageLoaded as (p: string) => Promise<void>
const getLoadedPage = preloadMod.getLoadedPage as (p: string) => unknown
const isPageLoaded = preloadMod.isPageLoaded as (p: string) => boolean
const PAGE_LOADERS = preloadMod.PAGE_LOADERS as Record<string, () => Promise<unknown>>
const originalSettingsLoader = PAGE_LOADERS.settings

function makeSession(overrides: Partial<ChatSession> = {}): ChatSession {
  return {
    id: overrides.id ?? 'ses_new',
    title: 'New chat',
    model: null,
    systemPrompt: '',
    collectionIds: [],
    knowledgeEnabled: false,
    skillsEnabled: false,
    webEnabled: false,
    customTools: false,
    workspace: null,
    permissions: 'manual',
    fileAccess: 'read',
    shell: false,
    autoApprove: 'none',
    subagents: false,
    codeIntel: false,
    imagesEnabled: false,
    computerUse: false,
    thinking: 'off',
    projectId: null,
    container: null,
    mcpServers: null,
    disabledTools: [],
    skillsOff: [],
    skillsAlways: [],
    agentId: null,
    autoTiers: false,
    contextLimit: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('page preloading', () => {
  it('marks preloaded pages as loaded and deduplicates concurrent loads', async () => {
    const original = PAGE_LOADERS.tools
    let calls = 0
    PAGE_LOADERS.tools = async () => {
      calls += 1
      return {}
    }
    try {
      expect(isPageLoaded('chat')).toBe(true)
      expect(isPageLoaded('tools')).toBe(false)
      await Promise.all([ensurePageLoaded('tools'), ensurePageLoaded('tools')])
      expect(calls).toBe(1)
      expect(isPageLoaded('tools')).toBe(true)
      await ensurePageLoaded('tools')
      expect(calls).toBe(1)
    } finally {
      PAGE_LOADERS.tools = original
    }
  })

  it('allows retrying if a page loader fails once', async () => {
    const original = PAGE_LOADERS.evals
    let calls = 0
    PAGE_LOADERS.evals = async () => {
      calls += 1
      if (calls === 1) throw new Error('chunk error')
      return {}
    }
    try {
      await expect(ensurePageLoaded('evals')).rejects.toThrow('chunk error')
      expect(isPageLoaded('evals')).toBe(false)
      await expect(ensurePageLoaded('evals')).resolves.toBeUndefined()
      expect(isPageLoaded('evals')).toBe(true)
      expect(calls).toBe(2)
    } finally {
      PAGE_LOADERS.evals = original
    }
  })

  it('stores resolved page components synchronously for instant tab switching without Suspense', async () => {
    const origMemories = PAGE_LOADERS.memories
    const origArena = PAGE_LOADERS.arena
    const FakeMemoriesPage = () => null
    const FakeEvalsPage = () => null
    PAGE_LOADERS.memories = async () => ({ MemoriesPage: FakeMemoriesPage })
    PAGE_LOADERS.arena = async () => ({ EvalsPage: FakeEvalsPage })
    try {
      expect(getLoadedPage('memories')).toBeNull()
      await ensurePageLoaded('memories')
      expect(getLoadedPage('memories')).toBe(FakeMemoriesPage)
      await ensurePageLoaded('arena')
      expect(getLoadedPage('arena')).toBe(FakeEvalsPage)
      expect(getLoadedPage('evals')).toBe(FakeEvalsPage)
    } finally {
      PAGE_LOADERS.memories = origMemories
      PAGE_LOADERS.arena = origArena
    }
  })
})

describe('ephemeral empty chat cleanup', () => {
  let createdSeq = 0
  let removedIds: string[] = []
  let messagesBySession: Record<string, unknown[]> = {}

  beforeEach(() => {
    PAGE_LOADERS.settings = async () => ({})
    storageMap.clear()
    createdSeq = 0
    removedIds = []
    messagesBySession = {}
    invokeMock.mockReset()
    invokeMock.mockImplementation(async (path, rawArgs) => {
      const args = Array.isArray(rawArgs) ? rawArgs : []
      if (path === 'chat.create') {
        const input = (args[0] ?? {}) as { projectId?: string | null }
        const s = makeSession({ id: `ses_${++createdSeq}`, projectId: input.projectId ?? null })
        return { ok: true, value: s }
      }
      if (path === 'chat.messages') {
        const id = String(args[0] ?? '')
        return { ok: true, value: messagesBySession[id] ?? [] }
      }
      if (path === 'chat.remove') {
        removedIds.push(String(args[0] ?? ''))
        return { ok: true, value: true }
      }
      if (path === 'chat.update') {
        const id = String(args[0] ?? '')
        const patch = (args[1] ?? {}) as Partial<ChatSession>
        const cur = useThreads.getState().sessions.find((s) => s.id === id) ?? makeSession({ id })
        return { ok: true, value: { ...cur, ...patch } }
      }
      return { ok: true, value: null }
    })

    const existing = makeSession({ id: 'ses_existing', title: 'Existing topic', preview: 'hello' })
    useChatRuntime.setState({ runningIds: [], approvals: [], questions: [] })
    useApp.setState({ page: 'chat', activeChatId: existing.id })
    useThreads.setState({
      sessions: [existing],
      projects: [],
      loaded: true,
      activeId: existing.id,
      mobileOpen: false,
      filter: '',
      picked: null,
      ephemeralIds: [],
      draftPresentIds: []
    })
    ensureThreadsBridge()
  })

  afterEach(() => {
    PAGE_LOADERS.settings = originalSettingsLoader
    vi.restoreAllMocks()
  })

  it('evaluates isEmptyEphemeralChat strictly', () => {
    const base = makeSession({ id: 's1' })
    expect(isEmptyEphemeralChat(base, { isEphemeral: true, hasDraft: false, running: false })).toBe(true)
    expect(isEmptyEphemeralChat(base, { isEphemeral: false, hasDraft: false, running: false })).toBe(false)
    expect(isEmptyEphemeralChat(base, { isEphemeral: true, hasDraft: true, running: false })).toBe(false)
    expect(isEmptyEphemeralChat(base, { isEphemeral: true, hasDraft: false, running: true })).toBe(false)
    expect(isEmptyEphemeralChat(makeSession({ title: 'Named' }), { isEphemeral: true, hasDraft: false, running: false })).toBe(false)
    expect(isEmptyEphemeralChat(makeSession({ preview: 'hi' }), { isEphemeral: true, hasDraft: false, running: false })).toBe(false)
  })

  it('auto-deletes an untouched new chat when switching to another chat', async () => {
    const created = await useThreads.getState().create(null)
    expect(created?.id).toBe('ses_1')
    expect(useThreads.getState().sessions.map((s) => s.id)).toContain('ses_1')

    useThreads.getState().setActiveId('ses_existing')
    await vi.waitFor(() => {
      expect(removedIds).toEqual(['ses_1'])
    })
    expect(useThreads.getState().sessions.map((s) => s.id)).toEqual(['ses_existing'])
  })

  it('auto-deletes an untouched new chat when navigating away to another page', async () => {
    const created = await useThreads.getState().create(null)
    expect(created?.id).toBe('ses_1')

    useApp.getState().setPage('settings')
    await vi.waitFor(() => {
      expect(removedIds).toEqual(['ses_1'])
    })
    expect(useThreads.getState().sessions.map((s) => s.id)).toEqual(['ses_existing'])
    expect(useThreads.getState().activeId).toBe('ses_existing')
  })

  it('keeps a new chat when the user has typed something', async () => {
    const created = await useThreads.getState().create(null)
    expect(created?.id).toBe('ses_1')

    useThreads.getState().setDraftPresent('ses_1', true)
    useApp.getState().setPage('settings')
    await Promise.resolve()
    await Promise.resolve()

    expect(removedIds).toEqual([])
    expect(useThreads.getState().sessions.map((s) => s.id)).toContain('ses_1')
  })

  it('deletes a new chat if typed draft is cleared before leaving', async () => {
    const created = await useThreads.getState().create(null)
    expect(created?.id).toBe('ses_1')

    useThreads.getState().setDraftPresent('ses_1', true)
    useThreads.getState().setDraftPresent('ses_1', false)
    useThreads.getState().setActiveId('ses_existing')

    await vi.waitFor(() => {
      expect(removedIds).toEqual(['ses_1'])
    })
    expect(useThreads.getState().sessions.map((s) => s.id)).toEqual(['ses_existing'])
  })

  it('keeps a new chat once marked kept or renamed, even without an active draft', async () => {
    const created = await useThreads.getState().create(null)
    expect(created?.id).toBe('ses_1')

    useThreads.getState().markKept('ses_1')
    useThreads.getState().setActiveId('ses_existing')
    await Promise.resolve()
    await Promise.resolve()

    expect(removedIds).toEqual([])
    expect(useThreads.getState().sessions.map((s) => s.id)).toContain('ses_1')
  })

  it('reuses an existing empty untouched new chat in the same project instead of duplicating', async () => {
    const first = await useThreads.getState().create('proj_1')
    const second = await useThreads.getState().create('proj_1')
    expect(first?.id).toBe('ses_1')
    expect(second?.id).toBe('ses_1')
    expect(createdSeq).toBe(1)
  })

  it('keeps a new chat if backend already has messages', async () => {
    const created = await useThreads.getState().create(null)
    expect(created?.id).toBe('ses_1')
    messagesBySession['ses_1'] = [{ id: 'm1', role: 'user' }]

    useThreads.getState().setActiveId('ses_existing')
    await Promise.resolve()
    await Promise.resolve()

    expect(removedIds).toEqual([])
    expect(useThreads.getState().sessions.map((s) => s.id)).toContain('ses_1')
  })

  describe('which project the sidebar shows', () => {
    const shown = () => groupShown(useThreads.getState())
    beforeEach(() => {
      useThreads.setState({
        projects: [{ id: 'p1' }, { id: 'p2' }],
        sessions: [makeSession({ id: 'one', projectId: 'p1', preview: 'x' }), makeSession({ id: 'two', projectId: 'p2', preview: 'x' })],
        activeId: 'one'
      })
    })

    it('starts a new chat in the project on show, not in the open chat’s project', async () => {
      useThreads.getState().showGroup('p2')
      expect((await newChatHere())?.projectId).toBe('p2')
      useThreads.getState().showGroup('chats')
      expect((await newChatHere())?.projectId).toBeNull()
    })

    it('moves to the project of a chat that is opened', () => {
      useThreads.getState().showGroup('chats')
      useThreads.getState().setActiveId('two')
      expect(shown()).toBe('p2')
    })

    it('stays on the project when its open chat is archived and another chat opens', async () => {
      await useThreads.getState().archive('one', true)
      expect(useThreads.getState().activeId).toBe('two')
      expect(shown()).toBe('p1')
    })
  })
})
