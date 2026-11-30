import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import type { Kv } from '../core/db'

/**
 * Code rule checks Cloth ships with, written to the global rules folder once each (like the built-in
 * skills): a rule the user edits or deletes stays that way. Most are ports of oh-my-pi's bundled rules
 * (https://github.com/can1357/oh-my-pi, packages/coding-agent/src/discovery/builtin-rules, MIT licence),
 * which OMP matches with regular expressions on the model's output; here they are ast-grep rules, so
 * strings and comments don't trigger them. The last three check the "how to write code" guidance.
 */
export interface BuiltinRule {
  id: string
  /** ast-grep languages; the rule file holds one copy per language. */
  languages: string[]
  severity: 'error' | 'warning' | 'hint'
  message: string
  /** The ast-grep rule, or one per language where the grammars' node kinds differ. */
  rule: Record<string, unknown> | ((language: string) => Record<string, unknown>)
  files?: string[]
  ignores?: string[]
  /** Where the rule comes from, for the file's header. */
  source: 'omp' | 'cloth'
}

const TS = ['TypeScript', 'Tsx']
const JS_AND_TS = ['TypeScript', 'Tsx', 'JavaScript']
const TESTS = ['*.test.*', '*.spec.*', '**/tests/**', '**/__tests__/**']
const FUNCTION_KINDS = ['function_declaration', 'function_expression', 'arrow_function', 'method_definition', 'generator_function_declaration']
const functionBoundary = { any: FUNCTION_KINDS.map((kind) => ({ kind })) }
/** A single- or double-quoted string literal, and a Map entry keyed by one, for regexes over source text. */
const STRING = `(?:'[^'\\n]*'|"[^"\\n]*")`
const MAP_ENTRY = `\\[\\s*${STRING}\\s*,[^\\[\\]]*\\]`
/** A Go import of exactly this path. */
const goImport = (path: string) => ({ kind: 'import_spec', has: { field: 'path', regex: `^"${path.replace(/[./]/g, (c) => `\\${c}`)}"$` } })

