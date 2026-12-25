#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../../..')
const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined }
const NEEDS_MODEL = ['boards', 'chat', 'knowledge', 'dashboard']
const asked = flag('only')?.split(',').filter(Boolean)
const only = asked && [...new Set(['onboarding', ...(asked.some((f) => NEEDS_MODEL.includes(f)) ? ['models'] : []), ...asked])].join(',')
const label = flag('label') ?? 'desktop'
const skipBuild = argv.includes('--no-build')
const WIN = process.platform === 'win32'

const step = (name, cmd, args) => {
  console.log(`\n[verify] ${name}`)
  return spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: WIN && cmd === 'npm' }).status ?? 1
}
const control = (cmd) => step(cmd, process.execPath, [join(here, 'control-cloth.mjs'), cmd])

if (!skipBuild && step('build', 'npm', ['run', 'build']) !== 0) process.exit(1)

let code = 1
try {
  code = control('up')
  if (code === 0) code = control('doctor')
  if (code === 0) code = step('journeys', process.execPath, [join(here, 'journeys.mjs'), '--target', 'desktop', '--label', label, ...(only ? ['--only', only] : [])])
} finally {
  control('down')
}

const state = join(root, '.cloth-dev', 'verify', 'current.json')
if (existsSync(state)) {
  const results = join(JSON.parse(readFileSync(state, 'utf8')).dir, 'evidence', label, 'results.md')
  if (existsSync(results)) console.log(`\n[verify] ${code === 0 ? 'PASS' : 'FAIL'}: ${results}`)
}
process.exit(code)
