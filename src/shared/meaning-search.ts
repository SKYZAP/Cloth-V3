import type { LemonadeModel, LemonadeStatus, ModelRef, Provider, Settings } from './types'
import { lemonadeRole } from './lemonade'

export type MeaningOffer =
  | { kind: 'on'; ref: ModelRef }
  | { kind: 'ready'; ref: ModelRef }
  | { kind: 'download'; modelName: string; sizeGB: number | null }
  | { kind: 'setup' }

export function embeddingRefs(providers: Provider[]): ModelRef[] {
  return providers
    .filter((p) => p.enabled)
    .sort((a, b) => Number(!!b.local) - Number(!!a.local))
    .flatMap((p) => p.models.filter((m) => m.embedding).map((m) => ({ providerId: p.id, modelId: m.id })))
}

export function meaningOffer(input: { settings: Pick<Settings, 'embeddingModel'> | null; providers: Provider[]; lemonade: Pick<LemonadeStatus, 'state'> | null; models: LemonadeModel[] }): MeaningOffer {
  const chosen = input.settings?.embeddingModel
  if (chosen?.modelId) return { kind: 'on', ref: chosen }
  const local = new Set(input.providers.filter((p) => p.local).map((p) => p.id))
  const ref = embeddingRefs(input.providers).find((r) => local.has(r.providerId))
  if (ref) return { kind: 'ready', ref }
  if (input.lemonade?.state !== 'running' && input.lemonade?.state !== 'external') return { kind: 'setup' }
  const smallest = input.models
    .filter((m) => !m.downloaded && lemonadeRole(m) === 'embedding')
    .sort((a, b) => (a.sizeGB ?? Infinity) - (b.sizeGB ?? Infinity) || a.id.localeCompare(b.id))[0]
  return smallest ? { kind: 'download', modelName: smallest.id, sizeGB: smallest.sizeGB ?? null } : { kind: 'setup' }
}
