// Bundle Cloth's engine for the VS Code extension: src/engine and the parts of src/main it runs, in one file for
// Node 22, with the packages that can't be bundled (native code, .wasm files) beside it in node_modules.
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { extract } from 'tar'

const root = fileURLToPath(new URL('..', import.meta.url))
const installed = join(root, 'node_modules')

export const TARGETS = {
  'win32-x64': { napi: 'win32-x64-msvc', parser: 'Windows-X64' },
  'win32-arm64': { napi: 'win32-arm64-msvc', parser: null },
  'darwin-x64': { napi: 'darwin-x64', parser: 'macOS-X64' },
  'darwin-arm64': { napi: 'darwin-arm64', parser: 'macOS-ARM64' },
  'linux-x64': { napi: 'linux-x64-gnu', parser: 'Linux-X64' },
  'linux-arm64': { napi: 'linux-arm64-gnu', parser: 'Linux-ARM64' }
}
export const HERE = `${process.platform}-${process.arch}`

const LANGUAGES = ['python', 'go', 'rust', 'java'].map((l) => `@ast-grep/lang-${l}`)
const WHOLE = ['@ast-grep/napi', '@ast-grep/setup-lang', 'sculta-3d', '@silvia-odwyer/photon-node', '@lydell/node-pty']
const LEFT_OUT = ['koffi', 'electron-updater', 'typescript', 'prettier', 'pyright']

// sharp (19 MB a system) is only for changing the pictures inside a 3D model.
const sources = {
  name: 'engine-sources',
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, (a) => {
      const path = a.path.slice(0, -'?raw'.length)
      return { path: path.startsWith('.') ? resolve(a.resolveDir, path) : join(installed, path), namespace: 'raw' }
    })
    b.onResolve({ filter: /^sharp$/ }, () => ({ path: 'sharp', namespace: 'app-only' }))
    b.onLoad({ filter: /.*/, namespace: 'app-only' }, () => ({ contents: "module.exports = () => { throw new Error('This works only in the Cloth app') }" }))
    b.onLoad({ filter: /.*/, namespace: 'raw' }, (a) => ({ contents: readFileSync(a.path, 'utf8'), loader: 'text' }))
  }
}

export async function bundleEngine(dir) {
  await build({
    absWorkingDir: root,
    entryPoints: ['src/engine/main.ts'],
    outfile: join(dir, 'engine.js'),
    bundle: true,
    minify: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    legalComments: 'eof',
    logLevel: 'warning',
    alias: { '@shared': join(root, 'src', 'shared'), electron: join(root, 'src', 'engine', 'electron.ts') },
    external: ['@ast-grep/*', 'sculta-3d', '@silvia-odwyer/photon-node', '@lydell/node-pty', ...LEFT_OUT],
    define: { 'import.meta.url': '__fileUrl' },
    banner: { js: "const __fileUrl = require('node:url').pathToFileURL(__filename).href;" },
    plugins: [sources]
  })
}

async function platformPackage(name, to) {
  const here = join(installed, name)
  if (existsSync(here)) return cpSync(here, to, { recursive: true })
  const { resolved, integrity } = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages[`node_modules/${name}`]
  const res = await fetch(resolved)
  if (!res.ok) throw new Error(`${resolved}: ${res.status}`)
  const bytes = Buffer.from(await res.arrayBuffer())
  const [algorithm, expected] = integrity.split(/-(.*)/)
  if (createHash(algorithm).update(bytes).digest('base64') !== expected) throw new Error(`${name} is not the file package-lock.json names`)
  const work = mkdtempSync(join(tmpdir(), 'cloth-engine-'))
  try {
    writeFileSync(join(work, 'package.tgz'), bytes)
    mkdirSync(to, { recursive: true })
    await extract({ file: join(work, 'package.tgz'), cwd: to, strip: 1 })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

export async function addPackages(dir, target = HERE) {
  const spec = TARGETS[target]
  if (!spec) throw new Error(`No engine for ${target}. Choose one of ${Object.keys(TARGETS).join(', ')}`)
  const packages = join(dir, 'node_modules')
  rmSync(packages, { recursive: true, force: true })
  for (const name of WHOLE) cpSync(join(installed, name), join(packages, name), { recursive: true })
  for (const name of LANGUAGES) {
    const files = ['package.json', 'index.js', 'LICENSE', ...(spec.parser ? [`prebuilds/prebuild-${spec.parser}/parser.so`] : [])]
    for (const file of files) {
      mkdirSync(dirname(join(packages, name, file)), { recursive: true })
      if (existsSync(join(installed, name, file))) cpSync(join(installed, name, file), join(packages, name, file))
      else if (file !== 'LICENSE') throw new Error(`${name} has no ${file}`)
    }
  }
  await platformPackage(`@ast-grep/napi-${spec.napi}`, join(packages, '@ast-grep', `napi-${spec.napi}`))
  await platformPackage(`@lydell/node-pty-${target}`, join(packages, '@lydell', `node-pty-${target}`))
}
