import { describe, expect, it } from 'vitest'
import { lintSource, MAX_LINES, staleLimits } from '../scripts/lint.mjs'

const rules = (file: string, text: string) => lintSource(file, text).map((p) => p.rule)

describe('npm run lint', () => {
  it('keeps src/main out of the renderer, shared code and preload', () => {
    expect(rules('src/renderer/src/pages/Evals.tsx', "import type { EvalCase } from '../../../main/evals'")).toEqual(['layers/no-main-import'])
    expect(rules('src/shared/api.ts', "type R = Promise<import('../main/evals').EvalSuiteReport>")).toEqual(['layers/no-main-import'])
    expect(rules('src/preload/index.ts', "export * from '../main/services'")).toEqual(['layers/no-main-import'])
    expect(rules('src/renderer/src/pages/Evals.tsx', "import type { EvalCase } from '@shared/evals'")).toEqual([])
  })

  it('keeps Node and src/main out of the VS Code panel, and lets the extension host use Node', () => {
    expect(rules('src/vscode/webview/App.tsx', "import { readFile } from 'node:fs/promises'")).toEqual(['layers/no-node-in-ui'])
    expect(rules('src/vscode/shared/patch.ts', "import { join } from 'node:path'")).toEqual(['layers/no-node-in-ui'])
    expect(rules('src/vscode/extension/link.ts', "import { join } from 'node:path'")).toEqual([])
    expect(rules('src/vscode/extension/link.ts', "import { RemoteHost } from '../../main/remote/server'")).toEqual(['layers/no-main-import'])
  })

  it('lets main-process code import src/main', () => {
    expect(rules('src/runner/main/index.ts', "import { createServices } from '../../main/services'")).toEqual([])
    expect(rules('tests/x.test.ts', "import { RISK } from '../src/main/agent/risk'")).toEqual([])
  })

  it('keeps Node and Electron out of code that runs in a browser', () => {
    expect(rules('src/shared/x.ts', "import { readFileSync } from 'node:fs'")).toEqual(['layers/no-node-in-ui'])
    expect(rules('src/renderer/src/x.ts', "import { join } from 'path'")).toEqual(['layers/no-node-in-ui'])
    expect(rules('src/renderer/src/x.ts', "const { ipcRenderer } = await import('electron')")).toEqual(['layers/no-node-in-ui'])
    expect(rules('src/preload/index.ts', "import { contextBridge } from 'electron'")).toEqual([])
  })

  it('bans any except as a type argument', () => {
    expect(rules('src/main/x.ts', 'let a: any; const b = c as any; function f(d: any[]) {}')).toEqual(['types/no-any', 'types/no-any', 'types/no-any'])
    expect(rules('src/main/x.ts', 'const tools: AgentTool<any>[] = []')).toEqual([])
  })

  it('bans silencing the type checker', () => {
    expect(rules('src/main/x.ts', '// @ts-ignore\nconst a = 1')).toEqual(['types/no-ts-ignore', 'style/no-comments'])
    expect(rules('tests/x.test.ts', '// @ts-expect-error\nconst a = 1')).toEqual(['types/no-ts-ignore', 'style/no-comments'])
  })

  it('accepts a lint-allow comment only with a reason', () => {
    expect(rules('src/main/x.ts', '// lint-allow types/no-any: untyped library\nlet a: any')).toEqual([])
    expect(rules('src/main/x.ts', 'let a: any // lint-allow types/no-any: untyped library')).toEqual([])
    expect(rules('src/main/x.ts', '// lint-allow types/no-any:\nlet a: any')).toEqual(['types/no-any', 'style/no-comments'])
    expect(rules('src/main/x.ts', '// lint-allow types/no-ts-ignore: wrong rule\nlet a: any')).toEqual(['types/no-any'])
  })

  it('gives each problem a line, a column and what to do instead', () => {
    const [p] = lintSource('src/main/x.ts', 'const a = 1\nlet b: any')
    expect(p).toMatchObject({ rule: 'types/no-any', line: 2, column: 8 })
    expect(p.message).toMatch(/unknown/)
  })

  it('bans comments in src and tests, except lint-allow and @vite-ignore', () => {
    expect(rules('src/main/x.ts', '// says what\nconst a = 1')).toEqual(['style/no-comments'])
    expect(rules('src/renderer/src/x.tsx', 'const a = <div>{/* section */}</div>')).toEqual(['style/no-comments'])
    expect(rules('tests/x.test.ts', '/** doc */\nexport const a = 1')).toEqual(['style/no-comments'])
    expect(rules('src/main/x.ts', '// lint-allow types/no-any: the library has no types\nlet a: any')).toEqual([])
    expect(rules('tests/x.test.ts', 'await import(/* @vite-ignore */ p)')).toEqual([])
    expect(rules('src/main/x.ts', 'const s = `// not a comment`')).toEqual([])
  })

  it('caps source files at MAX_LINES unless lint-limits.json lists a higher limit', () => {
    const long = (n: number) => 'const a = 1\n'.repeat(n)
    const size = (limits: Record<string, number>) => ({ 'size/max-lines': limits })
    expect(rules('src/main/x.ts', long(MAX_LINES))).toEqual([])
    expect(lintSource('src/main/x.ts', long(MAX_LINES + 1), {})).toMatchObject([{ rule: 'size/max-lines', line: MAX_LINES + 1 }])
    expect(lintSource('src/main/big.ts', long(1500), size({ 'src/main/big.ts': 1500 }))).toEqual([])
    expect(lintSource('src/main/big.ts', long(1501), size({ 'src/main/big.ts': 1500 })).map((p) => p.rule)).toEqual(['size/max-lines'])
    expect(lintSource('tests/x.test.ts', long(MAX_LINES + 1), {})).toEqual([])
  })

  it('asks to lower a limit once its file improves, and to drop it once the file fits or is gone', () => {
    const limits = { 'size/max-lines': { 'src/a.ts': 1500, 'src/b.ts': 1400, 'src/c.ts': 1300, 'src/d.ts': 1200 }, 'errors/no-swallow': { 'src/a.ts': 3, 'src/b.ts': 2 } }
    const measured = { 'size/max-lines': { 'src/a.ts': 1500, 'src/b.ts': 1350, 'src/c.ts': MAX_LINES }, 'errors/no-swallow': { 'src/a.ts': 3, 'src/b.ts': 0 } }
    expect(staleLimits(limits, measured)).toEqual({ 'size/max-lines': { 'src/b.ts': 1350, 'src/c.ts': null, 'src/d.ts': null }, 'errors/no-swallow': { 'src/b.ts': null } })
  })

  it('bans swallowed errors in src, up to each file\'s limit', () => {
    expect(lintSource('src/main/x.ts', 'try { a() } catch {}', {}).map((p) => p.rule)).toEqual(['errors/no-swallow'])
    expect(lintSource('src/main/x.ts', 'p.catch(() => undefined)\nq.catch(() => {})\nr.catch((_e) => null)', {}).map((p) => p.rule)).toEqual(['errors/no-swallow', 'errors/no-swallow', 'errors/no-swallow'])
    expect(lintSource('src/main/x.ts', 'p.catch(() => [] as string[])\nq.catch(() => ({}))\nr.catch(() => null satisfies Row | null)', {}).map((p) => p.rule)).toEqual(['errors/no-swallow', 'errors/no-swallow', 'errors/no-swallow'])
    expect(lintSource('src/main/x.ts', 'p.catch((e) => log(e))\ntry { a() } catch (e) { report(e) }', {})).toEqual([])
    expect(lintSource('src/main/x.ts', 'p.catch(() => undefined) // lint-allow errors/no-swallow: the file may not exist yet', {})).toEqual([])
    expect(lintSource('src/main/x.ts', 'p.catch(() => undefined)\nq.catch(() => null)', { 'errors/no-swallow': { 'src/main/x.ts': 2 } })).toEqual([])
    expect(lintSource('src/main/x.ts', 'p.catch(() => undefined)\nq.catch(() => null)', { 'errors/no-swallow': { 'src/main/x.ts': 1 } })).toHaveLength(2)
  })

  it('bans casts through unknown in src', () => {
    expect(lintSource('src/main/x.ts', 'const a = b as unknown as C', {}).map((p) => p.rule)).toEqual(['types/no-double-cast'])
    expect(lintSource('src/main/x.ts', 'const a = b as C\nconst d = e as unknown', {})).toEqual([])
    expect(lintSource('tests/x.test.ts', 'const a = b as unknown as C', {})).toEqual([])
  })

  it('keeps useEffect in the hooks of lib, out of pages and components', () => {
    expect(lintSource('src/renderer/src/pages/X.tsx', 'useEffect(() => load(), [id])', {}).map((p) => p.rule)).toEqual(['react/no-use-effect'])
    expect(lintSource('src/renderer/src/components/X.tsx', 'React.useLayoutEffect(() => {}, [])', {}).map((p) => p.rule)).toEqual(['react/no-use-effect'])
    expect(lintSource('src/renderer/src/lib/useAsync.ts', 'useEffect(() => load(), [id])', {})).toEqual([])
  })

  it('bans fixed sleeps in tests', () => {
    expect(lintSource('tests/x.test.ts', 'await wait(600)\nawait new Promise((r) => setTimeout(r, 1_000))', {}).map((p) => p.rule)).toEqual(['tests/no-fixed-sleep', 'tests/no-fixed-sleep'])
    expect(lintSource('tests/x.test.ts', 'await until(() => done)\nsetTimeout(() => emit(), 50)\nawait wait(ms)', {})).toEqual([])
    expect(lintSource('src/main/x.ts', 'await wait(600)', {})).toEqual([])
  })

  it('points a new copy of a shared helper at the shared one', () => {
    expect(lintSource('src/renderer/src/pages/X.tsx', 'const plural = (n: number, one: string) => one', {})).toMatchObject([{ rule: 'helpers/no-copies', message: expect.stringContaining("'@shared/text'") }])
    expect(lintSource('tests/x.test.ts', 'export function wait(ms: number) {}', {}).map((p) => p.rule)).toEqual(['helpers/no-copies'])
    expect(lintSource('src/shared/text.ts', 'export const plural = (n: number) => n', {})).toEqual([])
    expect(lintSource('src/main/x.ts', 'function f() { const wait = 5; return wait }', {})).toEqual([])
  })
})
