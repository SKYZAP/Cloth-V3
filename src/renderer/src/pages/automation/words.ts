import type { AutomationCommands, AutomationWatch, WorkflowRunSummary } from '@shared/types'
import { OUTCOME_WORD, runOutcome, runSummary, runWhen, formatDuration } from './schedule'

const READS = ['read', 'ls', 'find', 'grep', 'ast_grep']
const WRITES = ['write', 'edit', 'ast_edit']
const WEB = ['web_search', 'web_fetch']

export function automationProblem(a: { prompt: string; scheduleOk: boolean; watch: AutomationWatch | null; commands: AutomationCommands | null; folder: boolean }): string | null {
  if (!a.prompt.trim()) return 'Say what it should do first.'
  if (!a.scheduleOk) return 'The custom schedule isn’t a valid cron expression.'
  if (a.watch?.kind === 'url' && !/^https?:\/\/\S+$/i.test(a.watch.url)) return 'Give the address of the page to watch, starting with https://.'
  if (a.watch?.kind === 'mcp' && (!a.watch.serverId || !a.watch.tool)) return 'Pick the server and tool to check.'
  if (a.commands && !a.folder) return 'Choose a folder for its commands to run in.'
  if (a.commands?.mode === 'allowlist' && !a.commands.allow.length) return 'List the commands it may run.'
  return null
}

const joined = (parts: string[]) => (parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`)

export function mayDo(a: { tools: string[]; servers: string[]; knowledge: string[]; skills: string[]; commands: AutomationCommands | null; labels?: Record<string, string> }): string {
  const has = (names: string[]) => names.some((n) => a.tools.includes(n))
  const known = new Set([...READS, ...WRITES, ...WEB])
  const parts = [
    ...(has(READS) ? ['read files'] : []),
    ...(has(WRITES) ? ['change files'] : []),
    ...(a.commands?.mode === 'allowlist' && a.commands.allow.length ? [`run ${joined(a.commands.allow)}`] : []),
    ...(a.commands?.mode === 'container' ? ['run any command in a container'] : []),
    ...(has(WEB) ? ['read the web'] : []),
    ...(a.knowledge.length ? [`read ${joined(a.knowledge)}`] : []),
    ...(a.tools.some((t) => !known.has(t)) || a.servers.length || a.skills.length ? [`use ${joined([...a.tools.filter((t) => !known.has(t)).map((t) => a.labels?.[t] ?? t), ...a.servers, ...a.skills])}`] : [])
  ]
  return parts.length ? `It may ${joined(parts)}` : 'It may only think and write'
}

export type LastRunTone = 'ok' | 'warn' | 'danger' | 'dim'

export function lastRun(run: WorkflowRunSummary | undefined, missedAt: number | null, now: number): { text: string; when: string; tone: LastRunTone } {
  if (run?.status === 'running') return { text: 'Running now', when: '', tone: 'warn' }
  if (missedAt && (!run || run.startedAt < missedAt)) return { text: 'Missed', when: runWhen(missedAt, now), tone: 'warn' }
  if (!run) return { text: 'Not run yet', when: '', tone: 'dim' }
  const when = runWhen(run.startedAt, now)
  if (run.status === 'waiting') return { text: 'Needs your answer', when, tone: 'warn' }
  const outcome = runOutcome(run)
  const took = formatDuration(run.durationMs)
  if (outcome === 'ok') return { text: run.reports?.length ? runSummary(run) : `${OUTCOME_WORD.ok}${took ? `, ${took}` : ''}`, when, tone: 'ok' }
  return { text: run.error ? `${OUTCOME_WORD[outcome]}: ${run.error}` : OUTCOME_WORD[outcome], when, tone: 'danger' }
}

export function missedWords(missed: { name: string; count: number; last: number; why: 'asleep' | 'closed' }[], now: number, here: string): { title: string; detail: string } {
  const count = missed.reduce((n, m) => n + m.count, 0)
  const why = missed.every((m) => m.why === 'asleep') ? `while ${here} was asleep` : missed.every((m) => m.why === 'closed') ? 'while Cloth was closed' : 'while Cloth couldn’t run'
  const one = (m: (typeof missed)[number]) => `${m.name}, ${runWhen(m.last, now)}${m.count > 1 ? ` and ${m.count - 1} earlier` : ''}`
  return { title: `${count >= 500 ? '500 or more' : count} ${count === 1 ? 'run was' : 'runs were'} missed ${why}`, detail: missed.map(one).join(' · ') }
}
