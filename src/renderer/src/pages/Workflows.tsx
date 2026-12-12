import { useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import type { Agent, Workflow, WorkflowOverview, WorkflowRun } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { hasCache, useCachedState } from '@/lib/cache'
import { Button } from '@/components/ui'
import { AddTile, EmptyCard, PageShell, PanelCard } from '@/components/Page'
import { Inspector, InspectorHead, refocus } from '@/components/Inspector'
import { AutomationDetail, FOCUS, useNow } from './automation/AutomationDetail'
import { Compose } from './automation/Compose'
import { FlowLane } from './automation/FlowLane'

/** On: its switch (`cronEnabled`) is on and it has a schedule or a watch to act on. */
const isActive = (w: Workflow) => w.cronEnabled && (!!w.cron || !!w.automation?.watch)

/**
 * Automations as flow lanes: each one a line from when it starts to where its result goes, the ones that are on
 * first. An automation, or a new one, opens in the inspector.
 */
export function WorkflowsPage() {
  const [flows, setFlows] = useCachedState<Workflow[]>('workflows:flows', [])
  const [overview, setOverview] = useCachedState<WorkflowOverview | null>('workflows:overview', null)
  const [loaded, setLoaded] = useState(() => hasCache('workflows:flows'))
  const [selected, setSelected] = useState<string | null>(null)
  const [composing, setComposing] = useState(false)
  const [drafted, setDrafted] = useState<Set<string>>(new Set())
  const [retired, setRetired] = useCachedState<string[]>('workflows:retired', [])
  // The latest run status per automation, from run events (the overview is a snapshot).
  const [live, setLive] = useState<Record<string, WorkflowRun['status']>>({})
  const now = useNow(30_000)
  const [agents, setAgents] = useCachedState<Map<string, Agent>>('workflows:agents', () => new Map())
  useEffect(() => void api.agents.list().then((l) => setAgents(new Map(l.map((x) => [x.id, x]))), () => undefined), [])

  const refreshOverview = () => void api.workflows.overview().then(setOverview, () => undefined)
  useEffect(() => {
    void Promise.all([api.workflows.list(), api.workflows.overview().catch(() => null)]).then(([list, o]) => {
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

  // Newest first; stable while editing (saving doesn't reorder).
  const ordered = useMemo(() => [...flows].sort((a, b) => b.createdAt - a.createdAt), [flows])
  const onList = ordered.filter(isActive)
  const pausedList = ordered.filter((f) => !isActive(f))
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
    <div className="relative h-full">
      <PageShell
        title="Automations"
        actions={
          <Button variant="primary" className={FOCUS} icon={<Plus size={13} aria-hidden="true" />} onClick={() => setComposing(true)}>
            New automation
          </Button>
        }
      >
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
            <p className="-mt-2 text-ui text-dim">Read each line left to right: when it starts, who does the work, and where the result goes.</p>
            <ul aria-label="Automations" className="grid gap-3">
              {[...onList, ...pausedList].map((f) => (
                <FlowLane key={f.id} flow={f} active={isActive(f)} selected={f.id === selected} status={lastStatus(f.id)} runs={info.get(f.id)?.runs ?? []} agents={agents} now={now} onOpen={() => setSelected(f.id)} onSaved={(w) => { upsert(w); refreshOverview() }} />
              ))}
            </ul>
            <AddTile label="New automation" hint="Describe what should happen and when" onClick={() => setComposing(true)} />
          </>
        )}
      </PageShell>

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
