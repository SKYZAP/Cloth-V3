import type { Skill, SkillGroup } from '@shared/types'

export type Usage = Record<string, { total: number; lastUsedAt: number }>

export interface Shelf {
  key: string
  title: string
  repo: string | null
  url: string | null
  skills: Skill[]
  uses: number
}

export const usesOf = (used: Usage, name: string) => used[name]?.total ?? 0
const byUse = (used: Usage) => (a: Skill, b: Skill) => usesOf(used, b.name) - usesOf(used, a.name) || a.name.localeCompare(b.name)

export function buildShelves(skills: Skill[], groups: SkillGroup[], used: Usage): Shelf[] {
  const named = new Map(skills.map((s) => [s.name, s]))
  const inSet = new Set<string>()
  const shelves: Shelf[] = []
  for (const g of groups) {
    const members = g.skills.map((n) => named.get(n)).filter((s): s is Skill => !!s)
    if (members.length < 2) continue
    members.forEach((s) => inSet.add(s.name))
    shelves.push({ key: g.repo, title: g.repo.split('/')[1], repo: g.repo, url: g.url, skills: members.sort(byUse(used)), uses: members.reduce((n, s) => n + usesOf(used, s.name), 0) })
  }
  const singles = skills.filter((s) => !inSet.has(s.name))
  if (singles.length) shelves.push({ key: 'singles', title: 'Single skills', repo: null, url: null, skills: singles.sort(byUse(used)), uses: singles.reduce((n, s) => n + usesOf(used, s.name), 0) })
  return shelves.sort((a, b) => b.uses - a.uses || Number(!a.repo) - Number(!b.repo) || a.title.localeCompare(b.title))
}

export const movedOf = (s: Skill) => /^moved to\b/i.test(s.description.trim())

export const EVERYDAY = ['code-review', 'write-tests', 'release-notes', 'summarise-documents', 'check-my-app']

export const titleOf = (name: string) => {
  const words = name.replace(/-/g, ' ')
  return words[0].toUpperCase() + words.slice(1)
}

export const firstSentence = (text: string) => /^.*?[.!?](?=\s|$)/s.exec(text.trim())?.[0] ?? text.trim()

export interface SkillSections {
  everyday: Skill[]
  mine: Skill[]
  packs: { id: string; skills: Skill[] }[]
  sets: Shelf[]
}

export function skillSections(skills: Skill[], groups: SkillGroup[], used: Usage, packs: { id: string; skills: string[] }[]): SkillSections {
  const packOf = new Map(packs.flatMap((p) => p.skills.map((s) => [s, p.id] as const)))
  const shelves = buildShelves(skills.filter((s) => !packOf.has(s.name)), groups, used)
  const singles = shelves.find((s) => !s.repo)?.skills ?? []
  return {
    everyday: EVERYDAY.map((n) => singles.find((s) => s.name === n)).filter((s): s is Skill => !!s),
    mine: singles.filter((s) => !EVERYDAY.includes(s.name)),
    packs: packs.map((p) => ({ id: p.id, skills: skills.filter((s) => packOf.get(s.name) === p.id) })),
    sets: shelves.filter((s) => s.repo)
  }
}
