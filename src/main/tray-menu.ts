import type { Services } from './services'

export interface TrayState {
  running: string[]
  waiting: number
  missed: number
  next: { name: string; at: number } | null
}

export type TrayItem = { label: string; action?: 'open' | 'quit' } | 'line'

const MOST = 6
const short = (s: string) => (s.length > 46 ? `${s.slice(0, 45).trimEnd()}…` : s)

export function trayWhen(at: number, now: number): string {
  const time = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const day = new Date(at).toDateString()
  if (day === new Date(now).toDateString()) return time
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  return day === tomorrow.toDateString() ? `tomorrow, ${time}` : `${new Date(at).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`
}

export function trayItems(state: TrayState, now = Date.now()): TrayItem[] {
  const { running, waiting, missed, next } = state
  return [
    { label: 'Open Cloth', action: 'open' },
    'line',
    { label: running.length ? 'Running now' : 'Nothing is running' },
    ...running.slice(0, MOST).map((name) => ({ label: `   ${short(name)}` })),
    ...(running.length > MOST ? [{ label: `   ${running.length - MOST} more` }] : []),
    ...(waiting ? [{ label: `${waiting} waiting for your answer`, action: 'open' as const }] : []),
    ...(missed ? [{ label: `${missed} missed ${missed === 1 ? 'run' : 'runs'}`, action: 'open' as const }] : []),
    ...(next ? [{ label: `Next: ${short(next.name)}, ${trayWhen(next.at, now)}` }] : []),
    'line',
    { label: 'Quit Cloth', action: 'quit' }
  ]
}

export function trayState(s: Services): TrayState {
  const flows = s.workflows.list()
  const asked = s.chat.allAttention()
  const board = s.boards.overview().tickets.filter((t) => t.pipeline?.status === 'running')
  const next = flows
    .flatMap((f) => (f.cronEnabled && f.nextRunAt ? [{ name: f.name, at: f.nextRunAt }] : []))
    .sort((a, b) => a.at - b.at)[0]
  return {
    running: [...flows.filter((f) => s.workflows.isRunning(f.id)).map((f) => f.name), ...s.chat.runningIds().map((id) => s.chat.get(id).title || 'A chat'), ...board.map((t) => `${t.key} ${t.title}`)],
    waiting: asked.approvals.length + asked.questions.length,
    missed: s.workflows.missedRuns().reduce((n, m) => n + m.count, 0),
    next: next ?? null
  }
}
