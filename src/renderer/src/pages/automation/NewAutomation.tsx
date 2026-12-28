import { useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowUpRight, Bell, Check, Clock, FolderOpen, ListChecks, Pencil, Play, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import type { Automation, AutomationCommands, AutomationDraft, AutomationInput, AutomationWatch, Workflow, WorkflowRun } from '@shared/types'
import { promptFromSteps } from '@shared/automation-steps'
import { api, useAsync, useEvent } from '@/lib/api'
import { useBackHandler } from '@/lib/back'
import { useWindowKey } from '@/lib/hooks'
import { openSettings } from '@/lib/settings-place'
import { attempt, useApp } from '@/lib/store'
import { Button, IconButton, Input, PageHeader, PageTitle, Select, Spinner, Textarea, confirmAction } from '@/components/ui'
import { PageBody } from '@/components/Page'
import { HERE } from '../models/words'
import { isLocalUrl } from '../models/rows'
import { AccessPicker, isOnIn, useAccessItems, type Picked } from './Access'
import { openChat } from './AutomationDetail'
import { Compose } from './Compose'
import { FOCUS } from './focus'
import { CommandsPicker } from './Pickers'
import { cronOf, formatDuration, nextRuns, readSchedule, runChat, runOutcome, runSummary, scheduleSentence, watchWhen, type Schedule } from './schedule'
import { WhenEditor } from './When'
import { automationProblem, mayDo } from './words'

interface Plan {
  asked: string
  name: string
  steps: string[]
  tell: string
  agentId: string | null
  picked: Picked
  schedule: Schedule
  watch: AutomationWatch | null
  workspace: string | null
  commands: AutomationCommands | null
}

function planFrom(asked: string, d: AutomationDraft | null): Plan {
  const a = d?.automation
  return {
    asked,
    name: d?.name ?? 'New automation',
    steps: d?.steps ?? [a?.prompt ?? asked],
    tell: d?.tell ?? '',
    agentId: a?.agentId ?? null,
    picked: { tools: a?.tools ?? [], servers: a?.servers ?? [], collectionIds: a?.collectionIds ?? [], skills: a?.skills ?? [] },
    schedule: readSchedule(d?.cron ?? null),
    watch: a?.watch ?? null,
    workspace: d?.workspace ?? null,
    commands: d?.commands?.length ? { mode: 'allowlist', allow: d.commands } : (a?.commands ?? null)
  }
}

export function NewAutomation({ initial, onSaved, onRemoved, onClose }: { initial: string; onSaved(w: Workflow): void; onRemoved(id: string): void; onClose(): void }) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const cancelRef = useRef<() => void>(onClose)
  if (!plan) cancelRef.current = onClose
  useBackHandler(true, () => cancelRef.current())
  useWindowKey(
    (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return
      e.preventDefault()
      e.stopPropagation()
      cancelRef.current()
    },
    [],
    true
  )
  return (
    <div className="flex h-full flex-col bg-bg">
      <PageHeader
        title={
          <nav aria-label="Where you are" className="flex min-w-0 items-center gap-2.5">
            <button type="button" onClick={() => cancelRef.current()} className={clsx('rounded text-ui font-medium text-muted hover:text-fg', FOCUS)}>
              Automations
            </button>
            <span aria-hidden="true" className="text-ui text-dim">
              /
            </span>
            <PageTitle>New automation</PageTitle>
          </nav>
        }
      />
      <PageBody>
        {plan ? (
          <Review plan={plan} cancelRef={cancelRef} onChange={(patch) => setPlan((p) => (p ? { ...p, ...patch } : p))} onSaved={onSaved} onRemoved={onRemoved} onClose={onClose} />
        ) : (
          <Compose initial={initial} onCancel={onClose} onDraft={(asked, d) => setPlan(planFrom(asked, d))} onScratch={(asked) => setPlan(planFrom(asked, null))} />
        )}
      </PageBody>
    </div>
  )
}

