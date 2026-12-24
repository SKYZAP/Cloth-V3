import type { ChatSession, Collection, ModelRef, Provider } from '@shared/types'
import { isLocalUrl } from '../providers/catalog'
import type { ToolScope } from './tools'

const hostedElsewhere = (modelId: string) => /[:-]cloud$/i.test(modelId)

export function isLocalModel(providers: Provider[], model: ModelRef): boolean {
  const provider = providers.find((p) => p.id === model.providerId)
  return !!provider && isLocalUrl(provider.baseUrl) && !hostedElsewhere(model.modelId)
}

export function needLocalModel(providers: Provider[], model: ModelRef): void {
  if (!isLocalModel(providers, model)) throw new Error(`This is a private chat, so it can’t use ${model.modelId}, which isn’t a local model. Pick a local model, or turn Private chat off.`)
}

export function sealPrivate(scope: ToolScope, collections: Collection[], providers: Provider[]): void {
  if (!scope.privateChat) return
  const wanted = collections.filter((c) => !scope.collectionIds.length || scope.collectionIds.includes(c.id))
  const local = wanted.filter((c) => !c.embedding || isLocalModel(providers, c.embedding))
  Object.assign(scope, { webEnabled: false, customTools: false, images: false, computerUse: false, mcpServers: [] } satisfies Partial<ToolScope>)
  if (local.length === wanted.length) return
  scope.collectionIds = local.map((c) => c.id)
  if (!local.length) scope.knowledgeEnabled = false
}

export function titleModelFor(session: ChatSession, providers: Provider[], picked: ModelRef | null | undefined): ModelRef | null {
  if (!session.privateChat) return picked ?? session.model
  return [picked, session.model].find((m): m is ModelRef => !!m && isLocalModel(providers, m)) ?? null
}
