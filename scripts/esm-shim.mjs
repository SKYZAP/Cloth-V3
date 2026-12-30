const SHIM = /\n\/\/ -- CommonJS Shims --\n[\s\S]*?createRequire\(import\.meta\.url\);\n/

export function shimFirst(code) {
  const at = SHIM.exec(code)
  return at ? at[0].trimStart() + code.slice(0, at.index) + code.slice(at.index + at[0].length) : code
}

export const shimFirstPlugin = () => ({
  name: 'cloth:shim-first',
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) if (file.type === 'chunk') file.code = shimFirst(file.code)
  }
})
