import type { ModelInfo, ModelRef, Provider } from '@shared/types'
import { fuzzyBest } from './fuzzy'

export interface ModelOption {
  key: string
  ref: ModelRef
  model: ModelInfo
  provider: Provider
  local: boolean
}

export type ModelListRow =
  | { kind: 'none' }
  | { kind: 'unavailable'; ref: ModelRef }
  | { kind: 'model'; option: ModelOption; hits: number[]; showProvider: boolean }

export interface ModelListSection {
  id: string
  title: string | null
  favourites?: boolean
  rows: ModelListRow[]
}

export function modelSections(input: {
  options: ModelOption[]
  query: string
  tests: ((option: ModelOption) => boolean)[]
  starred: string[]
  none: string | null
  unavailable: ModelRef | null
}): ModelListSection[] {
  const query = input.query.trim()
  const matched = input.options
    .filter((option) => input.tests.every((test) => test(option)))
    .map((option) => ({ option, match: fuzzyBest(query, [option.model.name, option.model.id, option.provider.name]) }))
    .filter((entry): entry is { option: ModelOption; match: { score: number; hits: number[] } } => !!entry.match)
  if (query) matched.sort((a, b) => b.match.score - a.match.score)

  const sections: ModelListSection[] = []
  const top: ModelListRow[] = []
  if (!query && input.none) top.push({ kind: 'none' })
  if (!query && input.unavailable) top.push({ kind: 'unavailable', ref: input.unavailable })
  if (top.length) sections.push({ id: 'top', title: null, rows: top })

  const starredRank = new Map(input.starred.map((key, index) => [key, index]))
  const favourites = matched.filter((entry) => starredRank.has(entry.option.key))
  if (!query) favourites.sort((a, b) => starredRank.get(a.option.key)! - starredRank.get(b.option.key)!)
  if (favourites.length) sections.push({ id: 'favourites', title: 'Favourites', favourites: true, rows: favourites.map((entry) => ({ kind: 'model', option: entry.option, hits: entry.match.hits, showProvider: true })) })

  const rest = matched.filter((entry) => !starredRank.has(entry.option.key))
  if (!rest.length) return sections
  if (query) {
    sections.push({ id: 'matches', title: favourites.length ? 'Matches' : null, rows: rest.map((entry) => ({ kind: 'model', option: entry.option, hits: entry.match.hits, showProvider: true })) })
    return sections
  }
  const providers = [...new Map(rest.map((entry) => [entry.option.provider.id, entry.option.provider])).values()]
  const headed = providers.length > 1 || favourites.length > 0
  for (const provider of providers) {
    const rows: ModelListRow[] = rest.filter((entry) => entry.option.provider.id === provider.id).map((entry) => ({ kind: 'model', option: entry.option, hits: entry.match.hits, showProvider: false }))
    sections.push({ id: `provider:${provider.id}`, title: headed ? provider.name : null, rows })
  }
  return sections
}
