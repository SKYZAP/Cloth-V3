import { create } from 'zustand'
import type { LemonadeConfig, LemonadeModel, LemonadeStatus } from '@shared/types'
import { api, onEvent } from '@/lib/api'
import { useApp } from '@/lib/store'
import type { Progress } from '../run/shared'

const MAX_LOG = 2000

/**
 * Lemonade Server: its status and settings, its model catalog (downloaded and not), its log and its
 * downloads. One copy for Models › Local's table, settings panel, engine chip and log, kept current by the
 * main process's 'lemonade' events.
 */
interface LemonadeState {
  status: LemonadeStatus | null
  config: LemonadeConfig | null
  /** Every model Lemonade knows: its catalog plus what is downloaded. Empty while it isn't running. */
  models: LemonadeModel[]
  logs: string[]
  installProgress: Progress | null
  /** Downloads in progress, by model name. */
  pulls: Record<string, Progress>
  refresh(): Promise<void>
  loadModels(): Promise<void>
}

export const isUp = (s: LemonadeStatus | null | undefined): boolean => s?.state === 'running' || s?.state === 'external'

export const useLemonade = create<LemonadeState>((set, get) => ({
  status: null,
  config: null,
  models: [],
  logs: [],
  installProgress: null,
  pulls: {},
  refresh: async () => {
    const [status, config, logs] = await Promise.all([api.lemonade.refreshStatus(), api.lemonade.config(), api.lemonade.logs()])
    set({ status, config, logs: logs.slice(-MAX_LOG) })
    if (isUp(status)) await get().loadModels()
    else set({ models: [] })
  },
  loadModels: async () => {
    const models = await api.lemonade.models(true).catch(() => null)
    if (models) set({ models })
  }
}))

let started = false
/** Load once and follow the main process's events. Safe to call from anywhere, any number of times. */
export function ensureLemonade(): void {
  if (started) return
  started = true
  void useLemonade.getState().refresh().catch(() => (started = false))
  onEvent('lemonade', (e) => {
    const s = useLemonade.getState()
    if (e.type === 'status') {
      const was = isUp(s.status)
      const now = isUp(e.status)
      useLemonade.setState({ status: e.status, ...(now ? {} : { models: [] }) })
      // Loaded models change what the chat model picker offers.
      const loadedChanged = (s.status?.loadedModels.map((m) => m.model_name).join() ?? '') !== e.status.loadedModels.map((m) => m.model_name).join()
      if (was !== now || loadedChanged) {
        void useApp.getState().loadProviders().catch(() => undefined)
        if (now) void s.loadModels()
      }
    } else if (e.type === 'log') {
      useLemonade.setState({ logs: s.logs.concat(e.lines).slice(-MAX_LOG) })
    } else if (e.type === 'progress') {
      const p: Progress = { type: 'progress', kind: e.kind === 'install' ? 'runtime' : 'model', id: e.id, file: e.file, received: e.received, total: e.total, state: e.state, error: e.error }
      const finished = e.state === 'done' || e.state === 'cancelled'
      if (e.kind === 'install') {
        useLemonade.setState({ installProgress: finished ? null : p })
        if (e.state === 'done') void s.refresh()
      } else {
        const pulls = { ...s.pulls }
        if (finished) delete pulls[e.id]
        else pulls[e.id] = p
        useLemonade.setState({ pulls })
        if (e.state === 'done') {
          void s.loadModels()
          void useApp.getState().loadProviders().catch(() => undefined)
        }
      }
    }
  })
}
