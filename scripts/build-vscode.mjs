#!/usr/bin/env node
// Build the VS Code extension into vscode/dist, and with --package also into release/cloth-vscode-<version>-<system>.vsix.
//
//   npm run vscode:build
//   npm run vscode:package                        # for this computer, with Cloth's version
//   npm run vscode:package -- 1.8.0 --target=all  # with another version, for every system, as the release workflow does
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { addPackages, bundleEngine, HERE, TARGETS } from './build-engine.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const home = join(root, 'vscode')
const dist = join(home, 'dist')
const given = process.argv.slice(2).find((a) => !a.startsWith('--'))
const version = given ?? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version

const wanted = process.argv.find((a) => a.startsWith('--target='))?.slice('--target='.length) ?? HERE
const targets = wanted === 'all' ? Object.keys(TARGETS) : [wanted]

const common = {
  absWorkingDir: root,
  bundle: true,
  minify: true,
  legalComments: 'eof',
  logLevel: 'warning',
  alias: { '@shared': join(root, 'src', 'shared'), '@': join(root, 'src', 'renderer', 'src') }
}

rmSync(dist, { recursive: true, force: true })
await Promise.all([
  build({ ...common, entryPoints: ['src/vscode/extension/main.ts'], outfile: join(dist, 'extension.js'), platform: 'node', format: 'cjs', target: 'node22', external: ['vscode'] }),
  build({ ...common, entryPoints: { webview: 'src/vscode/webview/main.tsx', document: 'src/vscode/webview/document.tsx' }, outdir: dist, platform: 'browser', format: 'iife', target: 'chrome138', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } }),
  bundleEngine(dist)
])
copyFileSync(join(root, 'resources', 'icon.png'), join(home, 'icon.png'))
console.log('[vscode] built vscode/dist')

if (!process.argv.includes('--package')) await addPackages(dist, targets[0])
else {
  mkdirSync(join(root, 'release'), { recursive: true })
  for (const target of targets) {
    await addPackages(dist, target)
    const file = join(root, 'release', `cloth-vscode-${version}-${target}.vsix`)
    const r = spawnSync('npx', ['--yes', '@vscode/vsce@4.1.1', 'package', version, '--target', target, '--no-git-tag-version', '--no-update-package-json', '--no-dependencies', '--skip-license', '--out', file], { cwd: home, stdio: 'inherit', shell: process.platform === 'win32' })
    if (r.status !== 0) process.exit(r.status ?? 1)
    console.log(`[vscode] packaged ${file}`)
  }
}
