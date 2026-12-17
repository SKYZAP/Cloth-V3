// Checks the rules that used to live only in people's heads, so an agent learns them from a failing run instead of
// from prose. Each message says what to do instead. Run `npm run lint`; CI runs it on every push and PR.
//
// A line that must break a rule says why on the line above (or at its end):
//   // lint-allow types/no-any: linkedom's DOM has no types in the main process
import { Lang, parse } from '@ast-grep/napi'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MAIN = join(ROOT, 'src', 'main') + sep
const SIZES = join(ROOT, 'scripts', 'file-sizes.json')
export const MAX_LINES = 1000
const NODE_BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]))

const under = (file, ...dirs) => dirs.some((d) => file.startsWith(join(ROOT, d) + sep))
// Code that runs in a browser (the desktop window, the phone app, the runner's window) or is shared with it.
const isUi = (file) => under(file, 'src/renderer', 'src/runner/renderer', 'src/shared')

const RULES = {
  'layers/no-main-import': {
    applies: (file) => isUi(file) || under(file, 'src/preload'),
    message: 'src/main runs only in the main process. Put the types both sides need in src/shared and import them from @shared/…'
  },
  'layers/no-node-in-ui': {
    applies: isUi,
    message: 'This code also runs in a browser and the phone app, where Node and Electron do not exist. Reach the main process through window.cloth (src/renderer/src/lib/api.ts) instead.'
  },
  'types/no-any': {
    applies: (file) => under(file, 'src'),
    message: 'Name the type, or use unknown and narrow it. (A type argument such as AgentTool<any> is allowed.)'
  },
  'types/no-ts-ignore': {
    applies: () => true,
    message: 'Fix the type error instead of silencing it; if a library is wrong, wrap it in one typed function.'
  },
  'style/no-comments': {
    applies: (file) => under(file, 'src', 'tests'),
    message: 'Delete the comment. Name things so the code says what it does, turn a rule into a test, a type or a check in scripts/lint.mjs, and put the why in the commit message.'
  },
  'size/max-lines': {
    applies: (file) => under(file, 'src'),
    message: `Split this file by what each part does. Files over ${MAX_LINES} lines are listed in scripts/file-sizes.json and may only shrink.`
  }
}

const KEPT_COMMENTS = [/^\/\/ lint-allow [\w/-]+:\s*\S/, /^\/\*\s*@vite-ignore\s*\*\/$/]

let ceilings
const loadCeilings = () => (ceilings ??= existsSync(SIZES) ? JSON.parse(readFileSync(SIZES, 'utf8')) : {})
const lineCount = (lines) => lines.length - (lines.at(-1) === '' ? 1 : 0)

function specifiers(root) {
  const out = []
  for (const n of root.findAll({ rule: { kind: 'string' } })) {
    const p = n.parent()
    const isImport =
      p?.kind() === 'import_statement' ||
      p?.kind() === 'export_statement' ||
      (p?.kind() === 'arguments' && p.parent()?.kind() === 'call_expression' && p.parent().field('function')?.text() === 'import')
    if (isImport) out.push({ node: n, spec: n.text().slice(1, -1) })
  }
  return out
}

function allowed(lines, line, rule) {
  const re = new RegExp(`lint-allow ${rule.replace('/', '\\/')}:\\s*\\S`)
  return re.test(lines[line] ?? '') || re.test(lines[line - 1] ?? '')
}

/** Problems in one file's text: { rule, line, column, message }, lines and columns counted from 1. */
export function lintSource(file, text, sizes = loadCeilings()) {
  const abs = resolve(ROOT, file)
  const root = parse(abs.endsWith('.tsx') ? Lang.Tsx : Lang.TypeScript, text).root()
  const lines = text.split(/\r?\n/)
  const found = []
  const report = (rule, node) => {
    const { line, column } = node.range().start
    if (RULES[rule].applies(abs) && !allowed(lines, line, rule)) found.push({ rule, line: line + 1, column: column + 1, message: RULES[rule].message })
  }

  for (const { node, spec } of specifiers(root)) {
    if (spec.startsWith('.') && (resolve(dirname(abs), spec) + sep).startsWith(MAIN)) report('layers/no-main-import', node)
    if (NODE_BUILTINS.has(spec) || spec === 'electron' || spec.startsWith('electron/')) report('layers/no-node-in-ui', node)
  }
  for (const n of root.findAll({ rule: { kind: 'predefined_type', regex: '^any$' } })) {
    if (n.parent()?.kind() !== 'type_arguments') report('types/no-any', n)
  }
  for (const n of root.findAll({ rule: { kind: 'comment', regex: '@ts-(ignore|expect-error|nocheck)' } })) report('types/no-ts-ignore', n)
  for (const n of root.findAll({ rule: { kind: 'comment' } })) {
    if (!KEPT_COMMENTS.some((k) => k.test(n.text()))) report('style/no-comments', n)
  }
  const rel = relative(ROOT, abs).split(sep).join('/')
  const limit = sizes[rel] ?? MAX_LINES
  const n = lineCount(lines)
  if (RULES['size/max-lines'].applies(abs) && n > limit) {
    found.push({ rule: 'size/max-lines', line: limit + 1, column: 1, message: `${n} lines, over its limit of ${limit}. ${RULES['size/max-lines'].message}` })
  }
  return found
}

function* sourceFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) yield* sourceFiles(p)
    else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) yield p
  }
}

/** Entries to lower or drop in file-sizes.json, given each listed file's current line count (undefined when it is gone). */
export function staleCeilings(sizes, counts) {
  const out = {}
  for (const [file, limit] of Object.entries(sizes)) {
    const n = counts[file]
    if (n === undefined || n <= MAX_LINES) out[file] = null
    else if (n < limit) out[file] = n
  }
  return out
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let count = 0
  const sizes = loadCeilings()
  const counts = {}
  for (const top of ['src', 'tests']) {
    for (const file of sourceFiles(join(ROOT, top))) {
      const text = readFileSync(file, 'utf8')
      const rel = relative(ROOT, file).split(sep).join('/')
      if (rel in sizes) counts[rel] = lineCount(text.split(/\r?\n/))
      for (const p of lintSource(file, text, sizes)) {
        count++
        console.log(`${rel}:${p.line}:${p.column}  ${p.rule}  ${p.message}`)
      }
    }
  }
  const stale = staleCeilings(sizes, counts)
  if (process.argv.includes('--update-sizes')) {
    const next = Object.fromEntries(Object.entries(sizes).filter(([f]) => stale[f] !== null).map(([f, n]) => [f, stale[f] ?? n]))
    writeFileSync(SIZES, JSON.stringify(next, null, 2) + '\n')
    console.log(`lint: lowered ${Object.keys(stale).length} entr${Object.keys(stale).length === 1 ? 'y' : 'ies'} in scripts/file-sizes.json`)
  } else {
    for (const [file, n] of Object.entries(stale)) {
      count++
      console.log(`scripts/file-sizes.json  size/max-lines  ${file} ${n === null ? 'no longer needs an entry' : `shrank to ${n} lines`}. Run npm run lint -- --update-sizes to lower its limit.`)
    }
  }
  console.log(count ? `\n${count} problem${count === 1 ? '' : 's'}` : 'lint: no problems')
  process.exit(count ? 1 : 0)
}
