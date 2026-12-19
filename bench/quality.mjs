import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const START = 'bench-start'

const CODE = /\.(m?[jt]sx?|cjs|cts|py|go|rs|java|kt|c|cc|cpp|h|hpp|cs|rb|php|swift)$/i
const DOC = /\.(md|mdx|txt|rst|adoc)$/i
const TEST = /(^|\/)(tests?|__tests__|spec|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$/i
const HASH_COMMENTS = /\.(py|rb)$/i

const git = (args, cwd) => {
  const r = spawnSync('git', ['-c', 'user.name=bench', '-c', 'user.email=bench@localhost', ...args], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return r.stdout ?? ''
}

export function markStart(dir) {
  git(['tag', '-f', START], dir)
}

export function changes(dir, base = START) {
  git(['add', '-A'], dir)
  const scope = ['--', '.', ':!package-lock.json']
  const patch = git(['diff', '--cached', base, ...scope], dir)
  const numstat = git(['diff', '--cached', '--numstat', base, ...scope], dir)
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [a, d, path] = l.split('\t')
      return { path, added: Number(a) || 0, removed: Number(d) || 0 }
    })
  git(['reset', '-q'], dir)
  return { patch, numstat }
}

export function addedLines(patch) {
  const files = new Map()
  let current = null
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++ ')) {
      current = line === '+++ /dev/null' ? null : line.slice(4).replace(/^b\//, '')
      if (current && !files.has(current)) files.set(current, [])
      continue
    }
    if (current && line.startsWith('+')) files.get(current).push(line.slice(1))
  }
  return files
}

export function kind(path) {
  if (DOC.test(path)) return 'doc'
  if (!CODE.test(path)) return 'other'
  return TEST.test(path) ? 'test' : 'code'
}

const isComment = (path, line) => {
  const t = line.trim()
  if (/^(\/\/|\/\*|\*\/|\*\s|\*$)/.test(t)) return true
  return HASH_COMMENTS.test(path) && t.startsWith('#') && !t.startsWith('#!')
}

const MARKERS = {
  comments: (path, line) => isComment(path, line),
  emptyCatch: (_, line) => /catch\s*(\([^)]*\))?\s*\{\s*\}|\.catch\(\s*(\(\s*\w*\s*\)|\w+)\s*=>\s*(\{\s*\}|undefined|null)\s*\)/.test(line),
  any: (_, line) => /(:\s*any\b|\bas any\b|<any>)/.test(line),
  doubleCasts: (_, line) => /\bas unknown as\b/.test(line),
  tsIgnore: (_, line) => /@ts-(ignore|nocheck|expect-error)/.test(line)
}

export function quality(patch, linesOf = () => 0) {
  const q = { codeLines: 0, testLines: 0, docLines: 0, comments: 0, emptyCatch: 0, any: 0, doubleCasts: 0, tsIgnore: 0, fixedSleeps: 0, largestFile: 0, slop: 0 }
  for (const [path, lines] of addedLines(patch)) {
    const k = kind(path)
    if (k === 'doc') q.docLines += lines.length
    if (k !== 'code' && k !== 'test') continue
    if (k === 'code') q.codeLines += lines.length
    else q.testLines += lines.length
    for (const line of lines) {
      for (const [name, hit] of Object.entries(MARKERS)) if (hit(path, line)) q[name]++
      if (k === 'test' && /\b(sleep|delay)\(\s*\d|\bsetTimeout\([^;]*,\s*\d+\s*\)/.test(line)) q.fixedSleeps++
    }
    q.largestFile = Math.max(q.largestFile, linesOf(path))
  }
  q.slop = q.comments + q.emptyCatch + q.any + q.doubleCasts + q.tsIgnore + q.fixedSleeps
  return q
}

export function fileLines(dir) {
  return (path) => {
    const p = join(dir, path)
    return existsSync(p) ? readFileSync(p, 'utf8').split('\n').length : 0
  }
}
