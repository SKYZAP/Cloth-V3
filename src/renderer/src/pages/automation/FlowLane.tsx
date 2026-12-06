import { Fragment, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import type { Agent, Workflow, WorkflowRun, WorkflowRunSummary } from '@shared/types'
import { CLOTH_LOOK } from '@shared/agent-look'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { AgentFace } from '@/components/AgentFace'
import { Button } from '@/components/ui'
import { FOCUS } from './AutomationDetail'
import { relativeIn, runWhen, scheduleSentence, shortWhen } from './schedule'

/*
 * An automation as one line read left to right: when it starts, what it may use, who does the work, and where the
 * result goes. Run now and the on/off switch sit at the end; the name opens it in the inspector.
 */

type Tone = 'when' | 'step' | 'out' | 'bad'
const TONE: Record<Tone, { box: string; label: string }> = {
  when: { box: 'border-warn/35 bg-warn/[0.06]', label: 'text-warn' },
  step: { box: 'border-line-strong bg-elev', label: 'text-dim' },
  out: { box: 'border-ok/35 bg-ok/[0.06]', label: 'text-ok' },
  bad: { box: 'border-danger-line bg-danger/[0.07]', label: 'text-danger-hi' }
}

function Node({ label, tone = 'step', children }: { label: string; tone?: Tone; children: ReactNode }) {
  return (
    <li className={clsx('grid max-w-[200px] min-w-0 shrink-0 gap-px rounded-[10px] border px-2.5 py-1.5 text-caption', TONE[tone].box)}>
      <span className={clsx('text-micro', TONE[tone].label)}>{label}</span>
      <span className="truncate text-fg">{children}</span>
    </li>
  )
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** What the automation may use, in a few words (null when it uses nothing beyond its agent). */
function usesLine(flow: Workflow): string | null {
  const a = flow.automation
  if (!a) return null
  const own = a.tools.filter((t) => !REPORTS[t])
  const parts = [
    a.commands ? (a.commands.mode === 'container' ? 'Commands in a container' : `Runs ${a.commands.allow.slice(0, 2).join(', ')}${a.commands.allow.length > 2 ? '…' : ''}`) : null,
    own.length ? plural(own.length, 'tool') : null,
    a.servers.length ? plural(a.servers.length, 'server') : null,
    a.collectionIds.length ? 'Knowledge' : null,
    a.skills.length ? plural(a.skills.length, 'skill') : null
  ].filter(Boolean)
  return parts.length ? parts.join(', ') : null
}

const REPORTS: Record<string, string> = { report_in_chat: 'A chat', notify: 'A notification', save_to_knowledge: 'Knowledge' }

export function FlowLane({ flow, active, selected, status, runs, agents, now, onOpen, onSaved }: { flow: Workflow; active: boolean; selected: boolean; status: WorkflowRun['status'] | undefined; runs: WorkflowRunSummary[]; agents: Map<string, Agent>; now: number; onOpen(): void; onSaved(w: Workflow): void }) {
  const [busy, setBusy] = useState(false)
  const a = flow.automation
  const agent = a?.agentId ? agents.get(a.agentId) : undefined
  const running = status === 'running'
  const failed = status === 'error'
  const last = runs[0]
  const nextAt = active && flow.cron ? flow.nextRunAt : null
  const when = flow.cron || a?.watch ? scheduleSentence(flow.cron, a?.watch ?? null) : 'When you run it'
  const uses = usesLine(flow)
  const out = [...new Set((a?.tools ?? []).flatMap((t) => REPORTS[t] ?? []))]
  const line = running
    ? 'Running now'
    : failed && last
      ? `Failed ${runWhen(last.startedAt, now)}`
      : !flow.cronEnabled && flow.cron
        ? 'Off: runs only when you run it'
        : nextAt
          ? `Next ${shortWhen(nextAt, now)}, ${relativeIn(nextAt, now)}`
          : last
            ? `Last ran ${runWhen(last.startedAt, now)}`
            : 'Hasn’t run yet'
  const nodes: ReactNode[] = [
    <Node key="when" label="When" tone="when">{when}</Node>,
    ...(uses ? [<Node key="uses" label="Uses">{uses}</Node>] : []),
    <Node key="agent" label="Agent">
      <span className="flex min-w-0 items-center gap-1.5">
        {agent ? <AgentFace agent={agent} size={16} /> : <AgentFace look={CLOTH_LOOK} size={16} />}
        <span className="truncate">{agent?.name ?? 'Cloth Agent'}</span>
      </span>
    </Node>,
    <Node key="out" label={failed ? 'Last run failed' : 'Reports to'} tone={failed ? 'bad' : 'out'}>{failed ? (last?.failedStep ?? last?.error ?? 'See the run') : out.length ? out.join(', ') : 'Its run history'}</Node>
  ]
  const toggle = async () => {
    setBusy(true)
    const w = await attempt(() => api.workflows.saveAutomation(flow.id, { cronEnabled: !flow.cronEnabled }))
    if (w) onSaved(w)
    setBusy(false)
  }
  const runNow = async () => {
    useApp.getState().toast(`Running ${flow.name}`, 'info')
    await attempt(() => api.workflows.run(flow.id))
  }
  return (
    <li className={clsx('@container rounded-[14px] border bg-panel/90 px-4 py-3.5', selected ? 'border-crimson-line' : 'border-line', !active && 'opacity-70')}>
      <div className="grid grid-cols-[190px_minmax(0,1fr)_auto] items-center gap-4 @max-[760px]:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0">
          <button type="button" data-focus-key={`automation-${flow.id}`} onClick={onOpen} aria-haspopup="dialog" className={clsx('block max-w-full truncate rounded text-left text-body font-semibold hover:underline', FOCUS)} title={flow.name}>
            {flow.name}
          </button>
          <span className={clsx('block truncate text-caption', failed ? 'text-danger-hi' : running ? 'text-warn' : 'text-dim')}>{line}</span>
        </div>
        <ol aria-label={`${flow.name}, step by step`} className="flex min-w-0 items-center overflow-x-auto py-0.5 @max-[760px]:order-last @max-[760px]:col-span-2 @max-[520px]:flex-wrap @max-[520px]:gap-y-2">
          {nodes.map((n, i) => (
            <Fragment key={i}>
              {i > 0 && (
                <li aria-hidden className="relative h-0.5 min-w-4 flex-1 bg-line-strong after:absolute after:-top-[3px] after:-right-px after:border-[4px] after:border-r-0 after:border-transparent after:border-l-line-strong" />
              )}
              {n}
            </Fragment>
          ))}
        </ol>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" disabled={running} onClick={() => void runNow()}>Run now</Button>
          {flow.cron || a?.watch ? (
            <button
              type="button"
              role="switch"
              aria-checked={flow.cronEnabled}
              aria-label={`${flow.name} runs by itself`}
              disabled={busy}
              onClick={() => void toggle()}
              className={clsx('relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-60', flow.cronEnabled ? 'bg-crimson' : 'bg-line-strong', FOCUS)}
            >
              <span aria-hidden className={clsx('absolute top-0.5 size-4 rounded-full transition-[left] motion-reduce:transition-none', flow.cronEnabled ? 'left-[18px] bg-white' : 'left-0.5 bg-muted')} />
            </button>
          ) : (
            <span className="w-9" />
          )}
        </div>
      </div>
    </li>
  )
}
