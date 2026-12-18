import { warned } from '@shared/failures'
import { create } from 'zustand'
import type { LemonadeConfig, LemonadeModel, LemonadeStatus } from '@shared/types'
import { api, onEvent } from '@/lib/api'
import { useApp } from '@/lib/store'
import type { Progress } from '../run/shared'

const MAX_LOG = 2000

interface LemonadeState {
  status: LemonadeStatus | null
  config: LemonadeConfig | null
  models: LemonadeModel[]
  logs: string[]
  installProgress: Progress | null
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
    const models = await api.lemonade.models(true).catch(warned('listing the Lemonade models', null))
    if (models) set({ models })
  }
}))

let started = false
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
      const loadedChanged = (s.status?.loadedModels.map((m) => m.model_name).join() ?? '') !== e.status.loadedModels.map((m) => m.model_name).join()
      if (was !== now || loadedChanged) {
        void useApp.getState().loadProviders().catch(warned('loading the providers'))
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
          void useApp.getState().loadProviders().catch(warned('loading the providers'))
        }
      }
    }
  })
}
