import { warned } from '@shared/failures'
import { useEffect, useMemo, useState } from 'react'
import { Play, Plus, Search } from 'lucide-react'
import clsx from 'clsx'
import type { Agent, Workflow, WorkflowOverview, WorkflowRun, WorkflowRunSummary } from '@shared/types'
import { CLOTH_LOOK } from '@shared/agent-look'
import { api, useEvent } from '@/lib/api'
import { hasCache, useCachedState } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { Badge, Button, Input, PageHeader, PageTitle } from '@/components/ui'
import { EmptyCard, PageBody, PanelCard } from '@/components/Page'
import { Inspector, InspectorHead, refocus } from '@/components/Inspector'
import { AgentFace } from '@/components/AgentFace'
import { AutomationDetail, FOCUS, useNow } from './automation/AutomationDetail'
import { Compose } from './automation/Compose'
import { relativeIn, runWhen, scheduleSentence, shortWhen } from './automation/schedule'

const isActive = (w: Workflow) => w.cronEnabled && (!!w.cron || !!w.automation?.watch)

type StatusFilter = 'all' | 'active' | 'paused'

export function WorkflowsPage() {
  const [flows, setFlows] = useCachedState<Workflow[]>('workflows:flows', [])
  const [overview, setOverview] = useCachedState<WorkflowOverview | null>('workflows:overview', null)
  const [loaded, setLoaded] = useState(() => hasCache('workflows:flows'))
  const [selected, setSelected] = useState<string | null>(null)
  const [composing, setComposing] = useState(false)
  const [drafted, setDrafted] = useState<Set<string>>(new Set())
  const [retired, setRetired] = useCachedState<string[]>('workflows:retired', [])
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [live, setLive] = useState<Record<string, WorkflowRun['status']>>({})
  const now = useNow(30_000)
  const [agents, setAgents] = useCachedState<Map<string, Agent>>('workflows:agents', () => new Map())
  useEffect(() => void api.agents.list().then((l) => setAgents(new Map(l.map((x) => [x.id, x]))), () => undefined), [])

  const refreshOverview = () => void api.workflows.overview().then(setOverview, () => undefined)
  useEffect(() => {
    void Promise.all([api.workflows.list(), api.workflows.overview().catch(warned('loading the workflow overview', null))]).then(([list, o]) => {
      setFlows(list.filter((f) => f.automation))
      setOverview(o)
      setLoaded(true)
    })
    void api.workflows.retiredWatches().then(setRetired, () => undefined)
  }, [])
  useEvent('workflow', (e) => {
    if (e.type === 'schedule') setFlows((fs) => fs.map((f) => (f.id === e.workflowId ? { ...f, nextRunAt: e.nextRunAt } : f)))
    if (e.type === 'run') {
      setLive((l) => ({ ...l, [e.run.workflowId]: e.run.status }))
      if (e.run.status !== 'running') refreshOverview()
    }
  })

  const ordered = useMemo(() => {
    const sorted = [...flows].sort((a, b) => b.createdAt - a.createdAt)
    return [...sorted.filter(isActive), ...sorted.filter((f) => !isActive(f))]
  }, [flows])

  const q = query.trim().toLowerCase()
  const shown = useMemo(
    () =>
      ordered.filter((f) => {
        if (statusFilter === 'active' && !isActive(f)) return false
        if (statusFilter === 'paused' && isActive(f)) return false
        if (q && !f.name.toLowerCase().includes(q)) return false
        return true
      }),
    [ordered, statusFilter, q]
  )
  const info = new Map(overview?.flows.map((f) => [f.id, f]) ?? [])
  const lastStatus = (id: string) => live[id] ?? info.get(id)?.runs[0]?.status
  const current = flows.find((f) => f.id === selected) ?? null

  const upsert = (w: Workflow) => setFlows((fs) => (fs.some((f) => f.id === w.id) ? fs.map((f) => (f.id === w.id ? w : f)) : [w, ...fs]))
  const close = () => {
    const key = selected
    setSelected(null)
    setComposing(false)
    refocus(key && `automation-${key}`)
  }

  return (
    <div className="flex h-full flex-col bg-bg">
      <PageHeader
        title={<PageTitle>Automations</PageTitle>}
        actions={
          <Button variant="primary" className={FOCUS} icon={<Plus size={13} aria-hidden="true" />} onClick={() => setComposing(true)}>
            New automation
          </Button>
        }
      />

      <PageBody className="space-y-4">
          {retired.length > 0 && (
            <PanelCard role="status" className="flex-row flex-wrap items-center gap-3 border-warn/40">
              <p className="min-w-[240px] flex-1 text-ui text-muted">
                Automations no longer run when files change.{' '}
                {retired.length === 1 ? (
                  <>
                    <b className="text-fg">{retired[0]}</b> now runs on its schedule or when you run it.
                  </>
                ) : (
                  <>
                    These now run on their schedule or when you run them: <b className="text-fg">{retired.join(', ')}</b>.
                  </>
                )}
              </p>
              <Button
                size="sm"
                className={FOCUS}
                onClick={() => {
                  setRetired([])
                  void api.workflows.dismissRetiredWatches()
                }}
              >
                Got it
              </Button>
            </PanelCard>
          )}

          {!loaded ? null : !flows.length ? (
            <EmptyCard
              className="mx-auto w-full max-w-4xl"
              title="Nothing runs by itself yet"
              action={
                <Button variant="primary" className={FOCUS} icon={<Plus size={13} aria-hidden="true" />} onClick={() => setComposing(true)}>
                  Describe an automation
                </Button>
              }
            >
              Say what should happen and when, like “every weekday at 8:30, summarise the issues opened yesterday”. Cloth drafts it for you to check.
            </EmptyCard>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative w-64 max-w-full">
                  <Search size={13} className="pointer-events-none absolute left-2.5 top-2.5 text-dim" aria-hidden="true" />
                  <Input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={`Search ${flows.length} automations…`}
                    aria-label="Search automations"
                    className="h-8 pl-7"
                  />
                </div>
                <div role="group" aria-label="Status filter" className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel p-0.5 text-caption">
                  {(
                    [
                      ['all', 'All', flows.length],
                      ['active', 'Active', flows.filter(isActive).length],
                      ['paused', 'Paused', flows.filter((f) => !isActive(f)).length]
                    ] as const
                  ).map(([val, label, count]) => (
                    <button
                      key={val}
                      type="button"
                      aria-pressed={statusFilter === val}
                      onClick={() => setStatusFilter(val)}
                      className={clsx(
                        'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 transition-colors',
                        statusFilter === val ? 'bg-elev-2 font-medium text-fg' : 'text-muted hover:text-fg'
                      )}
                    >
                      <span>{label}</span>
                      <span className="tabular-nums text-dim">{count}</span>
                    </button>
                  ))}
                </div>
              </div>

              {shown.length > 0 ? (
                <div className="overflow-hidden rounded-xl border border-line bg-panel">
                <div aria-hidden="true" className="hidden items-center gap-4 border-b border-line px-4 py-2 text-caption text-dim @min-[1240px]:flex">
                  <div className={FLOW_COLS}>
                    <span className="pl-5">Automation</span>
                    <span>Agent</span>
                    <span>Schedule</span>
                    <span>Next run</span>
                    <span>Last run</span>
                  </div>
                  <span className="w-[200px]" />
                </div>
                  <ul aria-label="Automations" className="divide-y divide-line">
                    {shown.map((f) => (
                      <AutomationRow
                        key={f.id}
                        flow={f}
                        active={isActive(f)}
                        selected={f.id === selected}
                        status={lastStatus(f.id)}
                        runs={info.get(f.id)?.runs ?? []}
                        agents={agents}
                        now={now}
                        onOpen={() => setSelected(f.id)}
                        onSaved={(w) => {
                          upsert(w)
                          refreshOverview()
                        }}
                      />
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="py-10 text-center text-ui text-dim">No automations match this filter.</p>
              )}
            </>
          )}
      </PageBody>

      <Inspector open={!!current || composing} label={composing ? 'New automation' : (current?.name ?? 'Automation')} onClose={close} width={820}>
        <InspectorHead title={composing ? 'New automation' : 'Automation'} onClose={close} />
        <div className="min-h-0 flex-1">
          {composing ? (
            <Compose
              onCancel={close}
              onCreated={(w, wasDrafted) => {
                upsert(w)
                if (wasDrafted) setDrafted((d) => new Set(d).add(w.id))
                refreshOverview()
                setComposing(false)
                setSelected(w.id)
              }}
            />
          ) : current ? (
            <AutomationDetail
              key={current.id}
              workflow={current}
              drafted={drafted.has(current.id)}
              onSaved={(w) => {
                upsert(w)
                refreshOverview()
              }}
              onDuplicated={(w) => {
                upsert(w)
                setSelected(w.id)
              }}
              onDeleted={() => {
                setFlows((fs) => fs.filter((f) => f.id !== current.id))
                setSelected(null)
                refreshOverview()
              }}
            />
          ) : null}
        </div>
      </Inspector>
    </div>
  )
}

const FLOW_COLS = 'min-w-0 flex-1 items-center gap-3 @min-[1240px]:grid @min-[1240px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)] @min-[1240px]:gap-x-6'

function AutomationRow({
  flow,
  active,
  selected,
  status,
  runs,
  agents,
  now,
  onOpen,
  onSaved
}: {
  flow: Workflow
  active: boolean
  selected: boolean
  status: WorkflowRun['status'] | undefined
  runs: WorkflowRunSummary[]
  agents: Map<string, Agent>
  now: number
  onOpen(): void
  onSaved(w: Workflow): void
}) {
  const [busy, setBusy] = useState(false)
  const a = flow.automation
  const agent = a?.agentId ? agents.get(a.agentId) : undefined
  const running = status === 'running'
  const failed = status === 'error'
  const last = runs[0]
  const nextAt = active && flow.cron ? flow.nextRunAt : null
  const when = flow.cron || a?.watch ? scheduleSentence(flow.cron, a?.watch ?? null) : 'On demand'
  const timing = running
    ? 'Running now'
    : failed && last
      ? `Failed ${runWhen(last.startedAt, now)}`
      : nextAt
        ? `Next ${shortWhen(nextAt, now)}, ${relativeIn(nextAt, now)}`
        : last
          ? `Last ran ${runWhen(last.startedAt, now)}`
          : 'Not run yet'

  const next = running ? 'Running now' : nextAt ? `${shortWhen(nextAt, now)}, ${relativeIn(nextAt, now)}` : flow.cron || a?.watch ? 'Paused' : 'When you run it'
  const lastRun = !last ? 'Not run yet' : failed ? `Failed ${runWhen(last.startedAt, now)}` : runWhen(last.startedAt, now)
  const face = (
    <>
      {agent ? <AgentFace agent={agent} size={13} /> : <AgentFace look={CLOTH_LOOK} size={13} />}
      <span className="truncate">{agent?.name ?? 'Cloth'}</span>
    </>
  )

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
    <li className={clsx('flex items-center justify-between gap-4 px-4 py-3 transition-colors', selected ? 'bg-elev-2' : 'hover:bg-elev/60', !active && 'opacity-75')}>
      <button
        type="button"
        data-focus-key={`automation-${flow.id}`}
        onClick={onOpen}
        aria-haspopup="dialog"
        className={clsx('min-w-0 flex-1 rounded text-left', FOCUS)}
      >
        <span className={clsx('flex', FLOW_COLS)}>
          <span className="flex min-w-0 flex-1 items-center gap-3">
            <span
              aria-hidden="true"
              className={clsx(
                'h-2 w-2 shrink-0 rounded-full',
                running ? 'bg-warn animate-pulse' : failed ? 'bg-danger' : active ? 'bg-ok' : 'bg-dim/40'
              )}
            />
            <span className="block min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="truncate text-ui font-medium text-fg" title={flow.name}>{flow.name}</span>
                <span className="hidden shrink-0 items-center gap-1 rounded border border-line bg-bg px-1.5 py-px text-micro text-muted sm:inline-flex @min-[1240px]:hidden">{face}</span>
              </span>
              <span className={clsx('mt-0.5 block truncate text-caption @min-[1240px]:hidden', failed ? 'text-danger-hi' : running ? 'text-warn' : 'text-dim')}>
                {when} · {timing}
              </span>
            </span>
          </span>
          <span className="hidden min-w-0 items-center gap-1.5 text-caption text-muted @min-[1240px]:flex">{face}</span>
          <span className="hidden truncate text-caption text-muted @min-[1240px]:block">{when}</span>
          <span className={clsx('hidden truncate text-caption tabular-nums @min-[1240px]:block', running ? 'text-warn' : nextAt ? 'text-fg' : 'text-dim')}>{next}</span>
          <span className={clsx('hidden truncate text-caption tabular-nums @min-[1240px]:block', failed ? 'text-danger-hi' : 'text-dim')}>{lastRun}</span>
        </span>
      </button>

      <div className="flex shrink-0 items-center justify-end gap-2.5 @min-[1240px]:w-[200px]">
        {runs.length > 0 && (
          <Badge tone={failed ? 'danger' : 'dim'} className="hidden tabular-nums md:inline-flex">
            {runs.length} {runs.length === 1 ? 'run' : 'runs'}
          </Badge>
        )}
        <Button size="sm" variant="outline" icon={<Play size={11} />} disabled={running} onClick={() => void runNow()}>
          Run now
        </Button>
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
    </li>
  )
}
