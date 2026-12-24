import type { ModelRef } from '@shared/types'
import type { SettingsService } from '../core/settings'
import type { ProviderService } from '../providers/providers'
import type { RagService } from './rag'

export async function turnOnMeaning(deps: { rag: RagService; settings: SettingsService; providers: Pick<ProviderService, 'embed'> }, ref: ModelRef): Promise<{ collections: number }> {
  await deps.providers.embed(ref, ['Cloth checks that this model works.'])
  deps.settings.update({ embeddingModel: ref })
  const wordsOnly = deps.rag.listCollections().filter((c) => !c.embedding)
  for (const c of wordsOnly) {
    deps.rag.updateCollection(c.id, { embedding: ref })
    if (c.chunkCount) await deps.rag.embedMissing(c.id)
  }
  return { collections: wordsOnly.length }
}