function Review({ plan, cancelRef, onChange, onSaved, onRemoved, onClose }: { plan: Plan; cancelRef: MutableRefObject<() => void>; onChange(p: Partial<Plan>): void; onSaved(w: Workflow): void; onRemoved(id: string): void; onClose(): void }) {
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState<'try' | 'save' | null>(null)
  const [run, setRun] = useState<WorkflowRun | null>(null)
  const [tried, setTried] = useState<string | null>(null)
  const madeId = useRef<string | null>(null)
  const settings = useApp((s) => s.settings)
  const providers = useApp((s) => s.providers)
  const { items, status } = useAccessItems()
  const agents = useAsync(() => api.agents.list(), [], 'boards:agents').data ?? []
  const docker = useAsync(async () => (plan.commands?.mode === 'container' ? api.containers.status() : null), [plan.commands?.mode]).data ?? null

  useEvent('workflow', (e) => {
    if (e.type === 'run' && e.run.workflowId === madeId.current) setRun(e.run)
  })

  const cron = cronOf(plan.schedule)
  const upcoming = nextRuns(cron, 1)
  const steps = plan.steps.map((s) => s.trim()).filter(Boolean)
  const automation: Automation = { prompt: promptFromSteps(plan.steps, plan.tell), agentId: plan.agentId, ...plan.picked, watch: plan.watch, commands: plan.commands }
  const emptyBox = plan.commands?.mode === 'container' && !!plan.commands.empty
  const problem = automationProblem({ prompt: steps.join('\n'), scheduleOk: upcoming.ok, watch: plan.watch, commands: plan.commands, folder: !!plan.workspace || emptyBox })
  const runsAlone = !!cron || !!plan.watch
  const input: AutomationInput & { name: string; automation: Automation } = { name: plan.name.trim() || 'New automation', automation, cron, workspace: plan.workspace }
  const snapshot = JSON.stringify(input)

  const agent = agents.find((a) => a.id === plan.agentId) ?? null
  const ref = agent?.model ?? settings?.defaultModel ?? null
  const provider = providers.find((p) => p.id === ref?.providerId)
  const modelName = provider?.models.find((m) => m.id === ref?.modelId)?.name ?? ref?.modelId ?? null
  const localModel = !!provider && isLocalUrl(provider.baseUrl)
  const labels = Object.fromEntries(items.map((i) => [i.id, i.label]))
  const named = (kind: 'mcp' | 'knowledge' | 'skills') => items.filter((i) => i.kind === kind && isOnIn(plan.picked, i)).map((i) => i.label)
  const may = mayDo({ tools: plan.picked.tools, servers: named('mcp'), knowledge: named('knowledge'), skills: named('skills'), commands: plan.commands, labels })
  const reaches = plan.picked.tools.length > 0 || plan.picked.servers.length > 0 || !!plan.watch || !!plan.commands

  const save = async (on: boolean): Promise<Workflow> => {
    const id = madeId.current
    const w = id ? await api.workflows.saveAutomation(id, { ...input, cronEnabled: on }) : await api.workflows.createAutomation({ ...input, cronEnabled: on })
    madeId.current = w.id
    onSaved(w)
    return w
  }
  const tryNow = async () => {
    setBusy('try')
    setRun(null)
    await attempt(async () => {
      const w = await save(false)
      setTried(snapshot)
      const started = await api.workflows.run(w.id)
      setRun((r) => (r?.id === started.id ? r : started))
    })
    setBusy(null)
  }
  const finish = async () => {
    setBusy('save')
    const w = await attempt(() => save(runsAlone), runsAlone ? `${input.name} is on` : `Saved ${input.name}`)
    setBusy(null)
    if (w) onClose()
  }
  const cancel = async () => {
    const id = madeId.current
    if (id) {
      if (!(await confirmAction('What it did while you tried it stays in its chat.', { title: 'Discard this automation?', confirmLabel: 'Discard', danger: true }))) return
      if (run?.status === 'running') await attempt(() => api.workflows.cancel(run.id))
      if (!(await attempt(() => api.workflows.remove(id).then(() => true)))) return
      onRemoved(id)
    }
    onClose()
  }
  cancelRef.current = () => void cancel()
  const pickFolder = async () => {
    const [dir] = await api.app.pickPaths({ directory: true, title: 'Folder the automation works in' })
    if (dir) onChange({ workspace: dir })
  }
  const setStep = (i: number, text: string) => onChange({ steps: plan.steps.map((s, n) => (n === i ? text : s)) })
  const row = (id: string) => ({ id, open: open === id, onToggle: () => setOpen(open === id ? null : id) })
  const running = run?.status === 'running'

  return (
    <div className="mx-auto grid max-w-[744px] gap-5 pb-10">
      {plan.asked && (
        <section aria-label="You asked for" className="rounded-[10px] bg-elev px-4 py-3.5">
          <p className="text-caption text-muted">You asked for</p>
          <p className="mt-0.5 text-body [overflow-wrap:anywhere]">{plan.asked}</p>
        </section>
      )}

      <section aria-label="Here’s what Cloth will do" className="grid gap-3">
        <h2 className="text-section font-semibold">Here’s what Cloth will do</h2>
        <div className="overflow-hidden rounded-[10px] border border-line bg-panel">
          <PlanRow {...row('name')} icon={Pencil} label="Name" value={plan.name}>
            <Input aria-label="Name" value={plan.name} onChange={(e) => onChange({ name: e.target.value })} maxLength={80} />
          </PlanRow>
          <PlanRow {...row('when')} icon={Clock} label="When" value={cron || !plan.watch ? scheduleSentence(cron, plan.watch) : `When ${watchWhen(plan.watch.kind)}`} problem={!upcoming.ok || (!!plan.watch && problem?.includes('page to watch')) ? problem : null}>
            <WhenEditor schedule={plan.schedule} onSchedule={(schedule) => onChange({ schedule })} ok={upcoming.ok} watch={plan.watch} onWatch={(watch) => onChange({ watch })} folder={plan.workspace} configs={settings?.mcpClients ?? []} status={status} />
          </PlanRow>
          <div className="flex items-center gap-3 border-t border-line px-4 py-2.5">
            <FolderOpen size={16} aria-hidden="true" className="shrink-0 text-muted" />
            <RowText label="Where" value={plan.workspace ?? 'No folder'} dim={!plan.workspace} problem={plan.commands && !plan.workspace && !emptyBox ? 'Choose a folder for its commands to run in.' : null} />
            {plan.workspace && (
              <Button variant="ghost" aria-label="Use no folder" className={FOCUS} onClick={() => onChange({ workspace: null })}>
                Clear
              </Button>
            )}
            <Button aria-label="Change where" className={FOCUS} onClick={() => void pickFolder()}>
              {plan.workspace ? 'Change' : 'Choose'}
            </Button>
          </div>
          {plan.steps.map((step, i) => (
            <PlanRow key={i} {...row(`step-${i}`)} icon={ListChecks} label={i ? 'Then' : 'First'} value={step.trim() || 'Say what to do'} dim={!step.trim()}>
              <div className="flex items-start gap-2">
                <Textarea rows={3} aria-label={`Step ${i + 1}`} value={step} onChange={(e) => setStep(i, e.target.value)} />
                {plan.steps.length > 1 && (
                  <IconButton
                    aria-label={`Remove step ${i + 1}`}
                    title="Remove step"
                    onClick={() => {
                      onChange({ steps: plan.steps.filter((_, n) => n !== i) })
                      setOpen(null)
                    }}
                  >
                    <Trash2 size={14} />
                  </IconButton>
                )}
              </div>
            </PlanRow>
          ))}
          <div className="border-t border-line px-3 py-1.5">
            <Button
              variant="ghost"
              className={FOCUS}
              icon={<Plus size={14} aria-hidden="true" />}
              onClick={() => {
                onChange({ steps: [...plan.steps, ''] })
                setOpen(`step-${plan.steps.length}`)
              }}
            >
              Add a step
            </Button>
          </div>
          <PlanRow {...row('tell')} icon={Bell} label="Tell me" value={plan.tell.trim() || 'When there is something to read or act on'}>
            <Textarea rows={2} aria-label="When to tell me" value={plan.tell} placeholder="Only if a test fails…" onChange={(e) => onChange({ tell: e.target.value })} />
            <p className="mt-1.5 text-caption text-dim">It answers in a chat or sends a notification.</p>
          </PlanRow>
        </div>
      </section>

      <section aria-label="While you’re away" className="grid gap-3">
        <h2 className="text-section font-semibold">While you’re away</h2>
        <div className="overflow-hidden rounded-[10px] border border-line bg-panel">
          <PlanRow {...row('may')} icon={ShieldCheck} value={may} sub="Anything else is refused: nobody is there to approve it">
            <div className="grid gap-5">
              <CommandsPicker value={plan.commands} onChange={(commands) => onChange({ commands })} folder={!!plan.workspace || emptyBox} docker={docker} />
              <AccessPicker items={items} value={plan.picked} onChange={(picked) => onChange({ picked })} folder={!!plan.workspace} commands={!!plan.commands} title="Tools, knowledge and skills" />
            </div>
          </PlanRow>
          <PlanRow
            {...row('model')}
            value={modelName ? `Uses ${modelName}${localModel ? ` on ${HERE}` : provider ? ` from ${provider.name}` : ''}${agent ? ` as ${agent.name}` : ''}` : 'No model yet'}
            sub={
              !provider ? (
                <button
                  type="button"
                  onClick={() => openSettings('defaultModel')}
                  className={clsx('inline-flex items-center gap-0.5 rounded text-crimson-text hover:underline', FOCUS)}
                >
                  Pick a default model in Settings › Models <ArrowUpRight size={12} aria-hidden="true" />
                </button>
              ) : !localModel ? `What it reads is sent to ${provider.name}` : reaches ? 'The model sends nothing out. Its tools may reach the internet' : 'Nothing is sent out'
            }
          >
            <label className="grid gap-1.5 text-ui text-muted">
              Run as
              <Select value={plan.agentId ?? ''} onChange={(e) => onChange({ agentId: e.target.value || null })} className="max-w-[320px]">
                <option value="">Cloth, with the default model</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </label>
          </PlanRow>
        </div>
      </section>

      {run && <TryResult run={run} stale={tried !== snapshot} />}
      {problem && (
        <p role="status" className="text-ui text-warn">
          {problem}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button className={FOCUS} disabled={!!problem || running || !!busy} loading={busy === 'try'} icon={<Play size={12} aria-hidden="true" />} onClick={() => void tryNow()}>
          {running ? 'Trying it…' : run ? 'Try it again' : 'Try it now'}
        </Button>
        {running && (
          <Button variant="ghost" className={FOCUS} onClick={() => void attempt(() => api.workflows.cancel(run.id))}>
            Stop
          </Button>
        )}
        <span className="flex-1" />
        <Button variant="ghost" className={FOCUS} disabled={!!busy} onClick={() => void cancel()}>
          Cancel
        </Button>
        <Button variant="primary" className={FOCUS} disabled={!!problem || !!busy} loading={busy === 'save'} onClick={() => void finish()}>
          {runsAlone ? 'Turn on' : 'Save'}
        </Button>
      </div>
    </div>
  )
}

function TryResult({ run, stale }: { run: WorkflowRun; stale: boolean }) {
  const outcome = runOutcome(run)
  const chat = outcome === 'running' ? null : runChat(run)
  const said = run.status === 'ok' && typeof run.output === 'string' ? run.output.trim() : ''
  return (
    <section aria-label="What happened when you tried it" aria-live="polite" className={clsx('grid gap-2 rounded-[10px] border bg-panel p-4', outcome === 'failed' ? 'border-danger-line' : 'border-line')}>
      <div className="flex items-center gap-2 text-ui font-semibold">
        {outcome === 'running' ? <Spinner /> : outcome === 'ok' ? <Check size={15} aria-hidden="true" className="text-ok" /> : null}
        {outcome === 'running' ? 'Trying it now' : outcome === 'ok' ? 'It worked' : 'It didn’t finish'}
        {run.finishedAt && <span className="text-caption font-normal tabular-nums text-dim">{formatDuration(run.finishedAt - run.startedAt)}</span>}
      </div>
      {outcome !== 'running' && (said ? <p className="max-h-60 overflow-y-auto text-ui whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">{said}</p> : <p className="text-ui text-muted">{runSummary(run)}</p>)}
      {!!run.files?.length && <p className="text-caption text-dim">Changed {run.files.length} {run.files.length === 1 ? 'file' : 'files'}.</p>}
      {stale && outcome !== 'running' && <p className="text-caption text-warn">You changed it since. Try it again to check.</p>}
      {chat && (
        <Button size="sm" className={clsx('justify-self-start', FOCUS)} onClick={() => openChat(chat)}>
          Open its chat
        </Button>
      )}
    </section>
  )
}

function RowText({ label, value, sub, dim, problem }: { label?: string; value: string; sub?: ReactNode; dim?: boolean; problem?: string | null }) {
  return (
    <div className="min-w-0 flex-1">
      {label && <div className="text-caption text-muted">{label}</div>}
      <div className={clsx('text-ui font-medium [overflow-wrap:anywhere]', dim && 'text-muted')}>{value}</div>
      {sub && <div className="mt-0.5 text-caption text-muted">{sub}</div>}
      {problem && <div className="mt-0.5 text-caption text-warn">{problem}</div>}
    </div>
  )
}

function PlanRow({ id, icon: Icon, label, value, sub, dim, problem, open, onToggle, children }: { id: string; icon?: typeof Clock; label?: string; value: string; sub?: ReactNode; dim?: boolean; problem?: string | null; open: boolean; onToggle(): void; children: ReactNode }) {
  return (
    <div className="border-line not-first:border-t">
      <div className="flex items-center gap-3 px-4 py-2.5">
        {Icon && <Icon size={16} aria-hidden="true" className="shrink-0 text-muted" />}
        <RowText label={label} value={value} sub={sub} dim={dim} problem={problem} />
        <Button aria-expanded={open} aria-controls={`plan-${id}`} aria-label={`${open ? 'Close' : 'Change'}: ${label ?? value}`} className={FOCUS} onClick={onToggle}>
          {open ? 'Done' : 'Change'}
        </Button>
      </div>
      {open && (
        <div id={`plan-${id}`} className="border-t border-line bg-bg/40 p-4">
          {children}
        </div>
      )}
    </div>
  )
}
