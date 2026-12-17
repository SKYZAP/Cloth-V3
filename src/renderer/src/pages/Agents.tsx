import { useEffect, useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowCounterClockwise, Books, Brain, Notebook, CaretRight, ChatCircleDots, Copy, Cpu, FileText, LockSimple, MagnifyingGlass, PlugsConnected, Plus, ShieldCheck, Sparkle, Trash, UsersThree, Wrench } from '@phosphor-icons/react'
import { AGENT_TEMPLATES, type Agent, type AgentActivity, type AgentInput, type AgentSetup, type ChatSetup, type McpClientStatus, type ModelRef } from '@shared/types'
import { EFFORT_OPTIONS, effortLabel, normalizeEffortOrNull, type Effort } from '@shared/effort'
import { ACCESS_LEVELS, accessCaps, accessLabel, accessOf } from '@shared/access'
import { parseMemory } from '@shared/memory'
import { api, useEvent } from '@/lib/api'
import { hasCache, useCachedState } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Modal, Spinner, Textarea, confirmAction } from '@/components/ui'
import { LibraryHeader } from '@/components/LibraryHeader'
import { Inspector, InspectorHead, refocus } from '@/components/Inspector'
import { AgentFace } from '@/components/AgentFace'
import { randomLook } from '@shared/agent-look'
import { ModelPicker } from '@/components/ModelPicker'
import { FOCUS } from './automation/AutomationDetail'
import { Segmented } from './chat/StatusLine'
import { KnowledgeView, ServersView, SkillsView, ToolsView, k, useCapabilities } from './chat/Setup'
import { Tile } from './agents/Tile'
import { useTeamLive, type Live } from './agents/Orbit'
import { CompareTable, WeekStrip, alwaysSkills } from './agents/Compare'
import { SquadsModal } from './agents/Squads'
import { AgentHistory } from './agents/History'

export { initials } from './agents/Tile'

type Activity = Record<string, AgentActivity>

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const NO_WEEK = [0, 0, 0, 0, 0, 0, 0]

/**
 * The team, in the card layout of the other pages: Cloth in the middle of its team (who is working, and the work
 * travelling out and back), every agent as a card with its own face, and the team side by side. An agent opens in
 * the inspector.
 */
