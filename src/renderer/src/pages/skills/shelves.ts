import type { Skill, SkillGroup } from '@shared/types'

export type Usage = Record<string, { total: number; lastUsedAt: number }>

export type SkillFrom = 'built' | 'downloaded' | 'yours'

export interface LibrarySkill {
  skill: Skill
  title: string
  from: SkillFrom
  repo: string | null
}

export interface LibraryGroup {
  key: string
  title: string
  from: SkillFrom
  repo: string | null
  url: string | null
  skills: LibrarySkill[]
}

export interface SkillLibrary {
  groups: LibraryGroup[]
  singles: LibrarySkill[]
  counts: Record<'all' | SkillFrom, number>
}

export const movedOf = (s: Skill) => /^moved to\b/i.test(s.description.trim())

const SPELLED: Record<string, string> = { '3d': '3D', threejs: 'Three.js', webgl: 'WebGL', ui: 'UI', ux: 'UX', ai: 'AI', api: 'API', pdf: 'PDF', css: 'CSS', html: 'HTML', sql: 'SQL', mcp: 'MCP', seo: 'SEO', nestjs: 'NestJS', nextjs: 'Next.js' }

export const titleOf = (name: string) => {
  const words = name.split('-').filter(Boolean).map((w) => SPELLED[w] ?? w)
  return words.map((w, i) => (i ? w : w[0].toUpperCase() + w.slice(1))).join(' ')
}

export const firstSentence = (text: string) => /^.*?[.!?](?=\s|$)/s.exec(text.trim())?.[0] ?? text.trim()

const ORDER: SkillFrom[] = ['built', 'downloaded', 'yours']
const rank = (x: { from: SkillFrom }) => ORDER.indexOf(x.from)

export function skillLibrary(skills: Skill[], repos: SkillGroup[], used: Usage, packs: { id: string; title: string; skills: string[] }[], find: { query: string; from: 'all' | SkillFrom } = { query: '', from: 'all' }): SkillLibrary {
  const repoOf = new Map(repos.flatMap((g) => g.skills.map((n) => [n, g] as const)))
  const all = skills.map((skill): LibrarySkill => {
    const repo = skill.builtIn ? null : (repoOf.get(skill.name)?.repo ?? skill.source?.id.split('/').slice(0, 2).join('/') ?? null)
    return { skill, title: titleOf(skill.name), from: skill.builtIn ? 'built' : repo ? 'downloaded' : 'yours', repo }
  })
  const uses = (s: LibrarySkill) => used[s.skill.name]?.total ?? 0
  const inOrder = (a: LibrarySkill, b: LibrarySkill) => rank(a) - rank(b) || uses(b) - uses(a) || a.title.localeCompare(b.title)
  const grouped = new Set<string>()
  const group = (g: Omit<LibraryGroup, 'skills'>, members: LibrarySkill[]): LibraryGroup[] => {
    if (members.length < 2) return []
    members.forEach((m) => grouped.add(m.skill.name))
    return [{ ...g, skills: [...members].sort(inOrder) }]
  }
  const groups = [
    ...packs.flatMap((p) => group({ key: p.id, title: p.title, from: 'built', repo: null, url: null }, all.filter((s) => s.from === 'built' && p.skills.includes(s.skill.name)))),
    ...repos.flatMap((r) => group({ key: r.repo, title: titleOf(r.repo.split('/')[1]), from: 'downloaded', repo: r.repo, url: r.url }, all.filter((s) => s.from === 'downloaded' && r.skills.includes(s.skill.name))))
  ].sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title))

  const q = find.query.trim().toLowerCase()
  const hit = (s: LibrarySkill, group = '') => !q || `${group} ${s.title} ${s.skill.name} ${s.skill.description}`.toLowerCase().includes(q)
  const kept = (x: { from: SkillFrom }) => find.from === 'all' || x.from === find.from
  return {
    groups: groups.filter(kept).map((g) => ({ ...g, skills: g.skills.filter((s) => hit(s, g.title)) })).filter((g) => g.skills.length),
    singles: all.filter((s) => !grouped.has(s.skill.name) && kept(s) && hit(s)).sort(inOrder),
    counts: { all: all.length, built: all.filter((s) => s.from === 'built').length, downloaded: all.filter((s) => s.from === 'downloaded').length, yours: all.filter((s) => s.from === 'yours').length }
  }
}
