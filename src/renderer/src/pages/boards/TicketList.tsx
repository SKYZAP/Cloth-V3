import { type ReactNode } from 'react'
import clsx from 'clsx'
import { CheckCircle, CircleNotch, Eye, FileText, GitPullRequest, Hammer, Tray } from '@phosphor-icons/react'
import type { BoardTicket, Stage } from '@shared/boards'
import type { Agent } from '@shared/types'
import { Badge } from '@/components/ui'
import { ConfidenceMark } from './HoloCard'
import { AgentFace } from '@/components/AgentFace'

const STAGE_LOOK: Record<Stage, { icon: ReactNode; color: string }> = {
  new: { icon: <Tray size={15} />, color: 'text-dim' },
  req: { icon: <FileText size={15} />, color: 'text-skill' },
  rev: { icon: <Eye size={15} />, color: 'text-warn' },
  build: { icon: <Hammer size={15} />, color: 'text-agent' },
  pr: { icon: <GitPullRequest size={15} />, color: 'text-ok' }
}

export const inCopy = (m: string | undefined) => m === 'none' || m === 'copy'

export function TicketListRow({ ticket: t, stageText, agents, active, onOpen }: { ticket: BoardTicket; stageText: string; agents: Agent[]; active: boolean; onOpen(): void }) {
  const look = STAGE_LOOK[t.stage]
  const p = t.pipeline
  const pr = p?.pr ?? t.linkedPr ?? null
  const agentId = p ? (p.stage === 'req' ? p.agents.planner : p.stage === 'rev' ? p.agents.reviewer : p.agents.implementer) : null
  const agent = (agentId && agents.find((a) => a.id === agentId)) || null
  const running = p?.status === 'running' || p?.status === 'queued'
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? 'true' : undefined}
        className={clsx(
          'grid w-full grid-cols-[100px_1fr_110px_150px_150px] items-center gap-3 px-4 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:grid-cols-[84px_1fr_90px]',
          active ? 'bg-elev-2' : 'hover:bg-elev/60'
        )}
      >
        <span className="flex items-center gap-2 font-mono text-caption tabular-nums text-dim">
          <span className={look.color} aria-hidden="true">{t.stage === 'pr' && stageText === 'Ready' ? <CheckCircle size={14} /> : look.icon}</span>
          <span className="truncate">{t.key}</span>
        </span>

        <span className="min-w-0 pr-2">
          <span className="block truncate text-ui font-medium text-fg">{t.title}</span>
          {p?.activity && running && (
            <span className="block truncate text-caption text-dim">{p.activity}</span>
          )}
        </span>

        <span className="truncate text-caption text-muted">{stageText}</span>

        <span className="flex min-w-0 items-center gap-1.5 font-mono text-caption text-dim mobile:hidden">
          {pr ? (
            <span className={clsx('truncate', pr.checks === 'fail' ? 'text-danger-hi' : pr.checks === 'pass' ? 'text-ok' : 'text-muted')}>
              PR #{pr.number}
            </span>
          ) : p?.branch ? (
            <span className="truncate">{p.branch}</span>
          ) : (
            <span>—</span>
          )}
        </span>

        <span className="flex items-center justify-end gap-2 text-caption mobile:hidden">
          {p?.pr?.confidence && <ConfidenceMark c={p.pr.confidence} />}
          {running ? (
            <span className="inline-flex items-center gap-1 text-agent">
              <CircleNotch size={12} className="animate-spin motion-reduce:animate-none" />
              <span>Working</span>
            </span>
          ) : p?.status === 'needsYou' ? (
            <Badge tone="warn">Needs you</Badge>
          ) : p?.status === 'error' ? (
            <Badge tone="danger">Error</Badge>
          ) : p?.status === 'paused' ? (
            <Badge tone="dim">Paused</Badge>
          ) : agent ? (
            <span className="flex items-center gap-1.5 text-muted">
              <AgentFace agent={agent} size={18} />
              <span className="max-w-[84px] truncate">{agent.name}</span>
            </span>
          ) : (
            <span className="text-dim">{t.stateName}</span>
          )}
        </span>
      </button>
    </li>
  )
}

export function ticketPrompt(t: BoardTicket, tracker: string): string {
  const p = t.pipeline
  const lines = [`Let's work on ${t.key}: ${t.title}`, ...(t.url ? [`${tracker} ticket: ${t.url}`] : [])]
  const goal = p?.goal || t.description
  if (goal) lines.push('', `Goal: ${goal}`)
  if (p?.requirements.length) lines.push('', 'Requirements:', ...p.requirements.map((r) => `- ${r}`))
  if (p?.outOfScope.length) lines.push('', 'Out of scope:', ...p.outOfScope.map((r) => `- ${r}`))
  if (p?.pr) {
    lines.push('', `Pull request: ${p.pr.url}${p.branch ? ` (branch ${p.branch})` : ''}`)
    if (p.pr.checks === 'fail') lines.push(`Failing checks: ${p.pr.failing?.length ? p.pr.failing.join(', ') : 'see the PR'}`)
  } else if (inCopy(p?.local?.mode) && p?.local?.dir && !p.local.applied) lines.push('', p.local.mode === 'copy' ? `The changes are in ${p.local.dir} (a copy of the code folder).` : `The changes are uncommitted in ${p.local.dir} (a worktree off ${p.local.base}).`)
  else if (p?.branch) lines.push('', `Branch: ${p.branch}${p.local ? ' (local, not pushed)' : ''}`)
  return lines.join('\n')
}

export function SettingRow({ title, hint, children }: { title: string; hint: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 border-t border-line p-3">
      <div className="flex-1">
        <div className="font-semibold">{title}</div>
        <div className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{hint}</div>
      </div>
      {children}
    </div>
  )
}