export function AgentsPage() {
  const [agents, setAgents] = useCachedState<Agent[]>('agents:list', [])
  const [activity, setActivity] = useCachedState<Activity>('agents:activity', {})
  const [chatsUsing, setChatsUsing] = useCachedState<Record<string, number>>('agents:chatsUsing', {})
  const [loaded, setLoaded] = useState(() => hasCache('agents:list'))
  const [selected, setSelected] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [creating, setCreating] = useState(false)
  const [comparing, setComparing] = useState(false)
  const [squadsOpen, setSquadsOpen] = useState(false)

  const load = async () => {
    const [list, act, chats] = await Promise.all([api.agents.list(), api.agents.activity().catch(() => ({})), api.chat.list().catch(() => [])])
    setAgents(list)
    setActivity(act)
    const using: Record<string, number> = {}
    for (const c of chats) if (c.agentId) using[c.agentId] = (using[c.agentId] ?? 0) + 1
    setChatsUsing(using)
    setLoaded(true)
  }
  useEffect(() => {
    void load()
  }, [])
  // A finished job changes this week's counts; a started one only changes who is working.
  useEvent('agents', (e) => (e.type === 'changed' || (e.type === 'job' && e.state !== 'start')) && void load())
  const team = useTeamLive(activity)

  const q = filter.trim().toLowerCase()
  const match = (a: Agent) => !q || a.name.toLowerCase().includes(q) || a.purpose.toLowerCase().includes(q)
  const shown = agents.filter(match)
  const current = agents.find((a) => a.id === selected) ?? null
  const close = () => {
    const key = selected
    setSelected(null)
    refocus(key && `agent-${key}`)
  }

  const week = Object.values(activity)
  const jobs = week.reduce((n, a) => n + (a.jobs ?? 0), 0)
  const failed = week.reduce((n, a) => n + (a.failed ?? 0), 0)
  const working = agents.filter((a) => team.live[a.id]?.state === 'working').length

  return (
    <div className="relative flex h-full flex-col bg-bg">
      <LibraryHeader
        page="agents"
        count={loaded ? agents.length : null}
        actions={
          <>
            <Button size="sm" className={FOCUS} icon={<UsersThree size={13} aria-hidden="true" />} aria-haspopup="dialog" onClick={() => setSquadsOpen(true)}>
              Squads
            </Button>
            <Button size="sm" variant="primary" className={FOCUS} icon={<Plus size={13} aria-hidden="true" />} onClick={() => setCreating(true)}>
              New agent
            </Button>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 mobile:px-3 mobile:py-4">
        <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <section aria-label="Team overview" className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <div className="flex flex-wrap items-center gap-2 text-ui text-muted">
            <span className="tabular-nums font-medium text-fg">{plural(agents.length, 'agent')}</span>
            {loaded && (
              <>
                <span className="text-dim">·</span>
                <span className="tabular-nums">{working ? `${working} working now` : 'None running'}</span>
                <span className="text-dim">·</span>
                <span className="tabular-nums">
                  {plural(jobs, 'job')} this week{failed ? `, ${failed} failed` : ''}
                </span>
              </>
            )}
            <span className="hidden text-caption text-dim lg:inline">· Mention with @ in any thread</span>
          </div>
          <div className="flex items-center gap-2">
            {agents.length > 3 && (
              <div className="relative w-56 max-w-full">
                <MagnifyingGlass size={13} className="pointer-events-none absolute left-2.5 top-2.5 text-dim" aria-hidden="true" />
                <Input className="h-8 pl-7" placeholder="Filter agents…" aria-label="Filter agents" value={filter} onChange={(e) => setFilter(e.target.value)} />
              </div>
            )}
            {agents.length > 0 && (
              <Button size="sm" variant="outline" className={FOCUS} aria-expanded={comparing} aria-controls="agents-compare" onClick={() => setComparing(!comparing)}>
                {comparing ? 'Hide compare' : 'Compare'}
              </Button>
            )}
          </div>
        </section>

        <section aria-label="Agents directory" className="min-w-0">
          {shown.length > 0 ? (
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
              {shown.map((a) => (
                <AgentRow key={a.id} agent={a} activity={activity[a.id]} live={team.live[a.id]} chats={chatsUsing[a.id] ?? 0} selected={a.id === selected} onOpen={() => setSelected(a.id)} />
              ))}
            </ul>
          ) : q ? (
            <p className="py-8 text-center text-ui text-dim">No agent matches “{filter.trim()}”.</p>
          ) : null}
        </section>

        {comparing && agents.length > 0 && (
          <div id="agents-compare">
            <CompareTable agents={agents} activity={activity} selected={selected} onOpen={setSelected} />
          </div>
        )}
        </div>
      </div>

      <SquadsModal open={squadsOpen} onClose={() => setSquadsOpen(false)} agents={agents} onOpenAgent={setSelected} />

      <Inspector open={!!current} label={current?.name ?? 'Agent'} onClose={close} width={820}>
        <InspectorHead title={current?.builtin ? 'Built-in agent' : 'Agent'} onClose={close} />
        <div className="@container min-h-0 flex-1 overflow-y-auto">
          {current && (
            <AgentDetail
              key={current.id}
              agent={current}
              activity={activity[current.id]}
              live={team.live[current.id]}
              chats={chatsUsing[current.id] ?? 0}
              onSaved={(a) => setAgents((list) => list.map((x) => (x.id === a.id ? a : x)))}
              onRemoved={() => {
                setSelected(null)
                void load()
              }}
              onDuplicated={(a) => void load().then(() => setSelected(a.id))}
            />
          )}
        </div>
      </Inspector>

      <NewAgentDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(a) => {
          setCreating(false)
          void load().then(() => setSelected(a.id))
        }}
      />
    </div>
  )
}

/** What an agent is up to in a few words: working, just finished, or how much it's used. */
function status(activity: AgentActivity | undefined, live: Live | undefined): { text: string; tone?: string } {
  if (live?.state === 'working') return { text: live.text ? `Working: ${live.text}` : 'Working', tone: 'text-info' }
  if (live?.state === 'done') return { text: 'Done just now', tone: 'text-ok' }
  if (live?.state === 'failed') return { text: 'Failed just now', tone: 'text-danger-hi' }
  return { text: activity?.jobs ? `${plural(activity.jobs, 'job')} this week${activity.failed ? `, ${activity.failed} failed` : ''}` : 'Not used yet' }
}

const DOT: Record<string, string> = { 'text-info': 'bg-info', 'text-ok': 'bg-ok', 'text-danger-hi': 'bg-danger' }

/** Calm flat hairlined row for the Agents directory. */
function AgentRow({ agent: a, activity, live, chats, selected, onOpen }: { agent: Agent; activity?: AgentActivity; live?: Live; chats: number; selected: boolean; onOpen(): void }) {
  const s = status(activity, live)
  const level = accessOf(a)
  return (
    <li>
      <button
        type="button"
        data-focus-key={`agent-${a.id}`}
        onClick={onOpen}
        aria-haspopup="dialog"
        aria-current={selected ? 'true' : undefined}
        className={clsx(
          'flex w-full items-center gap-3.5 px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line',
          selected ? 'bg-elev-2' : 'hover:bg-elev/60'
        )}
      >
        <AgentFace agent={a} size={32} mood={live?.state === 'working' ? 'working' : live?.state === 'failed' ? 'failed' : 'idle'} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-ui font-medium text-fg">{a.name}</span>
            {a.builtin && <span className="rounded border border-line bg-bg px-1.5 py-px text-micro text-dim">Built-in</span>}
            <span className={clsx('text-micro', ACCESS_TONE[level])}>{accessLabel(level)}</span>
          </div>
          <p className="mt-0.5 truncate text-caption text-dim">{a.purpose || 'No purpose given yet.'}</p>
        </div>
        <div className="hidden shrink-0 items-center gap-4 text-caption sm:flex">
          <span className={clsx('inline-flex items-center gap-1.5 tabular-nums', s.tone ?? 'text-muted')}>
            <span aria-hidden="true" className={clsx('h-1.5 w-1.5 rounded-full', (s.tone && DOT[s.tone]) ?? 'bg-line-strong')} />
            <span>{s.text}</span>
          </span>
          {chats > 0 && <span className="tabular-nums text-dim">{plural(chats, 'thread')}</span>}
        </div>
        <CaretRight size={14} className="shrink-0 text-dim" aria-hidden="true" />
      </button>
    </li>
  )
}

