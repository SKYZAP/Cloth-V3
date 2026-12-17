import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TESTS = [/^tests\//, /^\.claude\/skills\/verify-cloth\/scripts\/journeys\.mjs$/]
const EXEMPT = /^fix\((build|ci|bench|docs|release)\)/
const UNTESTED = /^Untested: \S/m

export function untestedFixes(commits) {
  return commits.filter((c) => /^fix[(:!]/.test(c.subject) && !EXEMPT.test(c.subject) && !UNTESTED.test(c.body) && !c.files.some((f) => TESTS.some((t) => t.test(f))))
}

function commitsSince(base) {
  const log = spawnSync('git', ['log', '--format=%x1e%H%x1f%s%x1f%b%x1f', '--name-only', `${base}..HEAD`], { cwd: ROOT, encoding: 'utf8' })
  if (log.status !== 0) throw new Error(`git log ${base}..HEAD failed: ${log.stderr.trim()}`)
  return log.stdout.split('\x1e').filter((c) => c.trim()).map((c) => {
    const [hash, subject, body, files] = c.split('\x1f')
    return { hash, subject, body: body.trim(), files: files.split(/\r?\n/).map((f) => f.trim()).filter(Boolean) }
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bad = untestedFixes(commitsSince(process.argv[2] ?? 'origin/master'))
  for (const c of bad) {
    console.log(`::error title=Fix without a test::${c.hash.slice(0, 7)} "${c.subject}" changes no test. Add a test that failed before the fix and passes now, or say why none can in a line of the commit body starting "Untested: ".`)
  }
  if (!bad.length) console.log('fix commits: each one changes a test')
  process.exit(bad.length ? 1 : 0)
}
