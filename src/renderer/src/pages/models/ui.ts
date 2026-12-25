import { create } from 'zustand'
import type { ModelRef } from '@shared/types'

export type HeaderDialog = 'addLocal' | 'addProvider' | 'configure' | 'find' | null
export type ConfigureTab = 'lemonade' | 'llama' | 'log'

interface ModelsUi {
  dialog: HeaderDialog
  addFromDisk: boolean
  providerPreset: string | undefined
  configureTab: ConfigureTab
  open(d: HeaderDialog, opts?: { fromDisk?: boolean; preset?: string; tab?: ConfigureTab }): void
  close(): void
  selected: string | null
  select(key: string | null): void
  arenaSeed: ModelRef[] | null
  setArenaSeed(models: ModelRef[] | null): void
}

export const useModelsUi = create<ModelsUi>((set) => ({
  dialog: null,
  addFromDisk: false,
  providerPreset: undefined,
  configureTab: 'lemonade',
  open: (dialog, opts) => set({ dialog, addFromDisk: !!opts?.fromDisk, providerPreset: opts?.preset, configureTab: opts?.tab ?? 'lemonade' }),
  close: () => set({ dialog: null }),
  selected: null,
  select: (selected) => set({ selected }),
  arenaSeed: null,
  setArenaSeed: (arenaSeed) => set({ arenaSeed })
}))
