import { spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const SKILL = '.claude/skills/verify-cloth'
export const MAP = JSON.parse(readFileSync(join(ROOT, SKILL, 'features', 'map.json'), 'utf8'))

export const featuresOf = (file) => Object.keys(MAP).filter((id) => MAP[id].some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p)))

export const NOT_ON_PULL_REQUESTS = ['local', 'phone']

export const touchedFeatures = (changed) => [...new Set(changed.flatMap(featuresOf))].sort()

export function staleFeatures(changed) {
  const touched = new Set(changed)
  if (touched.has(`${SKILL}/scripts/journeys.mjs`)) return []
  const out = new Map()
  for (const file of changed) {
    for (const id of featuresOf(file)) {
      if (touched.has(`${SKILL}/features/${id}.md`)) continue
      out.set(id, [...(out.get(id) ?? []), file])
    }
  }
  return [...out].map(([id, files]) => ({ id, files }))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const base = process.argv[2] ?? 'origin/master'
  const diff = spawnSync('git', ['diff', '--name-only', `${base}...HEAD`], { cwd: ROOT, encoding: 'utf8' })
  if (diff.status !== 0) {
    console.log(`feature map: could not diff against ${base}: ${diff.stderr.trim()}`)
    process.exit(0)
  }
  const changed = diff.stdout.split(/\r?\n/).filter(Boolean)
  const touched = touchedFeatures(changed).filter((id) => !NOT_ON_PULL_REQUESTS.includes(id)).join(',')
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `features=${touched}\n`)
  console.log(`feature map: this change touches ${touched || 'no feature'}`)
  const stale = staleFeatures(changed)
  for (const { id, files } of stale) {
    console.log(`::warning file=${files[0]},title=Feature map may be out of date::${files.join(', ')} changed, but neither ${SKILL}/features/${id}.md nor journeys.mjs did. If what users see changed, update the ${id} journey; otherwise ignore this.`)
  }
  if (!stale.length) console.log('feature map: every changed page has its journey or feature file changed too')
}
