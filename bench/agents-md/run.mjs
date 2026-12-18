import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TASKS } from './tasks.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const WIN = process.platform === 'win32'
const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? fallback : args[i + 1]
}
const has = (name) => args.includes(`--${name}`)

export function bullets(text) {
  const lines = text.split(/\r?\n/)
  const out = []
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('- ')) continue
    let j = i + 1
    while (j < lines.length && /^ {2}\S/.test(lines[j])) j++
    out.push({ start: i, end: j, text: lines.slice(i, j).map((l) => l.trim()).join(' ').slice(2) })
  }
  return out
}

export function withoutBullet(text, n) {
  const nl = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const b = bullets(text)[n]
  lines.splice(b.start, b.end - b.start)
  return lines.join(nl)
}

export function arms(spec, agentsText) {
  return spec.split(',').flatMap((a) => (a === 'lines' ? bullets(agentsText).map((_, i) => `minus:${i}`) : [a]))
}

function sh(cmd, cwd) {
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60_000 })
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}

function prepare(dir, arm, agentsText) {
  sh(`git worktree add --detach "${dir}" HEAD`, ROOT)
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), WIN ? 'junction' : 'dir')
  if (arm === 'none') {
    rmSync(join(dir, 'AGENTS.md'), { force: true })
    rmSync(join(dir, 'CLAUDE.md'), { force: true })
  } else if (arm.startsWith('minus:')) {
    writeFileSync(join(dir, 'AGENTS.md'), withoutBullet(agentsText, Number(arm.slice(6))))
  }
  sh('git add -A && git -c user.name=bench -c user.email=bench@localhost commit -qm "bench: arm setup" --allow-empty', dir)
}

const TOOLS = [
  'Read', 'Edit', 'Write', 'Glob', 'Grep',
  'Bash(npm run typecheck)', 'Bash(npm run lint)', 'Bash(npm run lint:*)', 'Bash(npm test)', 'Bash(npm test:*)', 'Bash(npx vitest:*)',
  'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git add:*)', 'Bash(git commit:*)', 'Bash(git show:*)'
]

function agent(dir, prompt, { model, budget }) {
  const env = { ...process.env }
  delete env.CLAUDECODE
  delete env.CLAUDE_CODE_ENTRYPOINT
  const r = spawnSync('claude', [
    '-p', prompt, '--output-format', 'json', '--model', model, '--max-budget-usd', String(budget),
    '--permission-mode', 'acceptEdits', '--allowedTools', TOOLS.join(','), '--no-session-persistence',
    '--strict-mcp-config', '--setting-sources', 'project'
  ], { cwd: dir, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 45 * 60_000, shell: false })
  try {
    const j = JSON.parse(r.stdout)
    return { cost: j.total_cost_usd ?? 0, turns: j.num_turns ?? 0, error: j.is_error ? String(j.result ?? j.subtype) : null }
  } catch {
    return { cost: 0, turns: 0, error: (r.stderr || r.stdout || String(r.error)).slice(0, 500) }
  }
}

function grade(dir, task) {
  const setup = sh('git log --format=%H --grep="bench: arm setup" -n 1', dir).out.trim()
  const changed = [...new Set([
    ...sh(`git diff --name-only ${setup}`, dir).out.split(/\r?\n/),
    ...sh('git ls-files --others --exclude-standard', dir).out.split(/\r?\n/)
  ].filter(Boolean))]
  const commits = sh(`git log --format=%s ${setup}..HEAD`, dir).out.split(/\r?\n/).filter(Boolean)
  const ctx = { changed, commits, sh: (cmd) => sh(cmd, dir) }
  const results = {}
  for (const [name, check] of Object.entries(task.checks)) results[name] = !!check(ctx)
  if (task.hidden) {
    writeFileSync(join(dir, task.hidden.file), task.hidden.text)
    results['hidden test'] = sh(`npx vitest run ${task.hidden.file}`, dir).ok
  }
  return { changed, commits, results }
}

function table(rows) {
  const checks = [...new Set(rows.flatMap((r) => Object.keys(r.results)))]
  const keys = [...new Set(rows.map((r) => `${r.task}|${r.arm}`))]
  const head = `| Task | Arm | Runs | ${checks.join(' | ')} | Cost | Turns |`
  const sep = `|${'---|'.repeat(checks.length + 5)}`
  const lines = keys.map((k) => {
    const [task, arm] = k.split('|')
    const rs = rows.filter((r) => r.task === task && r.arm === arm)
    const cell = (c) => {
      const n = rs.filter((r) => c in r.results)
      return n.length ? `${n.filter((r) => r.results[c]).length}/${n.length}` : ''
    }
    const avg = (f) => rs.reduce((s, r) => s + f(r), 0) / rs.length
    return `| ${task} | ${arm} | ${rs.length} | ${checks.map(cell).join(' | ')} | $${avg((r) => r.cost).toFixed(2)} | ${avg((r) => r.turns).toFixed(0)} |`
  })
  return [head, sep, ...lines].join('\n')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const agentsText = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8')
  if (has('list')) {
    bullets(agentsText).forEach((b, i) => console.log(`minus:${i}  ${b.text}`))
    process.exit(0)
  }
  const taskNames = (flag('tasks', Object.keys(TASKS).join(','))).split(',')
  const armList = arms(flag('arms', 'full,none'), agentsText)
  const runs = Number(flag('runs', '1'))
  const opts = { model: flag('model', 'opus'), budget: Number(flag('budget', '3')) }
  const dry = has('dry-run')
  const out = join(ROOT, '.cloth-dev', 'agents-md', new Date().toISOString().replace(/[:.]/g, '-'))
  mkdirSync(out, { recursive: true })
  const rows = []
  for (const task of taskNames) {
    if (!TASKS[task]) throw new Error(`no task ${task}; tasks: ${Object.keys(TASKS).join(', ')}`)
    for (const arm of armList) {
      for (let i = 0; i < runs; i++) {
        const dir = join(tmpdir(), `cloth-agents-md-${process.pid}-${task}-${arm.replace(':', '')}-${i}`)
        console.log(`[agents-md] ${task} › ${arm} › run ${i + 1}/${runs}`)
        try {
          prepare(dir, arm, agentsText)
          const a = dry ? { cost: 0, turns: 0, error: null } : agent(dir, TASKS[task].prompt, opts)
          if (a.error && !a.cost) throw new Error(`claude -p did not start: ${a.error}`)
          const g = grade(dir, TASKS[task])
          writeFileSync(join(out, `${task}-${arm.replace(':', '')}-${i}.patch`), sh(`git log -p --format="commit %H%n%s%n%b" ${sh('git log --format=%H --grep="bench: arm setup" -n 1', dir).out.trim()}..HEAD`, dir).out + sh('git diff', dir).out)
          const row = { task, arm, run: i, ...a, ...g }
          rows.push(row)
          console.log(`[agents-md]   ${Object.entries(g.results).map(([k, v]) => `${v ? 'ok' : 'NO'} ${k}`).join(' · ')}  ($${a.cost.toFixed(2)}${a.error ? `, error: ${a.error}` : ''})`)
        } finally {
          const link = join(dir, 'node_modules')
          if (existsSync(link) && lstatSync(link).isSymbolicLink()) unlinkSync(link)
          sh(`git worktree remove --force "${dir}"`, ROOT)
          if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
        }
        writeFileSync(join(out, 'results.json'), JSON.stringify(rows, null, 2))
        writeFileSync(join(out, 'results.md'), table(rows) + '\n')
      }
    }
  }
  console.log(`\n${table(rows)}\n\n[agents-md] ${join(out, 'results.md')}`)
}
