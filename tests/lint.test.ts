import { describe, expect, it } from 'vitest'
import { lintSource, MAX_LINES, staleCeilings } from '../scripts/lint.mjs'

const rules = (file: string, text: string) => lintSource(file, text).map((p) => p.rule)

describe('npm run lint', () => {
  it('keeps src/main out of the renderer, shared code and preload', () => {
    expect(rules('src/renderer/src/pages/Evals.tsx', "import type { EvalCase } from '../../../main/evals'")).toEqual(['layers/no-main-import'])
    expect(rules('src/shared/api.ts', "type R = Promise<import('../main/evals').EvalSuiteReport>")).toEqual(['layers/no-main-import'])
    expect(rules('src/preload/index.ts', "export * from '../main/services'")).toEqual(['layers/no-main-import'])
    expect(rules('src/renderer/src/pages/Evals.tsx', "import type { EvalCase } from '@shared/evals'")).toEqual([])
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

  it('caps source files at MAX_LINES unless file-sizes.json lists a higher limit', () => {
    const long = (n: number) => 'const a = 1\n'.repeat(n)
    expect(rules('src/main/x.ts', long(MAX_LINES))).toEqual([])
    expect(lintSource('src/main/x.ts', long(MAX_LINES + 1), {})).toMatchObject([{ rule: 'size/max-lines', line: MAX_LINES + 1 }])
    expect(lintSource('src/main/big.ts', long(1500), { 'src/main/big.ts': 1500 })).toEqual([])
    expect(lintSource('src/main/big.ts', long(1501), { 'src/main/big.ts': 1500 }).map((p) => p.rule)).toEqual(['size/max-lines'])
    expect(lintSource('tests/x.test.ts', long(MAX_LINES + 1), {})).toEqual([])
  })

  it('asks to lower a limit once its file shrinks, and to drop it once the file fits or is gone', () => {
    const sizes = { 'src/a.ts': 1500, 'src/b.ts': 1400, 'src/c.ts': 1300, 'src/d.ts': 1200 }
    expect(staleCeilings(sizes, { 'src/a.ts': 1500, 'src/b.ts': 1350, 'src/c.ts': MAX_LINES })).toEqual({ 'src/b.ts': 1350, 'src/c.ts': null, 'src/d.ts': null })
  })
})
