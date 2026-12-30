import { Lang, parse } from '@ast-grep/napi'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MAIN = join(ROOT, 'src', 'main') + sep
const LIMITS = join(ROOT, 'scripts', 'lint-limits.json')
export const MAX_LINES = 1000
const NODE_BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]))

const under = (file, ...dirs) => dirs.some((d) => file.startsWith(join(ROOT, d) + sep))
const isUi = (file) => under(file, 'src/renderer', 'src/runner/renderer', 'src/vscode/webview', 'src/vscode/shared', 'src/shared')
const rel = (abs) => relative(ROOT, abs).split(sep).join('/')

export const SHARED_HELPERS = {
  plural: { home: 'src/shared/text.ts', from: '@shared/text' },
  escapeHtml: { home: 'src/shared/text.ts', from: '@shared/text' },
  wait: { home: 'src/shared/time.ts', from: '@shared/time' }
}

const RULES = {
  'layers/no-main-import': {
    applies: (file) => isUi(file) || under(file, 'src/preload', 'src/vscode'),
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
  'helpers/no-copies': {
    applies: (file) => under(file, 'src', 'tests'),
    message: 'This helper already exists.'
  },
  'size/max-lines': {
    counted: MAX_LINES,
    applies: (file) => under(file, 'src'),
    message: 'Split this file by what each part does.'
  },
  'errors/no-swallow': {
    counted: 0,
    applies: (file) => under(file, 'src'),
    message: 'Handle the error, let it reach the caller, or report it where the user sees it. If dropping it really is right, say why with a lint-allow.'
  },
  'types/no-double-cast': {
    counted: 0,
    applies: (file) => under(file, 'src'),
    message: 'A cast through unknown hides a type that does not fit. Fix the types, or check the value at runtime and narrow it.'
  },
  'react/no-use-effect': {
    counted: 0,
    applies: (file) => under(file, 'src/renderer/src', 'src/runner/renderer', 'src/vscode/webview') && !file.includes(`${sep}lib${sep}`),
    message: 'Load data with useAsync and listen with useEvent (src/renderer/src/lib). A new kind of effect gets its own hook in lib.'
  },
  'tests/no-fixed-sleep': {
    counted: 0,
    applies: (file) => under(file, 'tests'),
    message: 'A fixed wait is too short on a slow machine and too long on a fast one. Wait for the condition with until() from tests/helpers.ts.'
  }
}

const KEPT_COMMENTS = [/^\/\/ lint-allow [\w/-]+:\s*\S/, /^\/\*\s*@vite-ignore\s*\*\/$/]
const EMPTY_VALUE = String.raw`(undefined|null|\{\s*\}|\[\s*\]|false|void 0|''|"")`
const CAST = String.raw`(\s+(as|satisfies)\s+[\w$<>\[\],.|'"\s]+)?`
const SWALLOW_ARGS = new RegExp(String.raw`^\(\s*(\(\s*[\w$]*\s*\)|[\w$]+)\s*=>\s*(${EMPTY_VALUE}|\(\s*${EMPTY_VALUE}\s*\))${CAST}\s*\)$`)
const EFFECTS = new Set(['useEffect', 'useLayoutEffect', 'React.useEffect', 'React.useLayoutEffect'])

let limits
export const loadLimits = () => (limits ??= existsSync(LIMITS) ? JSON.parse(readFileSync(LIMITS, 'utf8')) : {})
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

function measure(abs, text) {
  const root = parse(abs.endsWith('.tsx') ? Lang.Tsx : Lang.TypeScript, text).root()
  const lines = text.split(/\r?\n/)
  const problems = []
  const counted = Object.fromEntries(Object.keys(RULES).filter((r) => 'counted' in RULES[r]).map((r) => [r, []]))
  const report = (rule, node, message = RULES[rule].message) => {
    const { line, column } = node.range().start
    if (!RULES[rule].applies(abs) || allowed(lines, line, rule)) return
    const at = { rule, line: line + 1, column: column + 1, message }
    if (counted[rule]) counted[rule].push(at)
    else problems.push(at)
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
  for (const n of root.findAll({ rule: { kind: 'catch_clause' } })) {
    if (n.field('body')?.text().replace(/\s/g, '') === '{}') report('errors/no-swallow', n)
  }
  for (const n of root.findAll({ rule: { kind: 'call_expression' } })) {
    const fn = n.field('function')
    const args = n.field('arguments')?.text() ?? ''
    const name = fn?.text() ?? ''
    if (fn?.kind() === 'member_expression' && fn.field('property')?.text() === 'catch' && SWALLOW_ARGS.test(args)) report('errors/no-swallow', n)
    if (EFFECTS.has(name)) report('react/no-use-effect', n)
    if (/^(wait|sleep|delay)$/.test(name) && /^\(\s*[\d_]+\s*\)$/.test(args)) report('tests/no-fixed-sleep', n)
    if (name === 'setTimeout' && /^\(\s*[\w$]+\s*,\s*[\d_]+\s*\)$/.test(args)) report('tests/no-fixed-sleep', n)
  }
  for (const n of root.findAll({ rule: { kind: 'as_expression' } })) {
    const inner = n.child(0)
    if (inner?.kind() === 'as_expression' && /\bas\s+unknown$/.test(inner.text())) report('types/no-double-cast', n)
  }
  for (const n of root.findAll({ rule: { any: [{ kind: 'function_declaration' }, { kind: 'variable_declarator' }] } })) {
    const name = n.field('name')?.text()
    const helper = name && Object.hasOwn(SHARED_HELPERS, name) ? SHARED_HELPERS[name] : null
    const top = n.kind() === 'function_declaration' ? n.parent() : n.parent()?.parent()
    const isTop = top?.kind() === 'program' || (top?.kind() === 'export_statement' && top.parent()?.kind() === 'program')
    if (helper && isTop && rel(abs) !== helper.home) report('helpers/no-copies', n, `${RULES['helpers/no-copies'].message} Import ${name} from '${helper.from}'.`)
  }
  return { problems, counted, lines: lineCount(lines) }
}

const valueOf = (rule, m) => (rule === 'size/max-lines' ? m.lines : m.counted[rule].length)

export function counts(file, text) {
  const m = measure(resolve(ROOT, file), text)
  return Object.fromEntries(Object.keys(m.counted).map((r) => [r, valueOf(r, m)]))
}

export function lintSource(file, text, given = loadLimits()) {
  const abs = resolve(ROOT, file)
  const m = measure(abs, text)
  const found = [...m.problems]
  for (const rule of Object.keys(m.counted)) {
    if (!RULES[rule].applies(abs)) continue
    const n = valueOf(rule, m)
    const limit = given[rule]?.[rel(abs)] ?? RULES[rule].counted
    if (n <= limit) continue
    const note = `${n} in this file, over its limit of ${limit} (scripts/lint-limits.json, which may only go down). ${RULES[rule].message}`
    if (rule === 'size/max-lines') found.push({ rule, line: limit + 1, column: 1, message: `${n} lines, over its limit of ${limit} (scripts/lint-limits.json, which may only go down). ${RULES[rule].message}` })
    else for (const at of m.counted[rule]) found.push({ ...at, message: note })
  }
  return found
}

export function staleLimits(given, measured) {
  const out = {}
  for (const [rule, files] of Object.entries(given)) {
    for (const [file, limit] of Object.entries(files)) {
      const n = measured[rule]?.[file]
      const floor = RULES[rule]?.counted ?? 0
      if (n === undefined || n <= floor) (out[rule] ??= {})[file] = null
      else if (n < limit) (out[rule] ??= {})[file] = n
    }
  }
  return out
}

function* sourceFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) yield* sourceFiles(p)
    else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) yield p
  }
}

