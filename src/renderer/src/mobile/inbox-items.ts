import type { MissedRun, PendingApproval, WorkflowRunSummary } from '@shared/types'

export interface PhoneRisk {
  id: string
  title: string
  detail: string
  serious: boolean
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

export function approvalRisks(approval: PendingApproval): PhoneRisk[] {
  const given = (approval as { risks?: unknown }).risks
  const risks = (Array.isArray(given) ? given : []).flatMap((r: Partial<PhoneRisk> | null, i): PhoneRisk[] => {
    const title = text(r?.title)
    const detail = text(r?.detail)
    if (!title && !detail) return []
    return [{ id: text(r?.id) || `risk-${i}`, title: title || detail, detail: title ? detail : '', serious: r?.serious === true }]
  })
  if (risks.length) return risks
  return approval.risk ? [{ id: 'risk', title: approval.risk, detail: '', serious: false }] : []
}

export function approvalAsk(approval: PendingApproval): string {
  switch (approval.kind) {
    case 'command':
      return 'Wants to run a command'
    case 'write':
      return 'Wants to write a file'
    case 'edit':
      return 'Wants to change a file'
    case 'computer':
      return 'Wants to use your computer'
    case 'tool':
      return approval.tool ? `Wants to use ${approval.tool.name} from ${approval.tool.server}` : 'Wants to use a tool'
    default:
      return 'Wants your OK'
  }
}

export function allowLabel(approval: PendingApproval): string {
  const risks = approvalRisks(approval).length
  if (risks > 2) return `Allow all ${risks}`
  if (risks === 2) return 'Allow both'
  if (risks === 1) return 'Allow once'
  return approval.kind === 'command' ? 'Run' : approval.kind === 'write' || approval.kind === 'edit' ? 'Apply' : 'Allow'
}

export function alwaysLabel(approval: PendingApproval, permissions: string | undefined): string | null {
  if (approval.kind === 'tool') return approval.tool ? `Always allow ${approval.tool.server} here` : null
  if (approval.kind === 'computer' || permissions !== 'manual') return null
  return 'Switch this chat to Auto'
}

export const answeredElsewhere = (err: unknown): boolean => /no longer waiting/i.test(err instanceof Error ? err.message : String(err))

export interface RunGroups {
  running: WorkflowRunSummary[]
  today: WorkflowRunSummary[]
  failed: WorkflowRunSummary[]
}

export function groupRuns(recent: WorkflowRunSummary[], now: number): RunGroups {
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  const running = recent.filter((r) => r.status === 'running' || r.status === 'waiting')
  const finished = recent.filter((r) => !running.includes(r))
  return {
    running: running.slice(0, 5),
    today: finished.filter((r) => r.startedAt >= midnight).slice(0, 8),
    failed: finished.filter((r) => r.startedAt < midnight && r.status !== 'ok').slice(0, 3)
  }
}

const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const whenOf = (at: number, now: number): string => (at >= new Date(now).setHours(0, 0, 0, 0) ? clock(at) : new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' }))

export function missedLine(missed: MissedRun, now: number, word: string): string {
  const why = missed.why === 'closed' ? 'Cloth was closed' : `Your ${word} was asleep`
  return `${why}, ${whenOf(missed.last, now)}${missed.count > 1 ? `. ${missed.count} runs missed` : ''}`
}

export function runLine(run: WorkflowRunSummary, now: number): string {
  const when = whenOf(run.startedAt, now)
  if (run.status === 'running') return `Running since ${when}`
  if (run.status === 'waiting') return `Waiting since ${when}`
  if (run.status === 'ok') return `${run.reports?.[0]?.title || 'Finished'}, ${when}`
  return `${run.error || (run.failedStep ? `Stopped at ${run.failedStep}` : 'Did not finish')}, ${when}`
}
