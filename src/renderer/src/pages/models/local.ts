import { create } from 'zustand'
import type { EnginesState, Hardware, ModelRef, Runner, RunnerStatus } from '@shared/types'
import { api, onEvent } from '@/lib/api'
import { useApp } from '@/lib/store'
import { progressKey, type Progress } from '../run/shared'

/**
 * Local models (llama.cpp runners), their status and downloads, the llama.cpp builds and this PC's hardware.
 * One copy for the whole Models section, the header's dialogs and the update notification, kept current by
 * the main process's 'runs' events.
 */
interface LocalState {
  runners: Runner[] | null
  statuses: Record<string, RunnerStatus>
  progress: Record<string, Progress>
  engines: EnginesState | null
  hardware: Hardware | null
  load(): Promise<void>
  setEngines(e: EnginesState): void
  replace(r: Runner): void
  add(r: Runner): void
  removed(id: string): void
}

export const useLocal = create<LocalState>((set, get) => ({
  runners: null,
  statuses: {},
  progress: {},
  engines: null,
  hardware: null,
  load: async () => {
    const [list, st, eng] = await Promise.all([api.runs.list(), api.runs.status(), api.runs.engines()])
    set({ runners: list, statuses: Object.fromEntries(st.map((s) => [s.id, s])), engines: eng })
    if (!get().hardware) void api.runs.hardware().then((hardware) => set({ hardware }), () => undefined)
  },
  setEngines: (engines) => set({ engines }),
  replace: (r) => set({ runners: get().runners?.map((x) => (x.id === r.id ? r : x)) ?? null }),
  add: (r) => set({ runners: [...(get().runners ?? []), r] }),
  removed: (id) => set({ runners: get().runners?.filter((r) => r.id !== id) ?? null })
}))

let started = false
/** Load once and follow the main process's events. Safe to call from anywhere, any number of times. */
export function ensureLocal(): void {
  if (started) return
  started = true
  void useLocal.getState().load().catch(() => (started = false))
  onEvent('runs', (e) => {
    const s = useLocal.getState()
    if (e.type === 'status') {
      const was = s.statuses[e.status.id]?.state
      // The chat model picker reads the provider list: refresh it when a runner comes or goes.
      if ((was === 'running') !== (e.status.state === 'running')) void useApp.getState().loadProviders().catch(() => undefined)
      useLocal.setState({ statuses: { ...s.statuses, [e.status.id]: e.status } })
    } else if (e.type === 'progress') {
      const next = { ...s.progress }
      if (e.state === 'done' || e.state === 'cancelled') delete next[progressKey(e.kind, e.id)]
      else next[progressKey(e.kind, e.id)] = e
      useLocal.setState({ progress: next })
      if (e.state === 'done') {
        // A finished download sets runners' paths; a new llama.cpp also sees the GPUs better.
        void api.runs.list().then((runners) => useLocal.setState({ runners }), () => undefined)
        if (e.kind === 'engine') {
          void api.runs.engines().then((engines) => useLocal.setState({ engines }), () => undefined)
          void api.runs.hardware(true).then((hardware) => useLocal.setState({ hardware }), () => undefined)
        }
      }
    }
  })
}

/** The model a runner serves in chats while it runs. */
export const runnerRef = (r: Runner): ModelRef => ({ providerId: `run-${r.id}`, modelId: r.alias })
