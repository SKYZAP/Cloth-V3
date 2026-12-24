import { create } from 'zustand'

export const useSetupAsk = create<{ folder: string | null }>(() => ({ folder: null }))
