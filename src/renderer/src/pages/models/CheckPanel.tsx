import { useState } from 'react'
import clsx from 'clsx'
import { CheckCircle, Circle, XCircle } from '@phosphor-icons/react'
import { AGENT_CHECKS, checkKey, checkVerdict, type AgentCheckReport } from '@shared/agent-check'
import type { ModelRef } from '@shared/types'
import { api } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { attempt } from '@/lib/store'
import { Button, Spinner } from '@/components/ui'
import { ensureAgentCheck, runAgentCheck, useAgentCheck } from './agentCheck'
import { ago } from './rows'
import { secondsText } from './words'

const TONE = { good: 'text-ok', fair: 'text-warn', poor: 'text-danger-hi' }
const BAR = { good: 'bg-ok', fair: 'bg-warn', poor: 'bg-danger' }

export function AgentCheckList({ model }: { model: ModelRef }) {
  const key = checkKey(model)
  const report = useAgentCheck((s) => s.reports[key])
  const running = useAgentCheck((s) => s.running[key])
  const results = running?.results ?? report?.results ?? []
  return (
    <ul aria-label="Agent check" className="divide-y divide-line">
      {AGENT_CHECKS.map((c) => {
        const r = results.find((x) => x.id === c.id)
        const now = running?.current === c.id
        return (
          <li key={c.id} className="flex min-h-10 items-center gap-2.5 py-2 text-ui">
            {now ? (
              <Spinner size={16} className="shrink-0 text-muted" />
            ) : r ? (
              r.passed ? (
                <CheckCircle size={17} weight="fill" className="shrink-0 text-ok" aria-hidden="true" />
              ) : (
                <XCircle size={17} weight="fill" className="shrink-0 text-danger" aria-hidden="true" />
              )
            ) : (
              <Circle size={17} className="shrink-0 text-dim" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-fg">{c.label}</span>
              {r?.problem && <span className="block text-caption text-danger-hi">{r.problem}</span>}
            </span>
            <span className="shrink-0 text-caption tabular-nums text-dim">{now ? 'Working…' : r ? `${r.passed ? 'Passed' : 'Failed'}, ${secondsText(r.durationMs)}` : ''}</span>
          </li>
        )
      })}
    </ul>
  )
}

export function Verdict({ report }: { report: AgentCheckReport }) {
  const v = checkVerdict(report)
  const passed = report.results.filter((r) => r.passed).length
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className={clsx('text-ui font-medium', TONE[v.tone])}>{v.title}</span>
        <span className="text-caption tabular-nums text-muted">{v.text}</span>
      </div>
      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-elev-2">
        <div className={clsx('h-full rounded-full', BAR[v.tone])} style={{ width: `${(passed / report.results.length) * 100}%` }} />
      </div>
    </div>
  )
}

export function AgentCheckPanel({ model, disabled }: { model: ModelRef; disabled?: string }) {
  const key = checkKey(model)
  const report = useAgentCheck((s) => s.reports[key])
  const running = useAgentCheck((s) => s.running[key])
  const error = useAgentCheck((s) => s.errors[key])
  const [expanded, setExpanded] = useState(false)
  useSyncEffect(ensureAgentCheck, [])
  const failed = report && report.results.some((r) => !r.passed)
  return (
    <section aria-label="Agent check" className="grid gap-2">
      {!running && report ? <Verdict report={report} /> : <h3 className="text-ui font-medium text-fg">Can it do agent work?</h3>}
      {!running && !report && <p className="text-caption text-muted">Cloth gives it five small file tasks in a throwaway folder and checks the results.</p>}
      {(running || failed || expanded) && <AgentCheckList model={model} />}
      {error && !running && (
        <p role="alert" className="break-words text-caption text-danger-hi">
          The check stopped: {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-caption text-dim" aria-live="polite">
          {running ? (running.current || running.results.length ? 'Checking…' : 'Getting the model ready…') : report ? `Last checked ${ago(report.at)}.` : ''}
        </span>
        {report && !failed && !running && (
          <Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
            {expanded ? 'Hide checks' : `Show ${report.results.length} checks`}
          </Button>
        )}
        {running ? (
          <Button size="sm" onClick={() => void attempt(() => api.agentCheck.cancel(model))}>
            Cancel
          </Button>
        ) : (
          <Button size="sm" disabled={!!disabled} title={disabled} onClick={() => void runAgentCheck(model)}>
            {report ? 'Check again' : 'Check it'}
          </Button>
        )}
      </div>
    </section>
  )
}
