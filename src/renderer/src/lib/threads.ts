import { create } from 'zustand'
import { warn, warned } from '@shared/failures'
import type { ChatSession, Project } from '@shared/types'
import { api, onEvent } from './api'
import { useChatRuntime } from './chatRuntime'
import { attempt, useApp } from './store'
import { chooseAction } from '@/components/ui'
import { forgetUnsent, loadUnsent, loadUnsentFiles } from './drafts'
import { isMobile } from './platform'
import { recall, remember } from './prefs'

const COLLAPSED_KEY = 'cloth.projects.collapsed'

export const LOOSE_GROUP = 'chats'

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = recall(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch (err) {
    warn(`parsing ${key}`, err)
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  remember(key, JSON.stringify(value))
}

export function isEmptyEphemeralChat(
  session: ChatSession | undefined,
  opts: { isEphemeral: boolean; hasDraft: boolean; running: boolean }
): boolean {
  if (!session || !opts.isEphemeral || opts.hasDraft || opts.running) return false
  if (session.title !== 'New chat' || session.preview) return false
  if (session.workflow || session.openspec || session.worktree || session.origin) return false
  return true
}

interface ThreadsState {
  sessions: ChatSession[]
  projects: Project[]
  loaded: boolean
  activeId: string | null
  mobileOpen: boolean
  filter: string
  collapsed: string[]
  ephemeralIds: string[]
  draftPresentIds: string[]
  projectDialog: { open: boolean; project: Project | null }

  load(): Promise<void>
  loadProjects(): Promise<void>
  setSessions(fn: ChatSession[] | ((cur: ChatSession[]) => ChatSession[])): void
  setActiveId(id: string | null, opts?: { openPage?: boolean; mobileOpen?: boolean }): void
  setMobileOpen(open: boolean): void
  setFilter(q: string): void
  setCollapsed(id: string, value?: boolean): void
  setDraftPresent(id: string, present: boolean): void
  markKept(id: string): void
  cleanupEphemeral(leavingId?: string | null): Promise<void>
  openProjectDialog(project?: Project | null): void
  closeProjectDialog(): void

  create(projectId?: string | null): Promise<ChatSession | undefined>
  rename(session: ChatSession, title: string): Promise<void>
  archive(id: string, on: boolean): Promise<void>
  remove(id: string): Promise<void>
  destroy(id: string): Promise<void>
  moveTo(session: ChatSession, projectId: string | null): Promise<ChatSession | null>
  saveOrder(ids: string[], clear?: string[]): Promise<void>
  pin(id: string, on: boolean): Promise<void>
  exportChats(ids: string[], name: string): Promise<void>
  replaceSession(s: ChatSession): void
  prependSession(s: ChatSession): void
}

let bridgeWired = false

export function ensureThreadsBridge(): void {
  if (bridgeWired) return
  bridgeWired = true
  onEvent('chat', (e) => {
    if (e.sessionId && (e.type === 'message' || e.type === 'title' || e.type === 'end')) {
      useThreads.getState().markKept(e.sessionId)
    }
    if (e.type === 'end' || e.type === 'setup') {
      void api.chat.list().then((list) => useThreads.setState({ sessions: list, loaded: true }), warned('refreshing threads'))
    }
    if (e.type === 'title') {
      useThreads.setState((st) => ({
        sessions: st.sessions.map((s) => (s.id === e.sessionId ? { ...s, title: e.title } : s))
      }))
    }
  })
  useApp.subscribe((state, prev) => {
    if (prev.page === 'chat' && state.page !== 'chat') {
      void useThreads.getState().cleanupEphemeral()
    }
  })
}

export const useThreads = create<ThreadsState>((set, get) => ({
  sessions: [],
  projects: [],
  loaded: false,
  activeId: recall('cloth.chat') || null,
  mobileOpen: false,
  filter: '',
  collapsed: readJson<string[]>(COLLAPSED_KEY, []),
  ephemeralIds: [],
  draftPresentIds: [],
  projectDialog: { open: false, project: null },

  load: async () => {
    ensureThreadsBridge()
    const list = await api.chat.list()
    const cur = get().activeId
    const nextActive = cur && list.some((s) => s.id === cur) ? cur : (list.find((s) => !s.archivedAt)?.id ?? null)
    set({ sessions: list, loaded: true, activeId: nextActive })
    syncActive(nextActive)
  },

  loadProjects: async () => {
    const list = await api.projects.list().catch(warned('loading projects', [] as Project[]))
    set({ projects: list })
  },

  setSessions: (fn) =>
    set((st) => ({
      sessions: typeof fn === 'function' ? fn(st.sessions) : fn
    })),

  setActiveId: (id, opts) => {
    const prevId = get().activeId
    set((st) => ({
      activeId: id,
      mobileOpen: opts?.mobileOpen ?? st.mobileOpen
    }))
    syncActive(id)
    if (opts?.openPage) useApp.getState().setPage('chat')
    if (prevId && prevId !== id) void get().cleanupEphemeral(prevId)
  },

  setMobileOpen: (mobileOpen) => {
    const curId = get().activeId
    set({ mobileOpen })
    if (!mobileOpen && curId) void get().cleanupEphemeral(curId)
  },

  setFilter: (filter) => set({ filter }),

  setCollapsed: (id, value) => {
    const setIds = new Set(get().collapsed)
    const nextVal = value !== undefined ? value : !setIds.has(id)
    if (nextVal) setIds.add(id)
    else setIds.delete(id)
    const arr = [...setIds]
    writeJson(COLLAPSED_KEY, arr)
    set({ collapsed: arr })
  },

  setDraftPresent: (id, present) =>
    set((st) => {
      const has = st.draftPresentIds.includes(id)
      if (has === present) return st
      return {
        draftPresentIds: present ? [...st.draftPresentIds, id] : st.draftPresentIds.filter((x) => x !== id)
      }
    }),

  markKept: (id) =>
    set((st) => (st.ephemeralIds.includes(id) ? { ephemeralIds: st.ephemeralIds.filter((x) => x !== id) } : st)),

  cleanupEphemeral: async (leavingId) => {
    const id = leavingId ?? get().activeId
    if (!id) return
    const st = get()
    const session = st.sessions.find((s) => s.id === id)
    const hasDraft = st.draftPresentIds.includes(id) || loadUnsent(id).trim().length > 0
    const running = useChatRuntime.getState().runningIds.includes(id)
    if (!isEmptyEphemeralChat(session, { isEphemeral: st.ephemeralIds.includes(id), hasDraft, running })) return

    set((cur) => ({ ephemeralIds: cur.ephemeralIds.filter((x) => x !== id) }))
    const [msgs, files] = await Promise.all([
      api.chat.messages(id).catch(warned('checking chat messages', null)),
      loadUnsentFiles(id)
    ])
    const nowState = get()
    const stillDraft = nowState.draftPresentIds.includes(id) || loadUnsent(id).trim().length > 0
    const nowRunning = useChatRuntime.getState().runningIds.includes(id)
    if (stillDraft || nowRunning || files.length > 0 || msgs === null || msgs.length > 0) return

    try {
      await api.chat.remove(id)
    } catch (err) {
      warn('removing empty chat', err)
      return
    }
    const after = get()
    const rest = after.sessions.filter((s) => s.id !== id)
    const nextActive = after.activeId === id ? (rest.find((s) => !s.archivedAt)?.id ?? null) : after.activeId
    set({
      sessions: rest,
      activeId: nextActive,
      draftPresentIds: after.draftPresentIds.filter((x) => x !== id)
    })
    if (after.activeId === id) syncActive(nextActive)
    setTimeout(() => forgetUnsent(id))
  },

  openProjectDialog: (project = null) => set({ projectDialog: { open: true, project } }),
  closeProjectDialog: () => set((st) => ({ projectDialog: { ...st.projectDialog, open: false } })),

  create: async (projectId = null) => {
    const curState = get()
    const cur = curState.activeId ? curState.sessions.find((s) => s.id === curState.activeId) : undefined
    const curHasDraft = !!cur && (curState.draftPresentIds.includes(cur.id) || loadUnsent(cur.id).trim().length > 0)
    const curEmpty = isEmptyEphemeralChat(cur, {
      isEphemeral: !!cur && curState.ephemeralIds.includes(cur.id),
      hasDraft: curHasDraft,
      running: !!cur && useChatRuntime.getState().runningIds.includes(cur.id)
    })
    if (cur && curEmpty && (cur.projectId ?? null) === (projectId ?? null)) {
      get().setCollapsed(projectId ?? LOOSE_GROUP, false)
      set({ mobileOpen: true })
      useApp.getState().setPage('chat')
      return cur
    }
    const prevEmptyId = curEmpty && cur ? cur.id : null
    const s = await attempt(() => api.chat.create(projectId ? { projectId } : {}))
    if (!s) return undefined
    set((st) => ({
      sessions: [s, ...st.sessions.filter((x) => x.id !== s.id)],
      ephemeralIds: [...st.ephemeralIds.filter((x) => x !== s.id), s.id],
      activeId: s.id,
      mobileOpen: true
    }))
    syncActive(s.id)
    get().setCollapsed(projectId ?? LOOSE_GROUP, false)
    useApp.getState().setPage('chat')
    if (prevEmptyId) void get().cleanupEphemeral(prevEmptyId)
    return s
  },

  rename: async (c, title) => {
    const t = title.trim()
    if (!t || t === c.title) return
    get().markKept(c.id)
    const next = await attempt(() => api.chat.update(c.id, { title: t }))
    if (next) set((st) => ({ sessions: st.sessions.map((x) => (x.id === next.id ? next : x)) }))
  },

  archive: async (id, on) => {
    get().markKept(id)
    const s = await attempt(() => api.chat.update(id, { archivedAt: on ? Date.now() : null }))
    if (!s) return
    const prev = get()
    set((st) => ({ sessions: st.sessions.map((x) => (x.id === id ? s : x)) }))
    if (on) {
      if (prev.activeId === id && !isMobile) {
        const fallback = prev.sessions.find((x) => x.id !== id && !x.archivedAt)?.id ?? null
        get().setActiveId(fallback)
      }
      useApp.getState().toast(`“${s.title}” archived`, 'info', {
        label: 'Undo',
        run: () => void get().archive(id, false).then(() => get().setActiveId(id, { openPage: true }))
      })
    }
  },

  remove: async (id) => {
    const chat = get().sessions.find((s) => s.id === id)
    const title = chat?.title ?? 'this chat'
    const choice = await chooseAction(
      `“${title}” and its messages are deleted. This can’t be undone.${chat?.archivedAt ? '' : ' Archive it instead to hide it and keep it.'}`,
      {
        title: 'Delete chat?',
        confirmLabel: 'Delete chat',
        danger: true,
        ...(chat?.archivedAt ? {} : { alternative: 'Archive instead' })
      }
    )
    if (choice === 'alternative') return get().archive(id, true)
    if (choice !== 'confirm') return
    await get().destroy(id)
  },

  destroy: async (id) => {
    const title = get().sessions.find((s) => s.id === id)?.title
    if (!(await attempt(async () => (await api.chat.remove(id), true)))) return
    const rest = get().sessions.filter((s) => s.id !== id)
    const nextActive = get().activeId === id ? (rest.find((s) => !s.archivedAt)?.id ?? null) : get().activeId
    set((st) => ({
      sessions: rest,
      activeId: nextActive,
      ephemeralIds: st.ephemeralIds.filter((x) => x !== id),
      draftPresentIds: st.draftPresentIds.filter((x) => x !== id)
    }))
    syncActive(nextActive)
    if (title) useApp.getState().toast(`“${title}” deleted`, 'info')
    setTimeout(() => forgetUnsent(id))
  },

  moveTo: async (c, projectId) => {
    const p = get().projects.find((x) => x.id === projectId)
    const next = await attempt(() =>
      api.chat.update(c.id, { projectId, sortOrder: null, ...(p?.folder && !c.workspace ? { workspace: p.folder } : {}) })
    )
    if (!next) return null
    set((st) => ({ sessions: st.sessions.map((x) => (x.id === next.id ? next : x)) }))
    get().setCollapsed(projectId ?? LOOSE_GROUP, false)
    useApp.getState().toast(`Moved to ${p?.name ?? 'No project'}`, 'info')
    return next
  },

  pin: async (id, on) => {
    const next = await attempt(() => api.chat.pin(id, on))
    if (next) set((st) => ({ sessions: st.sessions.map((x) => (x.id === next.id ? next : x)) }))
  },

  saveOrder: async (ids, clear = []) => {
    const next = await attempt(() => api.chat.reorder(ids, clear))
    if (next) set({ sessions: next })
  },

  exportChats: async (ids, name) => {
    const file = await attempt(() => api.chat.exportChats(ids, name))
    if (file) useApp.getState().toast(`Exported to ${file.split(/[\\/]/).pop()}`, 'ok')
  },

  replaceSession: (s) => set((st) => ({ sessions: st.sessions.map((x) => (x.id === s.id ? s : x)) })),
  prependSession: (s) => {
    set((st) => ({
      sessions: [s, ...st.sessions.filter((x) => x.id !== s.id)],
      ephemeralIds: st.ephemeralIds.filter((x) => x !== s.id),
      activeId: s.id,
      mobileOpen: true
    }))
    syncActive(s.id)
  }
}))

function syncActive(id: string | null): void {
  remember('cloth.chat', id)
  useApp.getState().setActiveChatId(id)
  if (!isMobile) void api.chat.setActive(id).catch(warned('syncing active chat'))
}
