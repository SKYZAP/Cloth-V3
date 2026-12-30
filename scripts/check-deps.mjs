// Fails packaging when node_modules has drifted from package-lock.json. electron-builder copies whatever is
// installed, so a dependency added to package.json but never installed ships as a missing module and the app
// crashes at startup (1.4.1: "Cannot find package 'marked'"). Fix a failure with `npm ci`.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

// Dev dependencies count too: the build bundles many of them (react, three), so one that is not installed breaks it.
const r = spawnSync('npm ls --all --json', { shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
let problems = []
try {
  problems = JSON.parse(r.stdout).problems ?? []
} catch {
  problems = [r.stderr.trim() || 'npm ls produced no readable output']
}
const reported = problems.length

// npm installs the dependencies of optional packages it skips for this platform (sharp's wasm32 build on
// Windows), then `npm ls` calls them extraneous, and `npm ci` puts them back. They are not drift when the
// lockfile has the same package at the same path and version.
const locked = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages ?? {}
problems = problems.filter((p) => {
  const m = /^extraneous: \S+@(\S+) .*?[\\/](node_modules[\\/].+)$/.exec(p)
  if (!m) return true
  const entry = locked[m[2].replaceAll('\\', '/')]
  return !(entry?.optional && entry.version === m[1])
})
if (r.status !== 0 && reported === 0) problems = [r.stderr.trim() || `npm ls exited with ${r.status}`]

if (problems.length) {
  console.error('Installed dependencies do not match package-lock.json, so the app would ship broken:')
  for (const p of problems.slice(0, 20)) console.error(`  - ${p}`)
  if (problems.length > 20) console.error(`  … and ${problems.length - 20} more`)
  console.error('Run `npm ci`, then package again.')
  process.exit(1)
}
console.log('Dependencies match package-lock.json.')