export const BUILTIN_RULES: BuiltinRule[] = [
  // Go
  {
    id: 'go-add-cleanup',
    source: 'omp',
    languages: ['Go'],
    severity: 'hint',
    message: 'Use runtime.AddCleanup (Go 1.24) instead of runtime.SetFinalizer in new code: it can attach several cleanups, never resurrects the object and works on interior pointers.',
    rule: { kind: 'call_expression', has: { field: 'function', regex: '^runtime\\.SetFinalizer$' } }
  },
  {
    id: 'go-bench-loop',
    source: 'omp',
    languages: ['Go'],
    severity: 'hint',
    files: ['*_test.go'],
    message: 'Write benchmarks as `for b.Loop() { … }` (Go 1.24) instead of `for i := 0; i < b.N; i++`: setup outside the loop is not timed and the body is not optimised away.',
    rule: { pattern: 'for $I := 0; $I < $B.N; $I++ { $$$BODY }' }
  },
  {
    id: 'go-exp-promoted',
    source: 'omp',
    languages: ['Go'],
    severity: 'warning',
    message: 'Import the standard library "slices" and "maps" packages instead of golang.org/x/exp/slices and golang.org/x/exp/maps.',
    rule: { any: [goImport('golang.org/x/exp/slices'), goImport('golang.org/x/exp/maps')] }
  },
  {
    id: 'go-ioutil',
    source: 'omp',
    languages: ['Go'],
    severity: 'warning',
    message: 'io/ioutil is deprecated: use os.ReadFile, os.WriteFile, os.ReadDir, os.MkdirTemp, os.CreateTemp and io.ReadAll, io.Discard, io.NopCloser.',
    rule: goImport('io/ioutil')
  },
  {
    id: 'go-join-hostport',
    source: 'omp',
    languages: ['Go'],
    severity: 'warning',
    message: 'Build addresses with net.JoinHostPort(host, strconv.Itoa(port)): fmt.Sprintf("%s:%d", …) breaks on IPv6 hosts, which need brackets.',
    rule: { pattern: 'fmt.Sprintf("%s:%d", $$$ARGS)' }
  },
  {
    id: 'go-new-expr',
    source: 'omp',
    languages: ['Go'],
    severity: 'hint',
    message: 'Use new(expr) (Go 1.26) instead of a helper that returns a pointer to its argument.',
    rule: { any: [{ pattern: 'func $F($V $T) *$T { return &$V }' }, { pattern: 'func $F[$$$TP]($V $T) *$T { return &$V }' }] }
  },
  {
    id: 'go-rand-v2',
    source: 'omp',
    languages: ['Go'],
    severity: 'hint',
    message: 'Use math/rand/v2 instead of math/rand: it seeds itself and has better generators and APIs (rand.N, rand.IntN). For anything secret, use crypto/rand.',
    rule: goImport('math/rand')
  },
  {
    id: 'go-range-int',
    source: 'omp',
    languages: ['Go'],
    severity: 'hint',
    message: 'Write `for i := range n` (Go 1.22) instead of `for i := 0; i < n; i++` when the loop only counts.',
    rule: { pattern: 'for $I := 0; $I < $N; $I++ { $$$BODY }', not: { pattern: 'for $I := 0; $I < $B.N; $I++ { $$$BODY }' } }
  },
  // Rust
  {
    id: 'rs-box-leak',
    source: 'omp',
    languages: ['Rust'],
    severity: 'warning',
    message: 'Box::leak leaks memory on purpose. Own the value instead (a field, an Arc, a LazyLock static), or explain why the leak is required.',
    rule: { pattern: 'Box::leak($$$ARGS)' }
  },
  {
    id: 'rs-future-prelude',
    source: 'omp',
    languages: ['Rust'],
    severity: 'hint',
    message: 'Future is in the prelude: write Future, not std::future::Future, and drop the import.',
    rule: { any: [{ kind: 'scoped_type_identifier', regex: '^std::future::Future$' }, { kind: 'use_declaration', regex: 'std::future::Future\\s*;$' }] }
  },
  {
    id: 'rs-lazylock',
    source: 'omp',
    languages: ['Rust'],
    severity: 'hint',
    message: 'Use std::sync::LazyLock (or LazyCell) for lazily initialised values instead of OnceLock::new() plus get_or_init, or the once_cell crate.',
    rule: { any: [{ pattern: 'OnceLock::new()' }, { kind: 'use_declaration', regex: '\\bonce_cell::' }, { kind: 'scoped_identifier', regex: '^once_cell::' }] }
  },
  {
    id: 'rs-match-ergonomics',
    source: 'omp',
    languages: ['Rust'],
    severity: 'hint',
    message: 'Use match ergonomics: match on a reference (`match &value`) and bind plain names instead of `ref` / `ref mut` patterns.',
    rule: { kind: 'ref_pattern' }
  },
  {
    id: 'rs-result-type',
    source: 'omp',
    languages: ['Rust'],
    severity: 'warning',
    message: 'Give a Result alias a defaulted error parameter, `type Result<T, E = Error> = std::result::Result<T, E>;`, so callers can still name another error type.',
    rule: { pattern: 'type Result<$T> = $R;' }
  },
  // TypeScript
  {
    id: 'ts-bare-catch',
    source: 'omp',
    languages: JS_AND_TS,
    severity: 'hint',
    message: 'The error is unused: write a bare `catch {` instead of `catch (_err)`. Keep a real name when the error is used.',
    rule: { kind: 'catch_clause', has: { field: 'parameter', regex: '^_' } }
  },
  {
    id: 'ts-import-type',
    source: 'omp',
    languages: TS,
    severity: 'warning',
    message: "Import types with `import type { Foo } from 'pkg'` at the top of the file, not inline `import('pkg').Foo` or `typeof import('pkg')`.",
    // In a type position an inline import parses as a call to `import`.
    rule: { kind: 'call_expression', has: { kind: 'import' }, inside: { stopBy: 'end', any: [{ kind: 'type_annotation' }, { kind: 'type_query' }, { kind: 'type_arguments' }, { kind: 'type_alias_declaration' }] } }
  },
  {
    id: 'ts-no-any',
    source: 'omp',
    languages: TS,
    severity: 'warning',
    message: 'Avoid `any`: use `unknown` and narrow it, a generic, the real type, or parse untrusted data with a schema at the boundary.',
    rule: { kind: 'predefined_type', regex: '^any$' }
  },
  {
    id: 'ts-no-deprecated-leftovers',
    source: 'omp',
    languages: TS,
    severity: 'warning',
    message: 'Don\'t leave @deprecated aliases behind after a refactor: update every call site and delete the old name in the same change (unless it is a published API with a migration window).',
    rule: { kind: 'comment', regex: '@deprecated' }
  },
  {
    id: 'ts-no-dynamic-import',
    source: 'omp',
    languages: JS_AND_TS,
    severity: 'hint',
    message: 'Use a static import for a module known when the code is written. Keep `await import()` for genuinely runtime-selected or platform-specific modules, with a short comment saying why.',
    rule: { pattern: 'await import($$$ARGS)' }
  },
  {
    id: 'ts-no-inline-cast-access',
    source: 'omp',
    languages: TS,
    severity: 'warning',
    message: '`(x as { y: T }).y` trusts a shape nobody checked: narrow with `in` or `typeof`, parse it with a schema at the boundary, or cast to a named, validated type.',
    rule: {
      any: [
        { kind: 'member_expression', has: { field: 'object', kind: 'parenthesized_expression', has: { kind: 'as_expression', has: { kind: 'object_type' } } } },
        { kind: 'subscript_expression', has: { field: 'object', kind: 'parenthesized_expression', has: { kind: 'as_expression', has: { kind: 'object_type' } } } }
      ]
    }
  },
  {
    id: 'ts-no-local-is-record',
    source: 'omp',
    languages: TS,
    severity: 'warning',
    message: 'Don\'t write another isRecord guard: it proves an object, not its fields. Parse the data once with a schema at the boundary, or check the properties you use with `typeof`, `in` or a discriminant.',
    rule: {
      any: [
        { kind: 'function_declaration', has: { field: 'name', regex: '^isRecord$' } },
        { kind: 'variable_declarator', all: [{ has: { field: 'name', regex: '^isRecord$' } }, { has: { field: 'value', any: [{ kind: 'arrow_function' }, { kind: 'function_expression' }] } }] }
      ]
    }
  },
  {
    id: 'ts-no-return-type',
    source: 'omp',
    languages: TS,
    severity: 'hint',
    message: 'Name the type instead of `ReturnType<typeof fn>`: export an interface from the module that owns the function and import it where it is used.',
    // Timer handles differ between Node and the browser, so ReturnType<typeof setTimeout> is the usual way to type them.
    rule: {
      kind: 'generic_type',
      has: { field: 'name', regex: '^ReturnType$' },
      not: { any: [{ regex: '^ReturnType<\\s*typeof\\s+(setTimeout|setInterval|setImmediate)\\s*>$' }, { inside: { kind: 'type_alias_declaration', has: { field: 'type_parameters', kind: 'type_parameters' }, stopBy: 'end' } }] }
    }
  },
  {
    id: 'ts-no-test-timers',
    source: 'omp',
    languages: JS_AND_TS,
    severity: 'warning',
    files: TESTS,
    message: 'Don\'t wait on real time in tests (setTimeout, setInterval, Bun.sleep): use fake timers, or wait for the condition itself.',
    rule: { any: [{ pattern: 'setTimeout($$$ARGS)' }, { pattern: 'setInterval($$$ARGS)' }, { pattern: 'Bun.sleep($$$ARGS)' }] }
  },
  {
    id: 'ts-no-tiny-functions',
    source: 'omp',
    languages: TS,
    severity: 'hint',
    message: 'This function only wraps one expression: inline it, unless three or more callers need it to stay in step, it is exported as a domain concept, or it is a type guard.',
    rule: {
      not: { inside: { kind: 'export_statement', stopBy: 'end' } },
      any: [
        {
          kind: 'function_declaration',
          not: { has: { field: 'return_type', has: { kind: 'type_predicate', stopBy: 'end' } } },
          has: { field: 'body', has: { kind: 'return_statement', nthChild: 1 }, not: { has: { nthChild: 2 } } }
        },
        {
          kind: 'variable_declarator',
          inside: { kind: 'lexical_declaration' },
          has: {
            field: 'value',
            kind: 'arrow_function',
            not: { has: { field: 'return_type', has: { kind: 'type_predicate', stopBy: 'end' } } },
            any: [
              { has: { field: 'body', not: { kind: 'statement_block' } } },
              { has: { field: 'body', kind: 'statement_block', has: { kind: 'return_statement', nthChild: 1 }, not: { has: { nthChild: 2 } } } }
            ]
          }
        }
      ]
    }
  },
  {
    id: 'ts-promise-with-resolvers',
    source: 'omp',
    languages: JS_AND_TS,
    severity: 'hint',
    message: 'Use `const { promise, resolve, reject } = Promise.withResolvers<T>()` instead of `new Promise((resolve, reject) => …)` when resolve or reject are needed outside the executor.',
    // An executor that takes resolve (and maybe reject): `(resolve) =>`, `resolve =>` or `function (resolve)`.
    rule: {
      kind: 'new_expression',
      all: [
        { has: { field: 'constructor', regex: '^Promise$' } },
        { has: { field: 'arguments', has: { all: [{ any: [{ kind: 'arrow_function' }, { kind: 'function_expression' }] }, { any: [{ has: { field: 'parameters', regex: '^\\(\\s*[^\\s)]' } }, { has: { field: 'parameter', kind: 'identifier' } }] }] } } }
      ]
    }
  },
  {
    id: 'ts-redundant-clear-guard',
    source: 'omp',
    languages: JS_AND_TS,
    severity: 'hint',
    message: 'clearTimeout, clearInterval and clearImmediate accept null and undefined: drop the guard and call them directly.',
    rule: {
      kind: 'if_statement',
      not: { has: { field: 'alternative', kind: 'else_clause' } },
      any: ['clearTimeout', 'clearInterval', 'clearImmediate'].flatMap((fn) =>
        ['$X', '$X !== null', '$X != null', '$X !== undefined', '$X != undefined'].flatMap((test) => [{ pattern: `if (${test}) ${fn}($X)` }, { pattern: `if (${test}) { ${fn}($X) }` }])
      )
    }
  },
  {
    id: 'ts-set-map',
    source: 'omp',
    languages: TS,
    severity: 'hint',
    message: 'A small fixed table of string keys reads better as a Record (`Record<string, true>` for membership). Keep Set and Map for keys added at runtime, non-string keys, or when you need .size or insertion order.',
    rule: {
      kind: 'new_expression',
      any: [
        // new Set(['a', 'b']): every item a string literal
        { all: [{ has: { field: 'constructor', regex: '^Set$' } }, { has: { field: 'arguments', regex: `^\\(\\s*\\[\\s*${STRING}(\\s*,\\s*${STRING})*\\s*,?\\s*\\]\\s*\\)$` } }] },
        // new Map([['a', 1], ['b', 2]]): every entry a pair keyed by a string literal
        { all: [{ has: { field: 'constructor', regex: '^Map$' } }, { has: { field: 'arguments', regex: `^\\(\\s*\\[\\s*${MAP_ENTRY}(\\s*,\\s*${MAP_ENTRY})*\\s*,?\\s*\\]\\s*\\)$` } }] }
      ]
    }
  },
  // How to write code
  {
    id: 'no-magic-numbers',
    source: 'cloth',
    languages: JS_AND_TS,
    severity: 'hint',
    ignores: TESTS,
    message: 'Give this number a name: a constant (UPPER_CASE at the top of the module) or a config value, unless its meaning is obvious where it stands.',
    // A number is named when it is the value of a constant, a config property, a default, a field or an enum member.
    rule: (language) => ({
      kind: 'number',
      not: {
        any: [
          { regex: '^(0|1|2|10|100|1000)$' },
          { inside: { kind: 'variable_declarator' } },
          { inside: { kind: 'unary_expression', inside: { kind: 'variable_declarator' } } },
          { inside: { kind: 'array', inside: { kind: 'variable_declarator' } } },
          { inside: { kind: 'pair' } },
          { inside: { kind: 'subscript_expression' } },
          { inside: { kind: 'assignment_pattern' } },
          ...(language === 'JavaScript'
            ? [{ inside: { kind: 'field_definition' } }]
            : [{ inside: { kind: 'public_field_definition' } }, { inside: { kind: 'required_parameter' } }, { inside: { kind: 'optional_parameter' } }, { inside: { kind: 'enum_assignment' } }, { inside: { kind: 'literal_type', stopBy: 'end' } }])
        ]
      }
    })
  },
  {
    id: 'no-else-after-return',
    source: 'cloth',
    languages: JS_AND_TS,
    severity: 'hint',
    message: 'The if branch ends in return/throw, so the else is not needed: drop it and un-indent its body (a guard clause).',
    rule: {
      kind: 'if_statement',
      has: { field: 'alternative', kind: 'else_clause', not: { has: { kind: 'if_statement' } } },
      all: [{ has: { field: 'consequence', kind: 'statement_block', has: { any: [{ kind: 'return_statement' }, { kind: 'throw_statement' }], nthChild: { position: 1, reverse: true } } } }]
    }
  },
  {
    id: 'deep-nesting',
    source: 'cloth',
    languages: JS_AND_TS,
    severity: 'hint',
    message: 'Three levels of nested if: return early for the edge cases (guard clauses) or move the inner part into a well-named function.',
    rule: {
      kind: 'if_statement',
      not: { inside: { kind: 'else_clause' } },
      inside: {
        kind: 'if_statement',
        stopBy: functionBoundary,
        not: { inside: { kind: 'else_clause' } },
        inside: { kind: 'if_statement', stopBy: functionBoundary, not: { inside: { kind: 'else_clause' } } }
      }
    }
  }
]

