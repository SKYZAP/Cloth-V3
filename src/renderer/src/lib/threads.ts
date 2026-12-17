import { create } from 'zustand'
import type { ChatSession, Project } from '@shared/types'
import { api, onEvent } from './api'
import { attempt, useApp } from './store'
import { chooseAction } from '@/components/ui'
import { forgetUnsent } from './drafts'
import { isMobile } from './platform'

const COLLAPSED_KEY = 'cloth.projects.collapsed'
const ARCHIVED_OPEN_KEY = 'cloth.chat.archivedOpen'

/** Collapse key for threads that belong to no project. */
export const LOOSE_GROUP = 'chats'

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage unavailable */
  }
}

interface ThreadsState {
  sessions: ChatSession[]
  projects: Project[]
  loaded: boolean
  activeId: string | null
  /** Mobile split-view flag: true when a conversation is open on narrow screens. */
  mobileOpen: boolean
  filter: string
  collapsed: string[]
  archivedOpen: boolean
  projectDialog: { open: boolean; project: Project | null }

  load(): Promise<void>
  loadProjects(): Promise<void>
  setSessions(fn: ChatSession[] | ((cur: ChatSession[]) => ChatSession[])): void
  setActiveId(id: string | null, opts?: { openPage?: boolean; mobileOpen?: boolean }): void
  setMobileOpen(open: boolean): void
  setFilter(q: string): void
  setCollapsed(id: string, value?: boolean): void
  setArchivedOpen(open: boolean): void
  openProjectDialog(project?: Project | null): void
  closeProjectDialog(): void

  create(projectId?: string | null): Promise<ChatSession | undefined>
  rename(session: ChatSession, title: string): Promise<void>
  archive(id: string, on: boolean): Promise<void>
  remove(id: string): Promise<void>
  destroy(id: string): Promise<void>
  moveTo(session: ChatSession, projectId: string | null): Promise<ChatSession | null>
  saveOrder(ids: string[], clear?: string[]): Promise<void>
  exportChats(ids: string[], name: string): Promise<void>
  replaceSession(s: ChatSession): void
  prependSession(s: ChatSession): void
}

let bridgeWired = false

export function ensureThreadsBridge(): void {
  if (bridgeWired) return
  bridgeWired = true
  onEvent('chat', (e) => {
    if (e.type === 'end' || e.type === 'setup') {
      void api.chat.list().then((list) => useThreads.setState({ sessions: list, loaded: true }), () => undefined)
    }
    if (e.type === 'title') {
      useThreads.setState((st) => ({
        sessions: st.sessions.map((s) => (s.id === e.sessionId ? { ...s, title: e.title } : s))
      }))
    }
  })
}

export const useThreads = create<ThreadsState>((set, get) => ({
  sessions: [],
  projects: [],
  loaded: false,
  activeId: (() => {
    try {
      return localStorage.getItem('cloth.chat') || null
    } catch {
      return null
    }
  })(),
  mobileOpen: false,
  filter: '',
  collapsed: readJson<string[]>(COLLAPSED_KEY, []),
  archivedOpen: readJson<boolean>(ARCHIVED_OPEN_KEY, false),
  projectDialog: { open: false, project: null },

  load: async () => {
    ensureThreadsBridge()
    const list = await api.chat.list()
    const cur = get().activeId
    const nextActive = cur && list.some((s) => s.id === cur) ? cur : (list.find((s) => !s.archivedAt)?.id ?? list[0]?.id ?? null)
    set({ sessions: list, loaded: true, activeId: nextActive })
    syncActive(nextActive)
  },

  loadProjects: async () => {
    const list = await api.projects.list().catch(() => [] as Project[])
    set({ projects: list })
  },

  setSessions: (fn) =>
    set((st) => ({
      sessions: typeof fn === 'function' ? fn(st.sessions) : fn
    })),

  setActiveId: (id, opts) => {
    set((st) => ({
      activeId: id,
      mobileOpen: opts?.mobileOpen ?? st.mobileOpen
    }))
    syncActive(id)
    if (opts?.openPage) useApp.getState().setPage('chat')
  },

  setMobileOpen: (mobileOpen) => set({ mobileOpen }),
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

  setArchivedOpen: (archivedOpen) => {
    writeJson(ARCHIVED_OPEN_KEY, archivedOpen)
    set({ archivedOpen })
  },

  openProjectDialog: (project = null) => set({ projectDialog: { open: true, project } }),
  closeProjectDialog: () => set((st) => ({ projectDialog: { ...st.projectDialog, open: false } })),

  create: async (projectId = null) => {
    const s = await attempt(() => api.chat.create(projectId ? { projectId } : {}))
    if (!s) return undefined
    set((st) => ({
      sessions: [s, ...st.sessions.filter((x) => x.id !== s.id)],
      activeId: s.id,
      mobileOpen: true
    }))
    syncActive(s.id)
    get().setCollapsed(projectId ?? LOOSE_GROUP, false)
    useApp.getState().setPage('chat')
    return s
  },

  rename: async (c, title) => {
    const t = title.trim()
    if (!t || t === c.title) return
    const next = await attempt(() => api.chat.update(c.id, { title: t }))
    if (next) set((st) => ({ sessions: st.sessions.map((x) => (x.id === next.id ? next : x)) }))
  },

  archive: async (id, on) => {
    const s = await attempt(() => api.chat.update(id, { archivedAt: on ? Date.now() : null }))
    if (!s) return
    const prev = get()
    set((st) => ({ sessions: st.sessions.map((x) => (x.id === id ? s : x)) }))
    if (on) {
      if (prev.activeId === id && !isMobile) {
        const fallback = prev.sessions.find((x) => x.id !== id && !x.archivedAt)?.id ?? id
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
    const nextActive = get().activeId === id ? (rest.find((s) => !s.archivedAt)?.id ?? rest[0]?.id ?? null) : get().activeId
    set({ sessions: rest, activeId: nextActive })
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
    useApp.getState().toast(`Moved to ${p?.name ?? 'Threads'}`, 'info')
    return next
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
    set((st) => ({ sessions: [s, ...st.sessions.filter((x) => x.id !== s.id)], activeId: s.id, mobileOpen: true }))
    syncActive(s.id)
  }
}))

function syncActive(id: string | null): void {
  try {
    if (id) localStorage.setItem('cloth.chat', id)
  } catch {
    /* storage unavailable */
  }
  useApp.getState().setActiveChatId(id)
  if (!isMobile) void api.chat.setActive(id).catch(() => undefined)
}
