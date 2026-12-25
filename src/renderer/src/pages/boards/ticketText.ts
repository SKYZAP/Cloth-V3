import { askWord, boardColumn, type BoardOverview, type BoardTicket, type DoneTicket, type LocalResult, type TicketPipeline } from '@shared/boards'
import { plural } from '@shared/text'
import { openFix, type Agent } from '@shared/types'
import { timeAgo } from '@/lib/format'
import type { BoardCard, ColumnView } from './Columns'

export const inCopy = (mode: LocalResult['mode'] | undefined) => mode === 'none' || mode === 'copy'

export const openFindings = (t: BoardTicket) => (t.pipeline?.ship?.gates.find((g) => g.stage === 'review')?.findings ?? []).filter(openFix)

export function ticketWorker(t: BoardTicket): string | null {
  const p = t.pipeline
  return p ? (p.stage === 'req' ? p.agents.planner : p.stage === 'rev' ? p.agents.reviewer : p.agents.implementer) : null
}

const WORKING: Record<TicketPipeline['stage'], string> = { new: 'Starting', req: 'Writing the spec', build: 'Building', rev: 'Reviewing', pr: 'Wrapping up' }

export function ticketSub(t: BoardTicket): string {
  const p = t.pipeline
  const checks = (pr: { number: number; checks: string }) => `PR #${pr.number}${pr.checks === 'fail' ? ', checks failed' : ''}`
  if (!p) return t.linkedPr ? checks(t.linkedPr) : t.stage === 'new' ? 'Not started' : t.stateName || 'Not started'
  if (p.status === 'paused') return 'Paused'
  if (p.status === 'error') return 'Stopped'
  if (p.status === 'queued') return 'Waiting for its turn'
  if (p.status === 'running') return p.stage === 'pr' && p.pr ? (p.fixing ? 'Fixing the checks' : p.responding ? 'Answering comments' : `${checks(p.pr)} open`) : WORKING[p.stage]
  if (p.stage === 'pr') return p.pr ? `${checks(p.pr)}${p.pr.checks === 'fail' ? '' : ' ready'}` : p.files ? `${plural(p.files, 'change')} ready` : 'Ready'
  switch (p.ship?.waiting) {
    case 'folder':
      return 'Needs a folder'
    case 'answers':
      return (p.ship.questions?.questions.length ?? 1) > 1 ? `Has ${p.ship.questions!.questions.length} questions` : 'Has a question'
    case 'spec':
      return 'Spec is ready'
    case 'problems':
      return `${plural(openFindings(t).length || 1, 'problem')} left`
    default:
      return 'Waiting for you'
  }
}

const DONE_WORD: Record<DoneTicket['how'], string> = { merged: 'Merged', applied: 'Approved by you', done: 'Closed' }

export const doneSub = (d: DoneTicket) => (d.at ? `${DONE_WORD[d.how]}, ${timeAgo(d.at)}` : DONE_WORD[d.how])

export function boardViews(o: { overview: BoardOverview; query: string; agents: Agent[]; onOpen(id: string): void; onStart(t: BoardTicket): void }): ColumnView[] {
  const q = o.query.trim().toLowerCase()
  const hit = (...words: (string | undefined)[]) => !q || words.join(' ').toLowerCase().includes(q)
  const worker = (id: string | null) => o.agents.find((a) => a.id === id) ?? ('cloth' as const)
  const tickets = o.overview.tickets.filter((t) => hit(t.key, t.title, t.pipeline?.branch))
  const of = (id: 'todo' | 'working' | 'you'): ColumnView => ({
    id,
    cards: tickets
      .filter((t) => boardColumn(t) === id)
      .map((t): BoardCard => {
        const open = () => o.onOpen(t.id)
        return {
          id: t.id,
          title: t.title,
          code: t.key,
          sub: ticketSub(t),
          action: id === 'todo' ? { label: 'Start', run: () => o.onStart(t) } : id === 'you' ? { label: askWord(t), run: open } : undefined,
          face: t.pipeline ? worker(ticketWorker(t)) : undefined,
          working: t.pipeline?.status === 'running',
          onOpen: open
        }
      })
  })
  const done = o.overview.done.filter((d) => hit(d.key, d.title))
  return [
    of('todo'),
    of('working'),
    of('you'),
    { id: 'done', cards: done.map((d) => ({ id: d.id, title: d.title, code: d.key, sub: doneSub(d), face: d.how === 'done' ? undefined : worker(d.agent), onOpen: () => o.onOpen(d.id) })) }
  ]
}

export function ticketPrompt(t: BoardTicket, tracker: string): string {
  const p = t.pipeline
  const lines = [`Let's work on ${t.key}: ${t.title}`, ...(t.url ? [`${tracker} ticket: ${t.url}`] : [])]
  const goal = p?.goal || t.description
  if (goal) lines.push('', `Goal: ${goal}`)
  if (p?.requirements.length) lines.push('', 'Acceptance criteria:', ...p.requirements.map((r) => `- ${r}`))
  if (p?.outOfScope.length) lines.push('', 'Out of scope:', ...p.outOfScope.map((r) => `- ${r}`))
  if (p?.pr) {
    lines.push('', `Pull request: ${p.pr.url}${p.branch ? ` (branch ${p.branch})` : ''}`)
    if (p.pr.checks === 'fail') lines.push(`Failing checks: ${p.pr.failing?.length ? p.pr.failing.join(', ') : 'see the PR'}`)
  } else if (inCopy(p?.local?.mode) && p?.local?.dir && !p.local.applied) lines.push('', p.local.mode === 'copy' ? `The changes are in ${p.local.dir} (a copy of the code folder).` : `The changes are uncommitted in ${p.local.dir} (a worktree off ${p.local.base}).`)
  else if (p?.branch) lines.push('', `Branch: ${p.branch}${p.local ? ' (local, not pushed)' : ''}`)
  return lines.join('\n')
}