// ─── One agent ───────────────────────────────────────────────────────────────

const EFFORT: { value: Effort | 'chat'; label: string }[] = [...EFFORT_OPTIONS, { value: 'chat', label: 'As chat' }]
const ACCESS_TONE = { reader: 'text-info', writer: 'text-warn', operator: 'text-danger-hi' } as const
type Open = 'instructions' | 'memory' | 'skills' | 'servers' | 'tools' | 'knowledge' | null

function AgentDetail({
  agent,
  activity,
  live,
  chats,
  onSaved,
  onRemoved,
  onDuplicated
}: {
  agent: Agent
  activity?: AgentActivity
  live?: Live
  chats: number
  onSaved(a: Agent): void
  onRemoved(): void
  onDuplicated(a: Agent): void
}) {
  const [name, setName] = useState(agent.name)
  const [purpose, setPurpose] = useState(agent.purpose)
  const [instructions, setInstructions] = useState(agent.instructions)
  const [setup, setSetup] = useState<ChatSetup | null>(null)
  const [servers, setServers] = useState<McpClientStatus[]>([])
  const [open, setOpen] = useState<Open>(null)
  const setPage = useApp((s) => s.setPage)
  const tiers = useApp((s) => s.settings?.agentTiers) ?? []
  // Agents set to a tier before Access and Reasoning: it shows as their own level until they are changed here.
  const tier = agent.tier ? (tiers.find((t) => t.id === agent.tier) ?? null) : null
  // Researcher and Code reviewer are Readers by design.
  const fixedRead = agent.builtin === 'researcher' || agent.builtin === 'reviewer' || agent.builtin === 'merger'
  const settingsLoaded = useApp((s) => !!s.settings)
  useEffect(() => {
    if (!settingsLoaded) void useApp.getState().loadSettings()
  }, [settingsLoaded])
  useEffect(() => setName(agent.name), [agent.name])
  useEffect(() => setPurpose(agent.purpose), [agent.purpose])
  useEffect(() => setInstructions(agent.instructions), [agent.instructions])

  const loadSetup = () => {
    void api.agents.setup(agent.id).then(setSetup, () => undefined)
    void api.mcp.clients().then(setServers, () => undefined)
  }
  useEffect(loadSetup, [agent.id, agent.updatedAt]) // eslint-disable-line react-hooks/exhaustive-deps
  useEvent('mcpClients', loadSetup)

  const save = async (patch: AgentInput) => {
    const a = await attempt(() => api.agents.update(agent.id, patch))
    if (a) onSaved(a)
  }
  const update = (p: Partial<AgentSetup>) => save(p)
  const m = useCapabilities(agent, update, setup)

  const useInChat = async () => {
    const s = await attempt(async () => {
      const chat = await api.chat.create({})
      return api.chat.useAgent(chat.id, agent.id)
    })
    if (!s) return
    try {
      localStorage.setItem('cloth.chat', s.id)
    } catch {
      /* storage unavailable */
    }
    setPage('chat')
  }
  const duplicate = async () => {
    const a = await attempt(() => api.agents.duplicate(agent.id))
    if (a) onDuplicated(a)
  }
  const remove = async () => {
    if (!(await confirmAction(`Chats set up from ${agent.name} keep their setup.`, { title: `Delete ${agent.name}?`, confirmLabel: 'Delete', danger: true }))) return
    if (await attempt(() => api.agents.remove(agent.id).then(() => true))) onRemoved()
  }

  const level = accessOf(agent)
  const effort = normalizeEffortOrNull(agent.thinking ?? tier?.thinking)
  const always = alwaysSkills(agent)
  const serversOn = m.external.filter((t) => m.isOn(t.name)).length
  const builtinOn = m.builtin.filter((t) => m.isOn(t.name)).length
  const used = [chats ? plural(chats, 'chat') : '', activity?.jobs ? `${plural(activity.jobs, 'job')} this week${activity.failed ? `, ${activity.failed} failed` : ''}` : ''].filter(Boolean).join(' · ') || 'Not used yet'
  const instructionLine = instructions.trim().split('\n').find((l) => l.trim())?.trim() ?? ''

  return (
    <div className="mx-auto max-w-[760px] px-8 pb-16 pt-[22px] @max-[620px]:px-4 mobile:px-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void save({ look: randomLook() })}
          title="New face"
          aria-label={`Give ${agent.name} a new face`}
          className={clsx('rounded-[16px]', FOCUS)}
        >
          <Tile agent={agent} size="xl" mood={live?.state === 'working' ? 'working' : 'idle'} />
        </button>
        <div className="min-w-[180px] flex-1">
          {agent.builtin ? (
            <h1 className="truncate text-title font-semibold">{agent.name}</h1>
          ) : (
            <input
              aria-label="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => (name.trim() && name !== agent.name ? void save({ name }) : setName(agent.name))}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              spellCheck={false}
              className="w-full truncate border-b border-transparent bg-transparent py-0.5 text-title font-semibold outline-none hover:border-line-strong focus:border-crimson-line focus-visible:outline-none"
            />
          )}
          <p className="text-ui text-dim">
            {agent.builtin ? 'Built in · ' : ''}
            <span className={ACCESS_TONE[level]}>{accessLabel(level)}</span> · {effort ? `${effortLabel(effort)} reasoning` : 'Chat’s reasoning'}
          </p>
        </div>
        <Button className={FOCUS} icon={<ChatCircleDots size={14} aria-hidden="true" />} onClick={() => void useInChat()}>
          New chat with it
        </Button>
      </div>

      {live?.state === 'working' && (
        <div role="status" className="mt-4 flex items-center gap-2.5 rounded-[12px] border border-crimson-line bg-crimson-soft/40 px-3.5 py-2.5 text-ui">
          <span aria-hidden="true" className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-info motion-reduce:animate-none" />
          <span className="min-w-0 flex-1 truncate" title={live.text}>
            {live.text ? `Working: ${live.text}` : 'Working on a job'}
          </span>
        </div>
      )}

      <Section title="What it does">
        <Textarea
          rows={2}
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          onBlur={() => purpose !== agent.purpose && void save({ purpose })}
          aria-label="What it does"
          placeholder="Reviews and fixes interfaces against the project's design system."
        />
        <p className="mt-1.5 text-caption text-dim">Cloth reads this to decide which jobs to hand it.</p>
      </Section>

      <Section title="How it works">
        <div className="overflow-hidden rounded-[12px] border border-line">
          <FixedRow icon={LockSimple} label="Access">
            <div className="w-[300px] max-w-full">
              <Segmented size="sm" label="Access" value={level} onChange={(v) => void save(accessCaps(v))} disabled={fixedRead ? ['writer', 'operator'] : []} options={ACCESS_LEVELS.map((l) => ({ value: l.value, label: l.label }))} />
            </div>
          </FixedRow>
          <FixedRow icon={Brain} label="Reasoning">
            <div className="w-[440px] max-w-full">
              <Segmented size="sm" label="Reasoning" value={effort ?? 'chat'} onChange={(v) => void save({ thinking: v === 'chat' ? null : v, tier: null, ...(tier?.model && !agent.model ? { model: tier.model } : {}) })} options={EFFORT} />
            </div>
          </FixedRow>
          <FixedRow icon={Cpu} label="Model">
            <div className="w-[320px] max-w-full">
              <ModelPicker value={agent.model ?? tier?.model ?? null} onChange={(model) => void save({ model, tier: null, ...(tier && agent.thinking === null ? { thinking: tier.thinking } : {}) })} allowNone noneLabel="The chat's model" />
            </div>
          </FixedRow>
          {!agent.builtin && (
            <FixedRow icon={ShieldCheck} label="Approvals">
              <div className="w-[300px] max-w-full">
                <Segmented
                  size="sm"
                  label="Approvals"
                  value={agent.autoApprove}
                  onChange={(autoApprove) => void save({ autoApprove })}
                  options={[
                    { value: 'none', label: 'Ask first' },
                    { value: 'edits', label: 'Allow edits' },
                    { value: 'all', label: 'Allow all' }
                  ]}
                />
              </div>
            </FixedRow>
          )}
          <UseRow id="instructions" icon={FileText} label="Instructions" open={open} setOpen={setOpen} action="Edit" value={<span className="truncate text-ui text-muted">{instructionLine || 'None yet'}</span>}>
            <InstructionsEditor agent={agent} value={instructions} onChange={setInstructions} onSave={(text) => void save({ instructions: text })} />
          </UseRow>
          <UseRow id="memory" icon={Notebook} label="Memory" open={open} setOpen={setOpen} value={<span className={clsx('text-ui', agent.memory ? 'text-muted' : 'text-dim')}>{agent.memory ? 'Keeps notes across chats' : 'Off'}</span>}>
            <MemoryEditor agent={agent} onToggle={(memory) => void save({ memory })} />
          </UseRow>
        </div>
        <p className="mt-2 text-caption text-dim">
          {fixedRead ? 'Built in as a Reader: it never changes anything.' : `${ACCESS_LEVELS.find((l) => l.value === level)!.sub}.`} The chat it works for can only lower this: in Plan mode it is a Reader.
        </p>
      </Section>

      <Section title="What it can use" hint={setup ? `about ${k(m.total)} tokens per request` : undefined}>
        <div className="overflow-hidden rounded-[12px] border border-line">
          <UseRow
            id="skills"
            icon={Sparkle}
            label="Skills"
            open={open}
            setOpen={setOpen}
            value={
              <>
                {always.slice(0, 3).map((s) => (
                  <Tag key={s} tone="skill">
                    {s}
                  </Tag>
                ))}
                {always.length > 3 && <span className="text-ui text-muted">+{always.length - 3} more</span>}
                {!always.length && <span className={clsx('text-ui', m.skillsOn.length ? 'text-muted' : 'text-dim')}>{m.skillsOn.length ? plural(m.skillsOn.length, 'skill') : 'None'}</span>}
              </>
            }
          >
            <SkillsView target={agent} update={update} m={m} />
          </UseRow>
          <UseRow id="tools" icon={Wrench} label="Built-in tools" open={open} setOpen={setOpen} value={<span className="text-ui text-muted">{builtinOn ? plural(builtinOn, 'tool') : 'None'}</span>}>
            <ToolsView target={agent} update={update} m={m} />
          </UseRow>
          <UseRow id="servers" icon={PlugsConnected} label="Servers" open={open} setOpen={setOpen} value={<span className={clsx('text-ui', serversOn ? 'text-muted' : 'text-dim')}>{m.configs.length ? (serversOn ? `${plural(serversOn, 'tool')} from your servers` : 'No server tools') : 'No servers set up'}</span>}>
            <ServersView target={agent} update={update} m={m} status={servers} />
          </UseRow>
          <UseRow id="knowledge" icon={Books} label="Knowledge" open={open} setOpen={setOpen} value={<span className={clsx('text-ui', m.selected.length ? 'text-muted' : 'text-dim')}>{m.selected.length ? plural(m.selected.length, 'collection') : 'None'}</span>}>
            <KnowledgeView target={agent} update={update} total={m.parts.knowledge} />
          </UseRow>
        </div>
      </Section>

      <Section title="This week" hint={used}>
        <div className="rounded-[12px] border border-line px-3.5 py-3">
          <WeekStrip days={activity?.days ?? NO_WEEK} max={Math.max(1, ...(activity?.days ?? [0]))} />
          <div className="mt-2 flex justify-between gap-3 text-caption text-dim">
            <span>{agent.model ? agent.model.modelId : "Runs on the chat's model"}</span>
            <span>{activity?.lastAt ? `Last job ${new Date(activity.lastAt).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : 'No jobs yet'}</span>
          </div>
        </div>
      </Section>

      <Section title="History" hint="Every change, here, from a chat or from an app through Cloth's MCP server">
        <AgentHistory agent={agent} onRolledBack={onSaved} />
      </Section>

      <div className="mt-[30px] flex flex-wrap items-center gap-2.5 border-t border-line pt-4 text-caption text-dim">
        <FooterButton icon={Copy} onClick={() => void duplicate()}>
          Duplicate
        </FooterButton>
        {!agent.builtin && (
          <>
            <span aria-hidden="true">·</span>
            <FooterButton danger icon={Trash} onClick={() => void remove()}>
              Delete agent…
            </FooterButton>
          </>
        )}
      </div>
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-[26px]">
      <h2 className="mb-2 flex items-baseline gap-2 text-ui font-semibold">
        {title}
        {hint && <small className="truncate text-caption font-normal tabular-nums text-dim">{hint}</small>}
      </h2>
      {children}
    </section>
  )
}

function RowTile({ icon: Icon }: { icon: typeof Wrench }) {
  return (
    <span aria-hidden="true" className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-elev-2 text-muted">
      <Icon size={14} />
    </span>
  )
}

/** A row whose control sits in the row itself. */
function FixedRow({ icon, label, children }: { icon: typeof Wrench; label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[28px_120px_minmax(0,1fr)] items-center gap-2.5 border-line px-3.5 py-2 @max-[620px]:grid-cols-[28px_minmax(0,1fr)] mobile:grid-cols-[28px_minmax(0,1fr)] [&+*]:border-t">
      <RowTile icon={icon} />
      <span className="text-ui text-muted @max-[620px]:sr-only mobile:sr-only">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** A row showing what's set, with Change (or Edit) opening its editor below; one at a time. */
/** Memory on or off, and the notes the agent kept, which you can correct or clear. */
/** Unsaved memory edits by agent, kept while the app runs so switching agents or closing the row loses nothing. */
const memoryDrafts = new Map<string, string>()

function MemoryEditor({ agent, onToggle }: { agent: Agent; onToggle(on: boolean): void }) {
  const [text, setText] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  const [restored, setRestored] = useState(false)
  useEffect(() => {
    let live = true
    setText(null)
    setFailed(null)
    void api.agents.memory(agent.id).then(
      (t) => {
        if (!live) return
        const draft = memoryDrafts.get(agent.id)
        setSaved(t)
        setText(draft ?? t)
        setRestored(draft !== undefined && draft.trim() !== t.trim())
      },
      (err) => live && setFailed(err instanceof Error ? err.message : String(err))
    )
    return () => {
      live = false
    }
  }, [agent.id])
  const dirty = text !== null && text.trim() !== saved.trim()
  const edit = (t: string) => {
    setText(t)
    if (t.trim() === saved.trim()) memoryDrafts.delete(agent.id)
    else memoryDrafts.set(agent.id, t)
  }
  const keep = (t: string) => {
    memoryDrafts.delete(agent.id)
    setText(t)
    setSaved(t)
    setRestored(false)
  }
  const [asText, setAsText] = useState(false)
  const notes = useMemo(() => parseMemory(saved), [saved])
  const titles = useChatTitles(notes.some((n) => n.chatId))
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)
  const fresh = notes.filter((n) => n.date && n.date >= weekAgo).length
  const forget = async (line: string) => {
    const next = saved.split(/\r?\n/).filter((l) => l !== line).join('\n')
    const t = await attempt(() => api.agents.setMemory(agent.id, next))
    if (t !== null && t !== undefined) keep(t)
  }
  const editing = asText || dirty
  return (
    <div className="grid gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-[220px] max-w-full">
          <Segmented size="sm" label="Memory" value={agent.memory ? 'on' : 'off'} onChange={(v) => onToggle(v === 'on')} options={[{ value: 'off', label: 'Off' }, { value: 'on', label: 'Keep notes' }]} />
        </div>
        <span className="flex-1" />
        {text !== null && !failed && (
          <Button size="sm" variant="outline" aria-pressed={editing} disabled={dirty} onClick={() => setAsText(!asText)}>{editing ? 'Show as list' : 'Edit as text'}</Button>
        )}
      </div>
      <p className="text-caption text-dim">
        {agent.memory ? `Read at the start of every job, in any chat or board.${fresh ? ` Learned ${fresh} ${fresh === 1 ? 'note' : 'notes'} this week.` : ''}` : `Off: ${agent.name} keeps no new notes and doesn’t read these.`}
      </p>
      {failed ? (
        <p role="alert" className="text-caption text-danger-hi">Couldn’t read {agent.name}’s notes: {failed}. Close this row and open it again to retry.</p>
      ) : text === null ? (
        <Spinner />
      ) : editing ? (
        <>
          {restored && dirty && <p className="text-caption text-warn">Your unsaved changes are back. Save them, or Discard to go back to the saved notes.</p>}
          <Textarea aria-label={`${agent.name}'s memory`} value={text} onChange={(e) => edit(e.target.value)} rows={6} placeholder="No notes yet. One note a line." className="font-mono text-caption" />
          <div className="flex gap-2">
            <Button size="sm" variant="primary" disabled={!dirty} onClick={async () => { const t = await attempt(() => api.agents.setMemory(agent.id, text)); if (t !== null && t !== undefined) { keep(t); setAsText(false) } }}>
              Save notes
            </Button>
            {dirty && <Button size="sm" variant="ghost" onClick={() => keep(saved)}>Discard changes</Button>}
            <Button size="sm" variant="ghost" disabled={!text.trim()} onClick={async () => { if (await confirmAction(`${agent.name} forgets every note it kept.`, { title: 'Clear memory?', confirmLabel: 'Clear', danger: true })) { await attempt(() => api.agents.setMemory(agent.id, '')); keep('') } }}>
              Clear
            </Button>
          </div>
        </>
      ) : notes.length === 0 ? (
        <p className="rounded-[10px] border border-dashed border-line px-3 py-4 text-center text-caption text-dim">No notes yet. {agent.name} adds them with its remember tool, or write some with Edit as text.</p>
      ) : (
        <div className="overflow-x-auto rounded-[12px] border border-line bg-card">
          <table className="w-full min-w-[440px] border-collapse text-ui">
            <caption className="sr-only">{agent.name}’s notes and where each was learned</caption>
            <thead>
              <tr className="text-left text-micro text-dim">
                <th scope="col" className="px-3 py-2 font-medium">Note</th>
                <th scope="col" className="w-[34%] px-3 py-2 font-medium">Learned from</th>
                <th scope="col" className="w-px px-2 py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {[...notes].reverse().map((n) => (
                <tr key={n.line} className="border-t border-line/70 align-top">
                  <td className="px-3 py-2.5 [overflow-wrap:anywhere]">
                    {n.text}
                    {n.date && n.date >= weekAgo && <span className="ml-1.5 inline-block rounded-full border border-info/40 px-1.5 align-[1px] text-micro font-semibold text-info">New</span>}
                  </td>
                  <td className="px-3 py-2.5 text-caption text-dim">
                    {n.chatId ? (
                      titles.has(n.chatId) ? (
                        <button type="button" onClick={() => openChat(n.chatId!)} className={clsx('text-left text-crimson-hi hover:underline', FOCUS)}>{titles.get(n.chatId) || 'A chat'}</button>
                      ) : (
                        'A chat since deleted'
                      )
                    ) : n.date ? (
                      'A job'
                    ) : (
                      'Written by hand'
                    )}
                    {n.date && <span className="tabular-nums">, {new Date(`${n.date}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>}
                  </td>
                  <td className="px-2 py-1.5">
                    <Button size="sm" variant="ghost" aria-label={`Forget: ${n.text}`} onClick={() => void forget(n.line)}>Forget</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!editing && notes.length > 0 && <p className="text-caption text-dim">Forget a note and {agent.name} won’t use it again.</p>}
    </div>
  )
}

/** Chat titles by id, loaded when some note came from a chat. */
function useChatTitles(want: boolean): Map<string, string> {
  const [titles, setTitles] = useState<Map<string, string>>(new Map())
  useEffect(() => {
    if (!want) return
    void api.chat.list().then((list) => setTitles(new Map(list.map((c) => [c.id, c.title]))), () => undefined)
  }, [want])
  return titles
}

/** Opens a chat on the Chat page. */
function openChat(id: string): void {
  try {
    localStorage.setItem('cloth.chat', id)
  } catch {
    /* storage unavailable */
  }
  useApp.getState().setPage('chat')
}

function UseRow({ id, icon, label, value, open, setOpen, action = 'Change', children }: { id: Exclude<Open, null>; icon: typeof Wrench; label: string; value: ReactNode; open: Open; setOpen(o: Open): void; action?: string; children: ReactNode }) {
  const expanded = open === id
  const panel = `agent-${id}`
  return (
    <div className="border-line [&+*]:border-t">
      <div className="grid grid-cols-[28px_120px_minmax(0,1fr)_auto] items-center gap-2.5 px-3.5 py-2 @max-[620px]:grid-cols-[28px_minmax(0,1fr)_auto] mobile:grid-cols-[28px_minmax(0,1fr)_auto]">
        <RowTile icon={icon} />
        <span className="text-ui text-muted @max-[620px]:sr-only mobile:sr-only">{label}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-[5px]">{value}</span>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panel}
          aria-label={`${expanded ? 'Close' : action} ${label.toLowerCase()}`}
          onClick={() => setOpen(expanded ? null : id)}
          className={clsx('h-8 rounded px-2 text-caption', expanded ? 'text-fg' : 'text-dim hover:text-fg', FOCUS)}
        >
          {expanded ? 'Done' : action}
        </button>
      </div>
      {expanded && (
        <div id={panel} className="border-t border-line bg-panel/60 p-3">
          {children}
        </div>
      )}
    </div>
  )
}

function Tag({ tone, children }: { tone?: 'skill'; children: ReactNode }) {
  return (
    <span translate="no" className={clsx('max-w-full truncate rounded-md border px-[7px] py-px text-caption', tone === 'skill' ? 'border-skill/30 text-skill' : 'border-line')}>
      {children}
    </span>
  )
}

function FooterButton({ danger, icon: Icon, onClick, children }: { danger?: boolean; icon: typeof Wrench; onClick(): void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={clsx('inline-flex h-8 items-center gap-1.5 rounded px-1 text-ui text-dim', danger ? 'hover:text-danger-hi' : 'hover:text-fg', FOCUS)}>
      <Icon size={13} aria-hidden="true" />
      {children}
    </button>
  )
}

/** The agent's instructions, with a way to have AI apply a change to them. */
function InstructionsEditor({ agent, value, onChange, onSave }: { agent: Agent; value: string; onChange(v: string): void; onSave(v: string): void }) {
  const settings = useApp((s) => s.settings)
  const [asking, setAsking] = useState(false)
  const [request, setRequest] = useState('')
  const [busy, setBusy] = useState(false)
  const [previous, setPrevious] = useState<string | null>(null)
  const model = agent.model ?? settings?.defaultModel ?? null
  const rewrite = async () => {
    setBusy(true)
    const next = await attempt(() => api.agents.rewrite(value, request, model))
    setBusy(false)
    if (next === undefined || next === null) return
    setPrevious(value)
    onChange(next)
    onSave(next)
    setAsking(false)
    setRequest('')
  }
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-caption text-dim">What it should do first, how to work, what to check before finishing, and what never to do.</span>
        {previous !== null && (
          <Button size="sm" variant="ghost" icon={<ArrowCounterClockwise size={13} />} onClick={() => (onChange(previous), onSave(previous), setPrevious(null))}>
            Undo rewrite
          </Button>
        )}
        <Button size="sm" variant="ghost" icon={<Sparkle size={13} />} onClick={() => setAsking(!asking)} aria-expanded={asking}>
          Rewrite with AI
        </Button>
      </div>
      {asking && (
        <div className="flex gap-2 rounded-[10px] border border-line bg-panel p-2">
          <Input
            autoFocus
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && request.trim() && !busy && void rewrite()}
            placeholder="Be stricter about mobile layouts"
            aria-label="What should change"
          />
          <Button variant="primary" loading={busy} disabled={!request.trim() || !model} onClick={() => void rewrite()}>
            Rewrite
          </Button>
        </div>
      )}
      <Textarea value={value} onChange={(e) => onChange(e.target.value)} onBlur={() => value !== agent.instructions && onSave(value)} rows={12} aria-label="Instructions" />
    </div>
  )
}

/** Describe → check the drafted name and purpose → Generate writes the agent and opens it. */
function NewAgentDialog({ open, onClose, onCreated }: { open: boolean; onClose(): void; onCreated(a: Agent): void }) {
  const settings = useApp((s) => s.settings)
  const [description, setDescription] = useState('')
  const [model, setModel] = useState<ModelRef | null>(null)
  const [draft, setDraft] = useState<{ name: string; purpose: string } | null>(null)
  const [busy, setBusy] = useState<'draft' | 'generate' | null>(null)
  const [look, setLook] = useState(randomLook)
  useEffect(() => {
    if (open) {
      setDescription('')
      setDraft(null)
      setLook(randomLook())
      setModel(settings?.defaultModel ?? null)
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const step = useMemo(() => (draft ? 2 : 1), [draft])

  const makeDraft = async () => {
    setBusy('draft')
    const d = await attempt(() => api.agents.draft(description, model))
    setBusy(null)
    if (d) setDraft(d)
  }
  const generate = async () => {
    if (!draft) return
    setBusy('generate')
    const a = await attempt(() => api.agents.generate({ description, name: draft.name, purpose: draft.purpose, model, look }))
    setBusy(null)
    if (a) onCreated(a)
  }
  const fromTemplate = async (template: string | undefined) => {
    const a = await attempt(() => api.agents.create(template ? { template } : {}))
    if (a) onCreated(a)
  }

  return (
    <Modal open={open} onClose={onClose} title="New agent" width={860}>
      <ol className="mb-4 flex items-center gap-2 text-caption text-dim" aria-label="Steps">
        {['Describe', 'Check the draft', 'Edit'].map((s, i) => (
          <li key={s} className={clsx('flex items-center gap-2', i + 1 === step && 'text-fg')} aria-current={i + 1 === step ? 'step' : undefined}>
            {i > 0 && <CaretRight size={10} aria-hidden="true" />}
            {i + 1}. {s}
          </li>
        ))}
      </ol>
      <div className="grid grid-cols-2 gap-5 mobile:grid-cols-1">
        <div className="grid content-start gap-3">
          <label htmlFor="agent-description" className="text-caption font-medium text-muted">
            What should this agent do?
          </label>
          <Textarea
            id="agent-description"
            autoFocus
            rows={6}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Check my web pages for design problems against the project's design system and fix them. It should look at the page in a real browser on phone and desktop, in both themes, before saying it's done."
          />
          <div className="grid gap-1">
            <span className="text-caption text-dim">Write with</span>
            <ModelPicker value={model} onChange={(m) => setModel(m)} />
          </div>
          <div className="flex justify-end">
            <Button variant={draft ? 'secondary' : 'primary'} icon={<Sparkle size={13} />} loading={busy === 'draft'} disabled={!description.trim() || !model || !!busy} onClick={() => void makeDraft()}>
              {draft ? 'Draft again' : 'Draft agent'}
            </Button>
          </div>
          <div className="grid gap-1.5 border-t border-line pt-3">
            <span className="text-caption text-dim">Or start from</span>
            <div className="flex flex-wrap gap-1.5">
              {AGENT_TEMPLATES.map((t) => (
                <button key={t.id} onClick={() => void fromTemplate(t.id)} title={t.summary} className="rounded-lg border border-line px-2.5 py-1 text-caption text-muted hover:border-line-strong hover:text-fg">
                  {t.name}
                </button>
              ))}
              <button onClick={() => void fromTemplate(undefined)} className="rounded-lg px-2.5 py-1 text-caption text-dim hover:text-fg">
                Blank agent
              </button>
            </div>
          </div>
        </div>
        <div className={clsx('grid content-start gap-3 rounded-[12px] border p-3.5', draft ? 'border-line-strong bg-elev' : 'border-dashed border-line')}>
          <div className="text-caption font-medium text-muted">Draft</div>
          {busy === 'draft' ? (
            <div className="flex items-center gap-2 py-6 text-caption text-dim">
              <Spinner /> Drafting a name and purpose…
            </div>
          ) : draft ? (
            <>
              <div className="flex items-end gap-3">
                <AgentFace look={look} size={56} />
                <label className="grid min-w-0 flex-1 gap-1">
                  <span className="text-caption text-dim">Name</span>
                  <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                </label>
              </div>
              <button type="button" onClick={() => setLook(randomLook())} className={clsx('-mt-1 justify-self-start rounded px-1 text-caption text-dim hover:text-fg', FOCUS)}>
                Try another face
              </button>
              <label className="grid gap-1">
                <span className="text-caption text-dim">Purpose</span>
                <Textarea rows={4} value={draft.purpose} onChange={(e) => setDraft({ ...draft, purpose: e.target.value })} />
              </label>
              <div className="flex justify-end">
                <Button variant="primary" icon={<Sparkle size={13} weight="fill" />} loading={busy === 'generate'} disabled={!draft.name.trim() || !!busy} onClick={() => void generate()}>
                  Generate
                </Button>
              </div>
            </>
          ) : (
            <p className="py-6 text-caption text-dim">Describe the agent and draft it: you'll check its name and purpose here before it's written.</p>
          )}
        </div>
      </div>
    </Modal>
  )
}
