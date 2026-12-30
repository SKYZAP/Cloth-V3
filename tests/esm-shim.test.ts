import { describe, expect, it } from 'vitest'
import { shimFirst } from '../scripts/esm-shim.mjs'

const SHIM = `
// -- CommonJS Shims --
import __cjs_mod__ from 'node:module';
const __filename = import.meta.filename;
const __dirname = import.meta.dirname;
const require = __cjs_mod__.createRequire(import.meta.url);
`

describe('the require shim in built files', () => {
  it('shimFirst_whenTheShimLandedInsideAPageTemplate_shouldMoveItOutAndLeaveThePageAsWritten', () => {
    const code = (inside: string) => `import a from 'a';\nconst page = \`<script type="module">\nimport * as THREE from 'three';\n${inside}start(THREE)</script>\`;\n`
    const fixed = shimFirst(code(SHIM))
    expect(fixed.endsWith(code(''))).toBe(true)
    expect(fixed.match(/CommonJS Shims/g)).toHaveLength(1)
    expect(fixed.indexOf('CommonJS Shims')).toBeLessThan(fixed.indexOf('import a'))
  })

  it('shimFirst_whenThereIsNoShim_shouldChangeNothing', () => {
    expect(shimFirst("import a from 'a'\n")).toBe("import a from 'a'\n")
  })
})
