import { describe, expect, it } from 'vitest'
import type { Skill } from '../src/shared/types'
import { movedOf, skillLibrary, titleOf } from '../src/renderer/src/pages/skills/shelves'

const skill = (name: string, extra: Partial<Skill> = {}): Skill => ({ name, description: name, body: '', frontmatter: {}, dir: '', files: [], updatedAt: 0, source: null, ...extra })
const from = (id: string) => ({ source: { registry: 'skills.sh' as const, id, hash: null, installedAt: 0, url: '' } })

describe('the Skills page', () => {
  const skills = [
    skill('a', from('leon/taste/a')),
    skill('b', from('leon/taste/b')),
    skill('solo', from('acme/one/solo')),
    skill('mine'),
    skill('code-review', { builtIn: true }),
    skill('3d-modeling', { builtIn: true }),
    skill('threejs-environments', { builtIn: true })
  ]
  const repos = [
    { repo: 'leon/taste', url: 'https://github.com/leon/taste', skills: ['a', 'b'] },
    { repo: 'acme/one', url: 'https://github.com/acme/one', skills: ['solo'] }
  ]
  const packs = [{ id: '3d', title: '3D and games', skills: ['3d-modeling', 'threejs-environments'] }]
  const names = (l: ReturnType<typeof skillLibrary>) => ({ groups: l.groups.map((g) => [g.title, g.skills.map((s) => s.skill.name)]), singles: l.singles.map((s) => s.skill.name) })

  it('groups skills that came together, and lists the rest: built in, downloaded, then yours', () => {
    expect(names(skillLibrary(skills, repos, {}, packs))).toEqual({
      groups: [
        ['3D and games', ['3d-modeling', 'threejs-environments']],
        ['Taste', ['a', 'b']]
      ],
      singles: ['code-review', 'solo', 'mine']
    })
  })

  it('counts and filters by where a skill came from', () => {
    expect(skillLibrary(skills, repos, {}, packs).counts).toEqual({ all: 7, built: 3, downloaded: 3, yours: 1 })
    expect(names(skillLibrary(skills, repos, {}, packs, { query: '', from: 'downloaded' }))).toEqual({ groups: [['Taste', ['a', 'b']]], singles: ['solo'] })
    expect(names(skillLibrary(skills, repos, {}, packs, { query: '', from: 'yours' }))).toEqual({ groups: [], singles: ['mine'] })
  })

  it('keeps a group while a search matches one of its skills or its name', () => {
    expect(names(skillLibrary(skills, repos, {}, packs, { query: 'three', from: 'all' }))).toEqual({ groups: [['3D and games', ['threejs-environments']]], singles: [] })
    expect(names(skillLibrary(skills, repos, {}, packs, { query: 'taste', from: 'all' })).groups).toEqual([['Taste', ['a', 'b']]])
  })

  it('knows a skill added by the skills CLI from its lock file', () => {
    const l = skillLibrary([skill('x'), skill('y')], [{ repo: 'leon/taste', url: '', skills: ['x'] }], {}, [])
    expect(l.singles.map((s) => [s.skill.name, s.from, s.repo])).toEqual([['x', 'downloaded', 'leon/taste'], ['y', 'yours', null]])
  })

  it('puts the most used first within each kind', () => {
    expect(skillLibrary([skill('p'), skill('q')], [], { q: { total: 3, lastUsedAt: 1 } }, []).singles.map((s) => s.skill.name)).toEqual(['q', 'p'])
  })

  it('writes names the way people do, and spots a skill that moved', () => {
    expect([titleOf('code-review'), titleOf('threejs-environments'), titleOf('3d-modeling')]).toEqual(['Code review', 'Three.js environments', '3D modeling'])
    expect(movedOf(skill('brandkit', { description: 'Moved to github.com/leon/x. Runs only when called by name.' }))).toBe(true)
    expect(movedOf(skill('x', { description: 'Removes moved files' }))).toBe(false)
  })
})
