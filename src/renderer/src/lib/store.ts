import { startTransition } from 'react'
import { create } from 'zustand'
import type { Collection, ModelRef, Provider, Settings } from '@shared/types'
import { api, onEvent } from './api'
import { preloadPage } from './preload'
import type { OnboardingStep } from '@shared/onboarding'

export type Page = 'dashboard' | 'inbox' | 'chat' | 'boards' | 'knowledge' | 'memories' | 'skills' | 'agents' | 'tools' | 'workflows' | 'providers' | 'run' | 'arena' | 'evals' | 'mcp' | 'design' | 'settings' | 'swatches'

export interface Toast {
  id: number
  kind: 'ok' | 'error' | 'info'
  text: string
  at: number
  /** A button on the toast (it stays until dismissed). */
  action?: { label: string; run(): void }
  /** A notification's heading, above `text`. */
  title?: string
  /** Several buttons, for a notification that needs a choice (the first is the main one). */
  actions?: { label: string; run(): void; primary?: boolean }[]
}

/** What the design page opens on: a project's design system, or the list with that project in mind. */
export interface DesignFocus {
  designId?: string
  projectId?: string
}

interface AppState {
  page: Page
  setPage(p: Page): void
  /** Set when the design page is opened for something; null opens it plainly (from Settings). */
  designFocus: DesignFocus | null
  openDesign(focus?: DesignFocus | null): void
  providers: Provider[]
  collections: Collection[]
  settings: Settings | null
  loadProviders(): Promise<void>
  loadCollections(): Promise<void>
  loadSettings(): Promise<void>
  updateSettings(patch: Partial<Settings>): Promise<void>
  /** First-run setup: open, and the step it shows (null = where it got to). */
  onboarding: { open: boolean; step: OnboardingStep | null }
  /** A chat another screen asked the Chat page to show (picked up even while the page is already open). */
  chatToOpen: string | null
  openChatById(id: string): void
  /** Sidebar folded rail state (shared so Chat's SidePanel can auto-fold on tight viewports). */
  sidebarFolded: boolean
  setSidebarFolded(folded: boolean): void
  /** Global Ctrl+K command palette & Ctrl+/ shortcut sheet. */
  paletteOpen: boolean
  paletteSeed: string
  setPaletteOpen(open: boolean, seed?: string): void
  shortcutsOpen: boolean
  setShortcutsOpen(open: boolean): void
  /** Rolling notification & error log so 7s toasts are never lost. */
  notificationsOpen: boolean
  setNotificationsOpen(open: boolean): void
  notifications: Toast[]
  clearNotifications(): void
  /** Notifications posted with notify() since the log was last opened: the bell shows how many. */
  unread: number
  /** Post to the notification log only (no toast), with a heading and buttons; `key` replaces an earlier one. */
  notify(n: { title: string; text: string; kind?: Toast['kind']; actions?: Toast['actions']; key?: string }): void
  /** Take a notification out of the log (its buttons are done with). */
  dismissNotification(id: number): void
  /** Currently open chat id (used by Ctrl+K model switcher). */
  activeChatId: string | null
  setActiveChatId(id: string | null): void
  /** Mobile soft-reconnect counter so pages refresh in-place without unmounting. */
  reconnectTick: number
  bumpReconnect(): void
  openOnboarding(step?: OnboardingStep | null): void
  closeOnboarding(): void
  toasts: Toast[]
  toast(text: string, kind?: Toast['kind'], action?: Toast['action']): void
  dismissToast(id: number): void
}

let toastSeq = 0

export const useApp = create<AppState>((set, get) => ({
  page: (localStorage.getItem('cloth.page') as Page) || 'chat',
  setPage: (page) => {
    try {
      localStorage.setItem('cloth.page', page)
    } catch {
      /* storage unavailable */
    }
    preloadPage(page)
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
  openOnboarding: (step = null) => set({ onboarding: { open: true, step } }),
  closeOnboarding: () => set({ onboarding: { open: false, step: null } }),
  chatToOpen: null,
  openChatById: (id) => {
    try {
      localStorage.setItem('cloth.chat', id)
    } catch {
      /* storage unavailable */
    }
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
    try {
      localStorage.setItem('cloth.sidebar.folded', folded ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
    set({ sidebarFolded: folded })
  },
  paletteOpen: false,
  paletteSeed: '',
  setPaletteOpen: (paletteOpen, seed = '') => set({ paletteOpen, paletteSeed: paletteOpen ? seed : '' }),
  shortcutsOpen: false,
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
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
  updateSettings: async (patch) => set({ settings: await api.settings.update(patch) }),
  toasts: [],
  toast: (text, kind = 'info', action) => {
    const id = ++toastSeq
    const entry: Toast = { id, kind, text, at: Date.now(), ...(action ? { action } : {}) }
    set({
      toasts: [...get().toasts, entry],
      notifications: [entry, ...get().notifications].slice(0, 50)
    })
    // One with an action (Undo) stays longer, to be read and used, but still goes: left up, it covers the composer.
    setTimeout(() => get().dismissToast(id), action ? 10_000 : kind === 'error' ? 7000 : 3500)
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) })
}))

// A running local model or Lemonade Server came, changed or went: refresh the list everything picks from.
let providersReload: ReturnType<typeof setTimeout> | null = null
onEvent('providers', (e) => {
  if (e.type !== 'changed') return
  if (providersReload) clearTimeout(providersReload)
  providersReload = setTimeout(() => void useApp.getState().loadProviders().catch(() => undefined), 200)
})

/** Run an async action and surface failures as a toast. */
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
