// Checks the rules that used to live only in people's heads, so an agent learns them from a failing run instead of
// from prose. Each message says what to do instead. Run `npm run lint`; CI runs it on every push and PR.
//
// A line that must break a rule says why on the line above (or at its end):
//   // lint-allow types/no-any: linkedom's DOM has no types in the main process
import { Lang, parse } from '@ast-grep/napi'
import { readdirSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MAIN = join(ROOT, 'src', 'main') + sep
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
  }
}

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
export function lintSource(file, text) {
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
  return found
}

function* sourceFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) yield* sourceFiles(p)
    else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) yield p
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let count = 0
  for (const top of ['src', 'tests']) {
    for (const file of sourceFiles(join(ROOT, top))) {
      for (const p of lintSource(file, readFileSync(file, 'utf8'))) {
        count++
        console.log(`${relative(ROOT, file).split(sep).join('/')}:${p.line}:${p.column}  ${p.rule}  ${p.message}`)
      }
    }
  }
  console.log(count ? `\n${count} problem${count === 1 ? '' : 's'}` : 'lint: no problems')
  process.exit(count ? 1 : 0)
}
