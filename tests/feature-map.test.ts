import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { featuresOf, MAP, SKILL, staleFeatures, touchedFeatures } from '../scripts/check-feature-map.mjs'

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [relative('.', join(dir, e.name)).split(sep).join('/')]))

describe('verify-cloth feature map', () => {
  it('gives every page and phone screen a feature that verifies it', () => {
    const unclaimed = [...files('src/renderer/src/pages'), ...files('src/renderer/src/mobile')].filter((f) => !featuresOf(f).length)
    expect(unclaimed).toEqual([])
  })

  it('has a feature file for every mapped feature, and a map entry for every feature file', () => {
    const docs = readdirSync(join(SKILL, 'features')).filter((f) => f.endsWith('.md') && f !== 'README.md').map((f) => f.replace(/\.md$/, ''))
    expect(Object.keys(MAP).sort()).toEqual(docs.sort())
  })

  it('maps only paths that exist', () => {
    expect(Object.values(MAP).flat().filter((p) => !existsSync(p))).toEqual([])
  })

  it('maps every journey', () => {
    const order = /const order = \[([^\]]+)\]/.exec(readFileSync(join(SKILL, 'scripts', 'journeys.mjs'), 'utf8'))![1]
    const journeys = [...order.matchAll(/'([a-z]+)'/g)].map((m) => m[1])
    expect(journeys.filter((j) => !MAP[j])).toEqual([])
  })

  it('flags a changed page whose feature file and journeys did not change', () => {
    expect(staleFeatures(['src/renderer/src/pages/Dashboard.tsx'])).toEqual([{ id: 'dashboard', files: ['src/renderer/src/pages/Dashboard.tsx'] }])
    expect(staleFeatures(['src/renderer/src/pages/Dashboard.tsx', `${SKILL}/features/dashboard.md`])).toEqual([])
    expect(staleFeatures(['src/renderer/src/pages/Dashboard.tsx', `${SKILL}/scripts/journeys.mjs`])).toEqual([])
    expect(staleFeatures(['src/main/agent/chat.ts', 'README.md'])).toEqual([])
  })

  it('names each feature a change touches once', () => {
    expect(touchedFeatures(['src/renderer/src/pages/Chat.tsx', 'src/renderer/src/pages/chat/ChatView.tsx', 'src/renderer/src/pages/Dashboard.tsx', 'src/main/api.ts'])).toEqual(['chat', 'dashboard'])
  })
})
