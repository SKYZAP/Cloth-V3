import { create } from 'zustand'
import type { ModelRef } from '@shared/types'

/** The Models header's own dialogs, opened from the header, the library's rail, details and notifications. */
export type HeaderDialog = 'pc' | 'addLocal' | 'addProvider' | 'engine' | null

/** What the Library shows: every model, favourites, one cloud provider, or one local engine. */
export type SourceFilter = { kind: 'all' } | { kind: 'favourites' } | { kind: 'provider'; id: string } | { kind: 'llama' } | { kind: 'server'; id: string }

interface ModelsUi {
  dialog: HeaderDialog
  /** Add a model opens on the disk side. */
  addFromDisk: boolean
  /** Add a provider opens on this kind (a preset id or label, like 'Ollama'). */
  providerPreset: string | undefined
  open(d: HeaderDialog, opts?: { fromDisk?: boolean; preset?: string }): void
  close(): void
  source: SourceFilter
  setSource(s: SourceFilter): void
  /** The selected row's key. */
  selected: string | null
  select(key: string | null): void
  /** The runner whose log shows under the list. */
  logsFor: string | null
  setLogsFor(id: string | null): void
  /** Models the Arena opens with (Compare in Arena), taken once by the Arena page. */
  arenaSeed: ModelRef[] | null
  setArenaSeed(models: ModelRef[] | null): void
}

export const useModelsUi = create<ModelsUi>((set) => ({
  dialog: null,
  addFromDisk: false,
  providerPreset: undefined,
  open: (dialog, opts) => set({ dialog, addFromDisk: !!opts?.fromDisk, providerPreset: opts?.preset }),
  close: () => set({ dialog: null }),
  source: { kind: 'all' },
  setSource: (source) => set({ source }),
  selected: null,
  select: (selected) => set({ selected }),
  logsFor: null,
  setLogsFor: (logsFor) => set({ logsFor }),
  arenaSeed: null,
  setArenaSeed: (arenaSeed) => set({ arenaSeed })
}))
