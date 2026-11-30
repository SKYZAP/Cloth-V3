import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BUILTIN_RULES, seedBuiltinRules } from '../src/main/agent/builtin-rules'
import { parse } from '@ast-grep/napi'
import { checkRules, loadRules, type CodeRule } from '../src/main/agent/rules'

/** For each rule: a file name and code it must flag, and code it must leave alone. */
const CASES: Record<string, { file: string; flags: string[]; passes: string[] }> = {
  'go-add-cleanup': { file: 'a.go', flags: ['package a\nimport "runtime"\nfunc f(x *T) { runtime.SetFinalizer(x, nil) }\n'], passes: ['package a\nimport "runtime"\nfunc f(x *T) { runtime.AddCleanup(x, done, 0) }\n'] },
  'go-bench-loop': {
    file: 'a_test.go',
    flags: ['package a\nimport "testing"\nfunc BenchmarkX(b *testing.B) {\n\tfor i := 0; i < b.N; i++ {\n\t\twork()\n\t}\n}\n'],
    passes: ['package a\nimport "testing"\nfunc BenchmarkX(b *testing.B) {\n\tfor b.Loop() {\n\t\twork()\n\t}\n}\n']
  },
  'go-exp-promoted': { file: 'a.go', flags: ['package a\nimport "golang.org/x/exp/slices"\n', 'package a\nimport (\n\t"fmt"\n\t"golang.org/x/exp/maps"\n)\n'], passes: ['package a\nimport "slices"\n', 'package a\nimport "golang.org/x/exp/constraints"\n'] },
  'go-ioutil': { file: 'a.go', flags: ['package a\nimport "io/ioutil"\n'], passes: ['package a\nimport "io"\n'] },
  'go-join-hostport': { file: 'a.go', flags: ['package a\nfunc f() string { return fmt.Sprintf("%s:%d", host, port) }\n'], passes: ['package a\nfunc f() string { return net.JoinHostPort(host, strconv.Itoa(port)) }\n', 'package a\nfunc f() string { return fmt.Sprintf("%s=%d", k, v) }\n'] },
  'go-new-expr': { file: 'a.go', flags: ['package a\nfunc ptr[T any](v T) *T { return &v }\n', 'package a\nfunc intPtr(v int) *int { return &v }\n'], passes: ['package a\nfunc f(v int) *T { return &T{v} }\n'] },
  'go-rand-v2': { file: 'a.go', flags: ['package a\nimport "math/rand"\n'], passes: ['package a\nimport "math/rand/v2"\n', 'package a\nimport "crypto/rand"\n'] },
  'go-range-int': { file: 'a.go', flags: ['package a\nfunc f(n int) {\n\tfor i := 0; i < n; i++ {\n\t\tuse(i)\n\t}\n}\n'], passes: ['package a\nfunc f(n int) {\n\tfor i := range n {\n\t\tuse(i)\n\t}\n}\n', 'package a\nfunc f(n int) {\n\tfor i := 0; i < n; i += 2 {\n\t\tuse(i)\n\t}\n}\n'] },
  'rs-box-leak': { file: 'a.rs', flags: ['fn f() -> &\'static str { Box::leak(s.into_boxed_str()) }\n'], passes: ['fn f() -> Box<str> { s.into_boxed_str() }\n'] },
  'rs-future-prelude': { file: 'a.rs', flags: ['use std::future::Future;\n', 'fn f() -> impl std::future::Future<Output = ()> { async {} }\n'], passes: ['fn f() -> impl Future<Output = ()> { async {} }\n', 'use std::future::ready;\n'] },
  'rs-lazylock': { file: 'a.rs', flags: ['static X: OnceLock<u32> = OnceLock::new();\n', 'use once_cell::sync::Lazy;\n'], passes: ['static X: LazyLock<u32> = LazyLock::new(|| 1);\n'] },
  'rs-match-ergonomics': { file: 'a.rs', flags: ['fn f(o: Option<String>) { match o { Some(ref s) => use_it(s), None => {} } }\n'], passes: ['fn f(o: &Option<String>) { match o { Some(s) => use_it(s), None => {} } }\n'] },
  'rs-result-type': { file: 'a.rs', flags: ['type Result<T> = std::result::Result<T, Error>;\n'], passes: ['type Result<T, E = Error> = std::result::Result<T, E>;\n'] },
  'ts-bare-catch': { file: 'a.ts', flags: ['try { run() } catch (_err) { return null }\n'], passes: ['try { run() } catch { return null }\n', 'try { run() } catch (err) { log(err) }\n'] },
  'ts-import-type': { file: 'a.ts', flags: ["let x: import('./config').Config\n", "type M = typeof import('./mod')\n"], passes: ["import type { Config } from './config'\nlet x: Config\n", "const m = await import('./mod')\n"] },
  'ts-no-any': { file: 'a.ts', flags: ['function f(x: any) {}\n', 'const y = z as any\n'], passes: ['function f(x: unknown) {}\n', '// any value works here\nconst company = 1\n', "const s = 'any'\n"] },
  'ts-no-deprecated-leftovers': { file: 'a.ts', flags: ['/** @deprecated Use load instead. */\nexport const read = load\n'], passes: ['/** Loads it. */\nexport const read = load\n'] },
  'ts-no-dynamic-import': { file: 'a.ts', flags: ["const { x } = await import('./x')\n"], passes: ["import { x } from './x'\n"] },
  'ts-no-inline-cast-access': { file: 'a.ts', flags: ['const n = (v as { name: string }).name\n', "const n = (v as { [k: string]: string })['k']\n"], passes: ['const n = (v as Named).name\n', 'const n = v.name\n'] },
  'ts-no-local-is-record': {
    file: 'a.ts',
    flags: ["function isRecord(v: unknown): v is Record<string, unknown> { return typeof v === 'object' }\n", "const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object'\n"],
    passes: ['const ok = isRecord(v)\n']
  },
  'ts-no-return-type': { file: 'a.ts', flags: ['let s: ReturnType<typeof createService>\n'], passes: ['let s: Service\n', 'let timer: ReturnType<typeof setInterval> | null = null\n','type Ret<F extends (...a: never[]) => unknown> = ReturnType<F>\n'] },
  'ts-no-test-timers': { file: 'src/a.test.ts', flags: ['await new Promise((r) => setTimeout(r, 50))\n'], passes: ['vi.advanceTimersByTime(50)\n'] },
  'ts-no-tiny-functions': {
    file: 'a.ts',
    flags: ['function isEmpty(value: string): boolean {\n  return value.length === 0\n}\n', 'const getName = (user: User) => user.profile.name\n', 'const double = (value: number) => {\n  return value * 2\n}\n'],
    passes: ['export function isEmpty(value: string) {\n  return value.length === 0\n}\n', 'function isUser(v: unknown): v is User {\n  return true\n}\n', 'function f(a: number) {\n  const b = a + 1\n  return b\n}\n', 'items.map((item) => item.id)\n']
  },
  'ts-promise-with-resolvers': { file: 'a.ts', flags: ['const p = new Promise((resolve, reject) => { done = resolve })\n'], passes: ['const { promise, resolve } = Promise.withResolvers<void>()\n', 'const p = new Promise(executor)\n'] },
  'ts-redundant-clear-guard': { file: 'a.ts', flags: ['if (timer) clearTimeout(timer)\n', 'if (timer !== null) {\n  clearInterval(timer)\n}\n'], passes: ['clearTimeout(timer)\n', 'if (timer) clearTimeout(other)\n'] },
  'ts-set-map': { file: 'a.ts', flags: ["const KINDS = new Set(['a', 'b'])\n", "const LABELS = new Map([['a', 'A'], ['b', 'B']])\n"], passes: ['const seen = new Set<string>()\n', 'const ids = new Set(items.map((i) => i.id))\n', "const m = new Map([[1, 'a']])\n"] },
  'no-magic-numbers': {
    file: 'src/a.ts',
    flags: ['if (password.length < 12) fail()\n', 'setTimeout(run, 30000)\n', 'const total = price * 1.0825\n'],
    passes: ['const MIN_LENGTH = 12\n', 'const TIMEOUT_MS = 30_000\nsetTimeout(run, TIMEOUT_MS)\n', 'const half = items.length / 2\n', 'const config = { retries: 5 }\n', 'function f(limit = 50) {}\n', 'const first = list[3]\n', 'type Level = 1 | 5\n']
  },
  'no-else-after-return': {
    file: 'a.ts',
    flags: ['function f(x: number) {\n  if (x > 0) {\n    return 1\n  } else {\n    log(x)\n  }\n}\n'],
    passes: ['function f(x: number) {\n  if (x > 0) {\n    return 1\n  }\n  log(x)\n}\n', 'function f(x: number) {\n  if (x > 0) {\n    return 1\n  } else if (x < 0) {\n    return 2\n  }\n}\n', 'function f(x: number) {\n  if (x > 0) {\n    log(x)\n  } else {\n    log(1)\n  }\n}\n']
  },
  'deep-nesting': {
    file: 'a.ts',
    flags: ['function f(a, b, c) {\n  if (a) {\n    if (b) {\n      if (c) run()\n    }\n  }\n}\n'],
    passes: ['function f(a, b, c) {\n  if (!a || !b) return\n  if (c) run()\n}\n', 'function f(a, b, c) {\n  if (a) {\n    run()\n  } else if (b) {\n    run()\n  } else if (c) {\n    run()\n  }\n}\n', 'function f(a, b) {\n  if (a) {\n    list.forEach(() => {\n      if (b) {\n        if (a) run()\n      }\n    })\n  }\n}\n']
  }
}

