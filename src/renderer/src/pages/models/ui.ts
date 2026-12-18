import { create } from 'zustand'
import type { ModelRef } from '@shared/types'

export type HeaderDialog = 'pc' | 'addLocal' | 'addProvider' | 'engine' | null

export type SourceFilter = { kind: 'all' } | { kind: 'favourites' } | { kind: 'provider'; id: string } | { kind: 'llama' } | { kind: 'server'; id: string }

interface ModelsUi {
  dialog: HeaderDialog
  addFromDisk: boolean
  providerPreset: string | undefined
  open(d: HeaderDialog, opts?: { fromDisk?: boolean; preset?: string }): void
  close(): void
  source: SourceFilter
  setSource(s: SourceFilter): void
  selected: string | null
  select(key: string | null): void
  logsFor: string | null
  setLogsFor(id: string | null): void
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
