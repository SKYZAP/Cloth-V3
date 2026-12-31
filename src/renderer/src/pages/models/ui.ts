import { create } from 'zustand'
import type { ModelRef } from '@shared/types'

export type HeaderDialog = 'addLocal' | 'addProvider' | 'configure' | 'find' | null
interface ModelsUi {
  dialog: HeaderDialog
  addFromDisk: boolean
  providerPreset: string | undefined
  open(d: HeaderDialog, opts?: { fromDisk?: boolean; preset?: string }): void
  close(): void
  selected: string | null
  select(key: string | null): void
  versions: Record<string, string>
  pickVersion(family: string, key: string): void
  badKeys: Record<string, boolean>
  setBadKey(provider: string, bad: boolean): void
  arenaSeed: ModelRef[] | null
  setArenaSeed(models: ModelRef[] | null): void
}

export const useModelsUi = create<ModelsUi>((set) => ({
  dialog: null,
  addFromDisk: false,
  providerPreset: undefined,
  open: (dialog, opts) => set({ dialog, addFromDisk: !!opts?.fromDisk, providerPreset: opts?.preset }),
  close: () => set({ dialog: null }),
  selected: null,
  select: (selected) => set({ selected }),
  versions: {},
  pickVersion: (family, key) => set((s) => ({ versions: { ...s.versions, [family]: key } })),
  badKeys: {},
  setBadKey: (provider, bad) => set((s) => ({ badKeys: { ...s.badKeys, [provider]: bad } })),
  arenaSeed: null,
  setArenaSeed: (arenaSeed) => set({ arenaSeed })
}))