async function seededRules(): Promise<CodeRule[]> {
  const dir = mkdtempSync(join(tmpdir(), 'cloth-builtin-rules-'))
  const store = new Map<string, unknown>()
  await seedBuiltinRules(dir, { get: <T>(k: string, d: T) => (store.has(k) ? (store.get(k) as T) : d), set: (k: string, v: unknown) => void store.set(k, v) })
  return loadRules(mkdtempSync(join(tmpdir(), 'cloth-empty-')), dir)
}

describe('built-in code rules', () => {
  it('every rule has test cases, and every rule file loads in each of its languages', async () => {
    expect(Object.keys(CASES).sort()).toEqual(BUILTIN_RULES.map((r) => r.id).sort())
    const rules = await seededRules()
    for (const rule of BUILTIN_RULES) expect(rules.filter((r) => r.id === rule.id).length, rule.id).toBe(rule.languages.length)
  })

  it('every copy of every rule compiles in its language (Cloth skips a rule that errors, silently)', async () => {
    const broken: string[] = []
    for (const rule of await seededRules()) {
      try {
        parse(rule.lang, 'x').root().findAll(rule.config)
      } catch (error) {
        broken.push(`${rule.id} (${rule.lang}): ${(error as Error).message.split('\n')[0]}`)
      }
    }
    expect(broken).toEqual([])
  })

  const loaded = seededRules()
  for (const [id, c] of Object.entries(CASES)) {
    it(`${id}: flags what it should and nothing else`, async () => {
      const rules = (await loaded).filter((r) => r.id === id)
      for (const code of c.flags) expect(checkRules(c.file, code, rules).length, `should flag:\n${code}`).toBeGreaterThan(0)
      for (const code of c.passes) expect(checkRules(c.file, code, rules), `should pass:\n${code}`).toEqual([])
    })
  }

  it('adds each rule once: a deleted or edited rule file stays that way', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-builtin-seed-'))
    const store = new Map<string, unknown>()
    const kv = { get: <T>(k: string, d: T) => (store.has(k) ? (store.get(k) as T) : d), set: (k: string, v: unknown) => void store.set(k, v) }
    expect((await seedBuiltinRules(dir, kv)).length).toBe(BUILTIN_RULES.length)
    expect(readdirSync(dir).length).toBe(BUILTIN_RULES.length)
    writeFileSync(join(dir, 'ts-no-any.yml'), '# mine\n')
    const deleted = join(dir, 'go-ioutil.yml')
    require('node:fs').rmSync(deleted)
    expect(await seedBuiltinRules(dir, kv)).toEqual([])
    expect(existsSync(deleted)).toBe(false)
    expect(readFileSync(join(dir, 'ts-no-any.yml'), 'utf8')).toBe('# mine\n')
  })
})