function sorted(obj) {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)).map(([r, files]) => [r, Object.fromEntries(Object.entries(files).sort(([, a], [, b]) => b - a))]))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let problems = 0
  const given = loadLimits()
  const measured = {}
  for (const top of ['src', 'tests']) {
    for (const file of sourceFiles(join(ROOT, top))) {
      const text = readFileSync(file, 'utf8')
      const r = rel(file)
      for (const [rule, n] of Object.entries(counts(file, text))) {
        if (!RULES[rule].applies(file)) continue
        if (given[rule]?.[r] !== undefined) (measured[rule] ??= {})[r] = n
      }
      for (const p of lintSource(file, text, given)) {
        problems++
        console.log(`${r}:${p.line}:${p.column}  ${p.rule}  ${p.message}`)
      }
    }
  }
  const stale = staleLimits(given, measured)
  if (process.argv.includes('--update-limits')) {
    const next = {}
    for (const [rule, files] of Object.entries(given)) {
      for (const [file, n] of Object.entries(files)) {
        const s = stale[rule]?.[file]
        if (s !== null) (next[rule] ??= {})[file] = s ?? n
      }
    }
    writeFileSync(LIMITS, JSON.stringify(sorted(next), null, 2) + '\n')
    console.log('lint: lowered the limits in scripts/lint-limits.json to what the code has now')
  } else {
    for (const [rule, files] of Object.entries(stale)) {
      for (const [file, n] of Object.entries(files)) {
        problems++
        console.log(`scripts/lint-limits.json  ${rule}  ${file} ${n === null ? 'no longer needs an entry' : `is down to ${n}`}. Run npm run lint -- --update-limits to lower its limit.`)
      }
    }
  }
  console.log(problems ? `\n${problems} problem${problems === 1 ? '' : 's'}` : 'lint: no problems')
  process.exit(problems ? 1 : 0)
}