const SEEDED_KEY = 'builtin.rulesSeeded'

/** The YAML rule file for one built-in rule: a short header, then one document per language. */
export function ruleFile(rule: BuiltinRule): string {
  const header =
    rule.source === 'omp'
      ? `# Built into Cloth, ported from oh-my-pi's bundled rules (github.com/can1357/oh-my-pi, MIT licence).\n# Edit or delete this file freely: Cloth adds it only once.\n`
      : '# Built into Cloth. Edit or delete this file freely: Cloth adds it only once.\n'
  const docs = rule.languages.map((language) =>
    stringify({ id: rule.id, language, severity: rule.severity, message: rule.message, ...(rule.files ? { files: rule.files } : {}), ...(rule.ignores ? { ignores: rule.ignores } : {}), rule: typeof rule.rule === 'function' ? rule.rule(language) : rule.rule }, { lineWidth: 0 })
  )
  return header + docs.join('---\n')
}

/** Writes the built-in rules that are missing and were never added before into the global rules folder. Returns their ids. */
export async function seedBuiltinRules(dir: string, kv: Pick<Kv, 'get' | 'set'>, rules = BUILTIN_RULES): Promise<string[]> {
  const seeded = kv.get<string[]>(SEEDED_KEY, [])
  const added: string[] = []
  await mkdir(dir, { recursive: true })
  for (const rule of rules) {
    if (seeded.includes(rule.id)) continue
    const file = join(dir, `${rule.id}.yml`)
    if (!existsSync(file)) {
      await writeFile(file, ruleFile(rule))
      added.push(rule.id)
    }
  }
  const all = [...new Set([...seeded, ...rules.map((r) => r.id)])]
  if (all.length !== seeded.length) kv.set(SEEDED_KEY, all)
  return added
}
