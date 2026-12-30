import { warned } from '@shared/failures'
import { useMemo, useRef, useState } from 'react'
import { Play, Plus, Search, X } from 'lucide-react'
import clsx from 'clsx'
import type { Agent, Workflow, WorkflowOverview, WorkflowRun, WorkflowRunSummary } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { hasCache, useCachedState } from '@/lib/cache'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { takeNewAutomation } from '@/lib/starters'
import { attempt, useApp } from '@/lib/store'
import { Button, IconButton, Input, PageHeader, PageTitle, Switch } from '@/components/ui'
import { EmptyCard, PageBody, PanelCard } from '@/components/Page'
import { Inspector, InspectorHead, refocus } from '@/components/Inspector'
import { AutomationDetail, FOCUS, useNow } from './automation/AutomationDetail'
import { Examples, MissedCard, RunningCard } from './automation/Cards'
import { NewAutomation } from './automation/NewAutomation'
import { relativeIn, scheduleSentence, shortWhen } from './automation/schedule'
import { lastRun, type LastRunTone } from './automation/words'

const isActive = (w: Workflow) => w.cronEnabled && (!!w.cron || !!w.automation?.watch)

type StatusFilter = 'all' | 'active' | 'paused'

export function WorkflowsPage() {
  const [flows, setFlows] = useCachedState<Workflow[]>('workflows:flows', [])
  const [overview, setOverview] = useCachedState<WorkflowOverview | null>('workflows:overview', null)
  const [loaded, setLoaded] = useState(() => hasCache('workflows:flows'))
  const [selected, setSelected] = useState<string | null>(null)
  const [composing, setComposing] = useState<string | null>(() => (takeNewAutomation() ? '' : null))
  const [retired, setRetired] = useCachedState<string[]>('workflows:retired', [])
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [live, setLive] = useState<Record<string, WorkflowRun['status']>>({})
  const searchRef = useRef<HTMLInputElement>(null)
  const now = useNow(30_000)
  const [agents, setAgents] = useCachedState<Map<string, Agent>>('workflows:agents', () => new Map())
  useWindowKey((e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return
    if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return
    e.preventDefault()
    searchRef.current?.focus()
    searchRef.current?.select()
  })

  const refreshOverview = () => void api.workflows.overview().then(setOverview, () => undefined)
  const refreshFlows = () => void api.workflows.list().then((list) => setFlows(list.filter((f) => f.automation)), warned('loading the automations'))
  useSyncEffect(() => {
    void api.agents.list().then((l) => setAgents(new Map(l.map((x) => [x.id, x]))), () => undefined)
    void Promise.all([api.workflows.list(), api.workflows.overview().catch(warned('loading the workflow overview', null))]).then(([list, o]) => {
      setFlows(list.filter((f) => f.automation))
      setOverview(o)
      setLoaded(true)
    })
    void api.workflows.retiredWatches().then(setRetired, () => undefined)
  }, [])
  useEvent('workflow', (e) => {
    if (e.type === 'schedule') setFlows((fs) => fs.map((f) => (f.id === e.workflowId ? { ...f, nextRunAt: e.nextRunAt } : f)))
    if (e.type === 'changed') refreshFlows()
    if (e.type === 'missed') setOverview((o) => (o ? { ...o, missed: e.missed } : o))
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
  const activeCount = flows.filter(isActive).length
  const pausedCount = flows.length - activeCount
  const showFilters = flows.length >= 3 || (activeCount > 0 && pausedCount > 0)
  const shown = useMemo(
    () =>
      ordered.filter((f) => {
        if (statusFilter === 'active' && !isActive(f)) return false
        if (statusFilter === 'paused' && isActive(f)) return false
        if (q) {
          const agentName = agents.get(f.automation?.agentId ?? '')?.name ?? ''
          const hay = `${f.name} ${f.automation?.prompt ?? ''} ${scheduleSentence(f.cron, f.automation?.watch ?? null)} ${agentName}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      }),
    [ordered, statusFilter, q, agents]
  )
  const info = new Map(overview?.flows.map((f) => [f.id, f]) ?? [])
  const lastStatus = (id: string) => live[id] ?? info.get(id)?.runs[0]?.status
  const current = flows.find((f) => f.id === selected) ?? null

  const upsert = (w: Workflow) => setFlows((fs) => (fs.some((f) => f.id === w.id) ? fs.map((f) => (f.id === w.id ? w : f)) : [w, ...fs]))
  const close = () => {
    const key = selected
    setSelected(null)
    refocus(key && `automation-${key}`)
  }
  const missed = (overview?.missed ?? []).filter((m) => flows.some((f) => f.id === m.id))

  if (composing !== null)
    return (
      <NewAutomation
        initial={composing}
        onSaved={upsert}
        onRemoved={(id) => setFlows((fs) => fs.filter((f) => f.id !== id))}
        onClose={() => {
          setComposing(null)
          refreshOverview()
        }}
      />
    )

  return (
    <div className="flex h-full flex-col bg-bg">
      <PageHeader
        title={<PageTitle>Automations</PageTitle>}
        actions={
          <Button variant="primary" className={FOCUS} icon={<Plus size={13} aria-hidden="true" />} onClick={() => setComposing('')}>
            New automation
          </Button>
        }
      />

      <PageBody className="space-y-3.5">
          <RunningCard />
          <MissedCard missed={missed} now={now} />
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
                <Button variant="primary" className={FOCUS} icon={<Plus size={13} aria-hidden="true" />} onClick={() => setComposing('')}>
                  Describe an automation
                </Button>
              }
            >
              Say what should happen and when, like “every weekday at 8:30, summarise the issues opened yesterday”. Cloth drafts it for you to check.
            </EmptyCard>
          ) : (
            <>
              {showFilters && <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative w-64 max-w-full">
                  <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
                  <Input
                    ref={searchRef}
                    type="text"
                    role="searchbox"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && query) {
                        e.preventDefault()
                        e.stopPropagation()
                        setQuery('')
                      }
                    }}
                    placeholder={`Search ${flows.length} automations…`}
                    aria-label="Search automations"
                    className={clsx('h-8 pl-7', query && 'pr-8')}
                  />
                  {query && (
                    <IconButton aria-label="Clear search" title="Clear search" className="absolute right-0.5 top-1/2 -translate-y-1/2" onClick={() => setQuery('')}>
                      <X size={13} aria-hidden="true" />
                    </IconButton>
                  )}
                </div>
                <div role="group" aria-label="Status filter" className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel p-0.5 text-caption">
                  {(
                    [
                      ['all', 'All', flows.length],
                      ['active', 'Active', activeCount],
                      ['paused', 'Paused', pausedCount]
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
              </div>}

              {shown.length > 0 ? (
                <div className="overflow-hidden rounded-[10px] border border-line bg-panel">
                  <div aria-hidden="true" className={clsx('hidden border-b border-line px-4 py-2.5 text-caption font-medium text-muted @min-[760px]:grid', COLS)}>
                    <span>Automation</span>
                    <span>Last run</span>
                    <span>Next run</span>
                    <span className="text-right">On</span>
                  </div>
                  <ul aria-label="Automations" className="divide-y divide-line">
                    {shown.map((f) => (
                      <AutomationRow
                        key={f.id}
                        flow={f}
                        active={isActive(f)}
                        selected={f.id === selected}
                        running={lastStatus(f.id) === 'running'}
                        last={info.get(f.id)?.runs[0]}
                        missedAt={missed.find((m) => m.id === f.id)?.last ?? null}
                        agent={agents.get(f.automation?.agentId ?? '')}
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
                <div className="flex flex-col items-center gap-3 py-10 text-center">
                  <p className="text-ui text-dim">No automations match this filter.</p>
                  <Button size="sm" onClick={() => { setQuery(''); setStatusFilter('all') }}>
                    Clear filters
                  </Button>
                </div>
              )}
            </>
          )}
          {loaded && <Examples onPick={setComposing} />}
      </PageBody>

      <Inspector open={!!current} label={current?.name ?? 'Automation'} onClose={close} width={820}>
        <InspectorHead title="Automation" onClose={close} />
        <div className="min-h-0 flex-1">
          {current ? (
            <AutomationDetail
              key={current.id}
              workflow={current}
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

const COLS = '@min-[760px]:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)_minmax(0,1fr)_88px] @min-[760px]:gap-x-4'

const DOT: Record<LastRunTone, string> = { ok: 'bg-ok', warn: 'bg-warn', danger: 'bg-danger', dim: 'bg-line-strong' }

function AutomationRow({
  flow,
  active,
  selected,
  running,
  last,
  missedAt,
  agent,
  now,
  onOpen,
  onSaved
}: {
  flow: Workflow
  active: boolean
  selected: boolean
  running: boolean
  last: WorkflowRunSummary | undefined
  missedAt: number | null
  agent: Agent | undefined
  now: number
  onOpen(): void
  onSaved(w: Workflow): void
}) {
  const [busy, setBusy] = useState(false)
  const watch = flow.automation?.watch ?? null
  const runsAlone = !!flow.cron || !!watch
  const nextAt = active && flow.cron ? flow.nextRunAt : null
  const before = running ? { text: 'Running now', when: '', tone: 'warn' as const } : lastRun(last?.status === 'running' ? undefined : last, missedAt, now)
  const next = !runsAlone ? 'When you run it' : !active ? 'Paused' : nextAt ? shortWhen(nextAt, now) : 'When it changes'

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
    <li className={clsx('relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-4 py-3 transition-colors', COLS, selected ? 'bg-elev-2' : 'hover:bg-elev/60')}>
      <button type="button" data-focus-key={`automation-${flow.id}`} onClick={onOpen} aria-haspopup="dialog" className={clsx('min-w-0 rounded text-left after:absolute after:inset-0', FOCUS)}>
        <span className="block truncate text-ui font-semibold text-fg" title={flow.name}>
          {flow.name}
        </span>
        <span className="mt-0.5 block truncate text-caption text-muted">
          {runsAlone ? scheduleSentence(flow.cron, watch) : 'On demand'}
          {agent && ` · ${agent.name}`}
        </span>
        <span className="mt-1 flex min-w-0 items-center gap-2 text-caption text-muted @min-[760px]:hidden">
          <span aria-hidden="true" className={clsx('h-1.5 w-1.5 shrink-0 rounded-full', DOT[before.tone])} />
          <span className="truncate">
            {before.text} · {next === 'Paused' ? next : `Next: ${next}`}
          </span>
        </span>
      </button>
      <div className="hidden min-w-0 items-center gap-2 text-ui @min-[760px]:flex">
        <span aria-hidden="true" className={clsx('h-[7px] w-[7px] shrink-0 rounded-full', DOT[before.tone], running && 'animate-pulse motion-reduce:animate-none')} />
        <span className="min-w-0">
          <span className={clsx('block truncate', before.tone === 'danger' && 'text-danger-hi')} title={before.text}>
            {before.text}
          </span>
          {before.when && <span className="block truncate text-caption tabular-nums text-muted">{before.when}</span>}
        </span>
      </div>
      <div className="hidden min-w-0 text-ui tabular-nums text-muted @min-[760px]:block">
        <span className="block truncate">{next}</span>
        {nextAt && <span className="block truncate text-caption">{relativeIn(nextAt, now)}</span>}
      </div>
      <div className="relative z-[1] flex shrink-0 items-center justify-end gap-2">
        <IconButton aria-label={`Run ${flow.name} now`} title="Run now" disabled={running} onClick={() => void runNow()}>
          <Play size={13} />
        </IconButton>
        {runsAlone ? <Switch checked={flow.cronEnabled} disabled={busy} onChange={() => void toggle()} ariaLabel={`${flow.name} runs by itself`} /> : <span className="w-9" />}
      </div>
    </li>
  )
}
