import { warned } from '@shared/failures'
import { remember } from '@/lib/prefs'
import { startTransition } from 'react'
import { create } from 'zustand'
import type { Collection, ModelRef, Provider, Settings } from '@shared/types'
import { api, onEvent } from './api'
import { isPage, preloadPage } from './preload'
import type { OnboardingStep } from '@shared/onboarding'

export type Page = 'dashboard' | 'chat' | 'boards' | 'knowledge' | 'memories' | 'skills' | 'agents' | 'workflows' | 'providers' | 'run' | 'arena' | 'evals' | 'mcp' | 'design' | 'settings' | 'swatches'

export interface Toast {
  id: number
  kind: 'ok' | 'error' | 'info'
  text: string
  at: number
  action?: { label: string; run(): void }
  title?: string
  actions?: { label: string; run(): void; primary?: boolean }[]
}

export interface DesignFocus {
  designId?: string
  projectId?: string
}

interface AppState {
  page: Page
  setPage(p: Page): void
  settingsOpen: boolean
  closeSettings(): void
  settingsSavedAt: number
  markSettingsSaved(): void
  designFocus: DesignFocus | null
  openDesign(focus?: DesignFocus | null): void
  providers: Provider[]
  collections: Collection[]
  settings: Settings | null
  loadProviders(): Promise<void>
  loadCollections(): Promise<void>
  loadSettings(): Promise<void>
  updateSettings(patch: Partial<Settings>): Promise<void>
  onboarding: { open: boolean; step: OnboardingStep | null }
  chatToOpen: string | null
  openChatById(id: string): void
  sidebarFolded: boolean
  setSidebarFolded(folded: boolean): void
  paletteOpen: boolean
  paletteSeed: string
  setPaletteOpen(open: boolean, seed?: string): void
  shortcutsOpen: boolean
  setShortcutsOpen(open: boolean): void
  notificationsOpen: boolean
  setNotificationsOpen(open: boolean): void
  notifications: Toast[]
  clearNotifications(): void
  unread: number
  notify(n: { title: string; text: string; kind?: Toast['kind']; actions?: Toast['actions']; key?: string }): void
  dismissNotification(id: number): void
  activeChatId: string | null
  setActiveChatId(id: string | null): void
  reconnectTick: number
  bumpReconnect(): void
  openOnboarding(step?: OnboardingStep | null): void
  closeOnboarding(): void
  toasts: Toast[]
  toast(text: string, kind?: Toast['kind'], action?: Toast['action']): void
  dismissToast(id: number): void
}

let toastSeq = 0

const lastPage = localStorage.getItem('cloth.page')
const savedPage = lastPage === 'tools' ? 'mcp' : lastPage
const inWindow = (page: Page) => page === 'settings' && !window.cloth.remote

export const useApp = create<AppState>((set, get) => ({
  page: isPage(savedPage) && !inWindow(savedPage) ? savedPage : 'chat',
  settingsOpen: false,
  closeSettings: () => set({ settingsOpen: false }),
  settingsSavedAt: 0,
  markSettingsSaved: () => set({ settingsSavedAt: Date.now() }),
  setPage: (page) => {
    preloadPage(page)
    if (inWindow(page)) return set({ settingsOpen: true })
    remember('cloth.page', page)
    set({ settingsOpen: false })
    startTransition(() => {
      set({ page })
    })
  },
  designFocus: null,
  openDesign: (focus = null) => {
    set({ designFocus: focus })
    get().setPage('design')
  },
  onboarding: { open: false, step: null },
  openOnboarding: (step = null) => set({ settingsOpen: false, onboarding: { open: true, step } }),
  closeOnboarding: () => set({ onboarding: { open: false, step: null } }),
  chatToOpen: null,
  openChatById: (id) => {
    remember('cloth.chat', id)
    set({ chatToOpen: id })
    get().setPage('chat')
  },
  sidebarFolded: (() => {
    try {
      return localStorage.getItem('cloth.sidebar.folded') === '1'
    } catch {
      return false
    }
  })(),
  setSidebarFolded: (folded) => {
    remember('cloth.sidebar.folded', folded ? '1' : '0')
    set({ sidebarFolded: folded })
  },
  paletteOpen: false,
  paletteSeed: '',
  setPaletteOpen: (paletteOpen, seed = '') => set({ paletteOpen, paletteSeed: paletteOpen ? seed : '', ...(paletteOpen ? { settingsOpen: false } : {}) }),
  shortcutsOpen: false,
  setShortcutsOpen: (shortcutsOpen) => set(shortcutsOpen ? { shortcutsOpen, settingsOpen: false } : { shortcutsOpen }),
  notificationsOpen: false,
  setNotificationsOpen: (notificationsOpen) => set(notificationsOpen ? { notificationsOpen, unread: 0 } : { notificationsOpen }),
  notifications: [],
  clearNotifications: () => set({ notifications: [] }),
  unread: 0,
  notify: ({ title, text, kind = 'info', actions, key }) => {
    const id = ++toastSeq
    const entry: Toast & { key?: string } = { id, kind, title, text, at: Date.now(), ...(actions ? { actions } : {}), ...(key ? { key } : {}) }
    const rest = key ? get().notifications.filter((n) => (n as Toast & { key?: string }).key !== key) : get().notifications
    set({ notifications: [entry, ...rest].slice(0, 50), unread: get().unread + 1 })
  },
  dismissNotification: (id) => set({ notifications: get().notifications.filter((n) => n.id !== id) }),
  activeChatId: localStorage.getItem('cloth.chat') || null,
  setActiveChatId: (activeChatId) => set({ activeChatId }),
  reconnectTick: 0,
  bumpReconnect: () => set((s) => ({ reconnectTick: s.reconnectTick + 1 })),
  providers: [],
  collections: [],
  settings: null,
  loadProviders: async () => set({ providers: await api.providers.list() }),
  loadCollections: async () => set({ collections: await api.rag.collections() }),
  loadSettings: async () => set({ settings: await api.settings.get() }),
  updateSettings: async (patch) => set({ settings: await api.settings.update(patch), settingsSavedAt: Date.now() }),
  toasts: [],
  toast: (text, kind = 'info', action) => {
    const id = ++toastSeq
    const entry: Toast = { id, kind, text, at: Date.now(), ...(action ? { action } : {}) }
    set({
      toasts: [...get().toasts, entry],
      notifications: [entry, ...get().notifications].slice(0, 50)
    })
    setTimeout(() => get().dismissToast(id), action ? 10_000 : kind === 'error' ? 7000 : 3500)
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) })
}))

let providersReload: ReturnType<typeof setTimeout> | null = null
onEvent('providers', (e) => {
  if (e.type !== 'changed') return
  if (providersReload) clearTimeout(providersReload)
  providersReload = setTimeout(() => void useApp.getState().loadProviders().catch(warned('loading the providers')), 200)
})

export async function attempt<T>(fn: () => Promise<T>, success?: string): Promise<T | undefined> {
  try {
    const out = await fn()
    if (success) useApp.getState().toast(success, 'ok')
    return out
  } catch (err) {
    useApp.getState().toast(err instanceof Error ? err.message : String(err), 'error')
    return undefined
  }
}

export function modelLabel(providers: Provider[], ref: ModelRef | null | undefined): string {
  if (!ref) return 'No model'
  const p = providers.find((x) => x.id === ref.providerId)
  return p ? `${ref.modelId}` : `${ref.modelId} (missing provider)`
}

export function sameRef(a: ModelRef | null | undefined, b: ModelRef | null | undefined): boolean {
  return !!a && !!b && a.providerId === b.providerId && a.modelId === b.modelId
}
