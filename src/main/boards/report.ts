import { jsonOrNull } from '@shared/failures'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { PrReview, TicketPipeline } from '@shared/boards'
import type { ReviewFinding } from '@shared/types'
import { git } from '../panel/git'

export function exec(cmd: string, args: string[], cwd: string, timeoutMs = 120_000, shell = false): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024, shell: shell && process.platform === 'win32' }, (err, stdout, stderr) => {
      if (err) {
        const missing = (err as NodeJS.ErrnoException).code === 'ENOENT'
        reject(new Error(missing ? `${cmd} isn't installed or isn't on the PATH.` : (String(stderr || stdout || err.message).trim().split('\n').slice(-3).join(' '))))
      } else resolve(String(stdout))
    })
  })
}

export function installCommand(dir: string): { cmd: string; args: string[] } | null {
  if (!existsSync(join(dir, 'package.json')) || existsSync(join(dir, 'node_modules'))) return null
  if (existsSync(join(dir, 'pnpm-lock.yaml'))) return { cmd: 'pnpm', args: ['install', '--frozen-lockfile'] }
  if (existsSync(join(dir, 'yarn.lock'))) return { cmd: 'yarn', args: ['install', '--frozen-lockfile'] }
  if (existsSync(join(dir, 'bun.lock')) || existsSync(join(dir, 'bun.lockb'))) return { cmd: 'bun', args: ['install', '--frozen-lockfile'] }
  if (existsSync(join(dir, 'package-lock.json'))) return { cmd: 'npm', args: ['ci', '--no-audit', '--no-fund'] }
  return { cmd: 'npm', args: ['install', '--no-package-lock', '--no-audit', '--no-fund'] }
}

export const gitRun = async (cwd: string, args: string[]) => {
  const r = await git(cwd, args, { timeoutMs: 120_000 })
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split('\n').slice(-3).join(' ') || `git ${args[0]} failed`)
  return r.stdout
}

export function parseJson<T>(text: string): T | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1]
  for (const candidate of [fenced, text]) {
    if (!candidate) continue
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start < 0 || end <= start) continue
    const parsed = jsonOrNull<T>(candidate.slice(start, end + 1))
    if (parsed !== null) return parsed
  }
  return null
}

export function describe(goal: string, requirements: string[], outOfScope: string[]): string {
  const parts = [`## Goal`, goal.trim()]
  if (requirements.length) parts.push('', '## Requirements', ...requirements.map((r) => `- ${r}`))
  if (outOfScope.length) parts.push('', '## Out of scope', ...outOfScope.map((r) => `- ${r}`))
  parts.push('', 'Written by Cloth agents.')
  return parts.join('\n')
}

const COMMIT_TYPES = ['feat', 'fix', 'test', 'refactor', 'perf', 'docs', 'build', 'ci', 'chore', 'style', 'revert']

export function commitHeader(line: unknown): string | null {
  const s = String(line ?? '').trim().split('\n')[0].replace(/\.$/, '')
  const m = /^(\w+)(\([\w./-]+\))?(!)?: (.+)$/.exec(s)
  return m && COMMIT_TYPES.includes(m[1]) && m[4].length <= 100 ? s : null
}

export function commitMessage(pipe: Pick<TicketPipeline, 'commit' | 'built'>, t: { key: string; title: string; url?: string | null }): string {
  const type = COMMIT_TYPES.includes(pipe.commit?.type ?? '') ? pipe.commit!.type : 'feat'
  const subject = (pipe.commit?.subject || t.title).trim().replace(/\.$/, '')
  const header = `${type}: ${subject.charAt(0).toLowerCase()}${subject.slice(1)}`
  return [header, pipe.built?.summary, `Refs: ${t.key}${t.url ? ` ${t.url}` : ''}`].filter(Boolean).join('\n\n')
}

export const prTitle = (t: { key: string; title: string }) => `[Cloth][${t.key}] ${t.title.trim()}`

export function prBody(t: { key: string; title: string; url?: string | null }, pipe: Pick<TicketPipeline, 'goal' | 'requirements' | 'outOfScope' | 'built' | 'research'>, files: string[], diagram?: string | null, open: Pick<ReviewFinding, 'title' | 'where'>[] = []): string {
  const list = (xs: string[]) => xs.map((x) => `- ${x}`)
  const parts = ['## Summary', pipe.built?.summary?.trim() || pipe.goal.trim(), '', '## Ticket', t.url ? `[${t.key}](${t.url}): ${t.title}` : `${t.key}: ${t.title}`, '', '## Goal', pipe.goal.trim()]
  if (pipe.requirements.length) parts.push('', '## Acceptance criteria', ...pipe.requirements.map((r) => `- [ ] ${r}`))
  if (pipe.outOfScope.length) parts.push('', '## Out of scope', ...list(pipe.outOfScope))
  if (diagram) parts.push('', '## State machine', '```mermaid', diagram, '```')
  if (files.length) parts.push('', '## Changes', ...list(files.slice(0, 40).map((f) => `\`${f}\``)), ...(files.length > 40 ? [`- … and ${files.length - 40} more`] : []))
  parts.push('', '## Testing', ...(pipe.built?.testing.length ? list(pipe.built.testing) : ['- Not reported by the implementer.']))
  if (open.length) parts.push('', '## Still open after review', ...list(open.map((f) => `${f.title}${f.where ? ` (${f.where})` : ''}`)))
  if (pipe.research?.assumptions.length) parts.push('', '## Assumptions', ...list(pipe.research.assumptions))
  parts.push('', '---', '_Opened by Cloth Boards._')
  return parts.join('\n')
}

export function cleanLog(log: string): string {
  return log
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .split('\n')
    .map((l) => l.replace(/^[^\t]*\t[^\t]*\t\d{4}-\d\d-\d\dT[\d:.]+Z ?/, ''))
    .join('\n')
}

const FAILED = ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED']

export interface RollupCheck {
  name?: string
  context?: string
  status?: string
  conclusion?: string
  state?: string
  detailsUrl?: string
  targetUrl?: string
  description?: string
}

export function reviewOf(decision: string | undefined | null): PrReview {
  return decision === 'APPROVED' ? 'approved' : decision === 'CHANGES_REQUESTED' ? 'changes' : decision === 'REVIEW_REQUIRED' ? 'pending' : 'none'
}

export interface FailedCheck {
  name: string
  url: string
  description: string
}

export function failedChecks(roll: RollupCheck[]): FailedCheck[] {
  return roll
    .filter((c) => FAILED.includes(String(c.conclusion ?? c.state ?? '')))
    .map((c) => ({ name: c.name || c.context || 'Unnamed check', url: c.detailsUrl || c.targetUrl || '', description: c.description ?? '' }))
}

export function checksReport(checks: (FailedCheck & { log: string })[]): string {
  return checks.map((c) => [`### ${c.name}${c.url ? ` (${c.url})` : ''}`, c.description, c.log ? '```\n' + c.log + '\n```' : '(No log available.)'].filter(Boolean).join('\n')).join('\n\n')
}
