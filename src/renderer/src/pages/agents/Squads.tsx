import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { CaretRight, ChatsCircle, Flask, Folder, Plus, Trash, UserMinus } from '@phosphor-icons/react'
import { CORE_ROLES, OPTIONAL_ROLES, ROLES, SQUAD_RITUALS, STAGE_MODEL_ROLES, STAGE_ROLES, type Squad, type SquadRitual, type SquadRole } from '@shared/squads'
import type { Agent } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { leaveDraft } from '@/lib/drafts'
import { Button, Input, Modal, Textarea, confirmAction } from '@/components/ui'
import { AgentFace } from '@/components/AgentFace'

/*
 * Squads (experimental): a team of agents, one per role, that runs Spec → Ship together. "Talk to squad" pitches a
 * feature: the product manager and business analyst grill you, the tech lead writes the spec, the developer builds
 * and QA reviews, each stage on its role's model. Estimate, Stand-up and Retro start chats with the squad.
 */

function openChat(id: string): void {
  try {
    localStorage.setItem('cloth.chat', id)
  } catch {
    /* storage unavailable */
  }
  useApp.getState().setPage('chat')
}

type Start = { squad: Squad; mode: 'talk' | SquadRitual }

/** Squads, in a dialog opened from the Agents page: each squad's stages and who leads them, and making a new one. */
export function SquadsModal({ open, onClose, agents, onOpenAgent }: { open: boolean; onClose(): void; agents: Agent[]; onOpenAgent(id: string): void }) {
  const [squads, setSquads] = useState<Squad[] | null>(null)
  const [making, setMaking] = useState(false)
  const [managing, setManaging] = useState<string | null>(null)
  const [start, setStart] = useState<Start | null>(null)
  const load = () => void api.squads.list().then(setSquads, () => setSquads([]))
  useEffect(() => {
    if (open) load()
  }, [open])
  useEvent('agents', (e) => open && e.type === 'changed' && load())
  const byId = new Map(agents.map((a) => [a.id, a]))
  const managed = squads?.find((s) => s.id === managing) ?? null
  const openAgent = (id: string) => {
    setManaging(null)
    onClose()
    onOpenAgent(id)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Squads"
      width={980}
      footer={
        <Button variant="primary" icon={<Plus size={14} />} onClick={() => setMaking(true)}>
          Make a squad
        </Button>
      }
    >
      <div className="grid gap-6">
        <p className="flex flex-wrap items-center gap-2 text-ui text-muted">
          <span className="flex items-center gap-1 rounded-full border border-warn/30 px-2 py-0.5 text-micro font-medium text-warn">
            <Flask size={11} aria-hidden="true" />
            Experimental
          </span>
          A team of agents that takes a feature from pitch to review: product manager, analyst, tech lead, developer and QA.
        </p>
        {squads === null ? (
          <p className="text-ui text-dim">Loading squads…</p>
        ) : squads.length ? (
          squads.map((s) => <SquadPipeline key={s.id} squad={s} agents={byId} onManage={() => setManaging(s.id)} onStart={(mode) => setStart({ squad: s, mode })} onOpenAgent={openAgent} onChanged={load} />)
        ) : (
          <div className="grid justify-items-center gap-1.5 rounded-[12px] border border-dashed border-line-strong px-4 py-10 text-center">
            <h3 className="text-ui font-medium">No squads yet</h3>
            <p className="max-w-md text-caption text-dim">Make one and Cloth adds an agent for each role. Pitch it a feature and it questions you, writes the spec, builds it and reviews it.</p>
          </div>
        )}
      </div>
      <MakeSquad
        open={making}
        onClose={() => setMaking(false)}
        onMade={(s) => {
          setMaking(false)
          setSquads((l) => [...(l ?? []), s])
        }}
      />
      {managed && <ManageSquad squad={managed} agents={byId} onClose={() => setManaging(null)} onChanged={load} onOpenAgent={openAgent} />}
      {start && <StartWithSquad start={start} agents={byId} onClose={() => setStart(null)} />}
    </Modal>
  )
}

const STAGES: { id: keyof typeof STAGE_ROLES; title: string; does: string }[] = [
  { id: 'grill', title: 'Grill', does: 'They question you until the feature is clear, then write the spec for your OK.' },
  { id: 'build', title: 'Build', does: 'Builds it in small, tested steps.' },
  { id: 'review', title: 'Review', does: 'Checks it against the spec and tries to break it.' },
  { id: 'done', title: 'Done', does: 'Sums up what shipped and what’s left.' }
]

/** A squad as its Spec → Ship stages: who leads each one and which model it runs on. */
function SquadPipeline({ squad, agents, onManage, onStart, onOpenAgent, onChanged }: { squad: Squad; agents: Map<string, Agent>; onManage(): void; onStart(mode: Start['mode']): void; onOpenAgent(id: string): void; onChanged(): void }) {
  const byRole = new Map(squad.members.flatMap((m) => { const a = agents.get(m.agentId); return a ? [[m.role, a] as const] : [] }))
  const people = squad.members.flatMap((m) => agents.get(m.agentId) ?? [])
  const add = async (r: SquadRole) => {
    await attempt(() => api.squads.addRole(squad.id, r))
    onChanged()
  }
  return (
    <section aria-labelledby={`squad-${squad.id}`} className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex" aria-hidden>
          {people.slice(0, 6).map((a, i) => (
            <AgentFace key={a.id} agent={a} size={34} className={clsx('rounded-[30%] ring-2 ring-bg', i > 0 && '-ml-2')} />
          ))}
        </div>
        <div className="min-w-0">
          <h3 id={`squad-${squad.id}`} className="truncate text-section font-semibold">{squad.name}</h3>
          <p className="text-caption text-dim">{squad.members.length} {squad.members.length === 1 ? 'member' : 'members'}</p>
        </div>
        <span className="flex-1" />
        <Button variant="ghost" onClick={onManage}>Manage</Button>
        <Button variant="primary" icon={<ChatsCircle size={14} />} onClick={() => onStart('talk')}>Talk to squad</Button>
      </div>
      <ol className="flex flex-wrap items-stretch gap-2.5" aria-label={`${squad.name} stages`}>
        {STAGES.map((st, i) => {
          const leads = STAGE_ROLES[st.id].filter((r) => byRole.has(r))
          const absent = STAGE_ROLES[st.id].filter((r) => OPTIONAL_ROLES.includes(r) && !squad.members.some((m) => m.role === r))
          const modelRole = STAGE_MODEL_ROLES[st.id].find((r) => byRole.has(r))
          const model = modelRole ? byRole.get(modelRole)!.model?.modelId : undefined
          return (
            <li key={st.id} className="flex min-w-0 flex-[1_1_220px] items-stretch gap-2.5">
              <div className="grid min-w-0 flex-1 content-start gap-3 rounded-[14px] border border-line bg-panel p-4">
                <div>
                  <h4 className="text-body font-semibold">{st.title}</h4>
                  <p className="text-caption text-dim">{st.does}</p>
                </div>
                {leads.length ? (
                  <ul className="grid gap-1" aria-label={`Leads ${st.title}`}>
                    {leads.map((r) => {
                      const a = byRole.get(r)!
                      return (
                        <li key={r}>
                          <button type="button" onClick={() => onOpenAgent(a.id)} className="flex w-full items-center gap-2 rounded-lg p-1 text-left hover:bg-elev-2 focus-visible:outline-2 focus-visible:outline-crimson-line">
                            <AgentFace agent={a} size={30} />
                            <span className="min-w-0">
                              <span className="block truncate text-ui text-fg">{a.name}</span>
                              <span className="block truncate text-micro text-dim">{ROLES[r].title}</span>
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <p className="text-caption text-dim">Nobody leads this stage. The chat’s agent does it.</p>
                )}
                {absent.map((r) => (
                  <Button key={r} size="sm" variant="outline" icon={<Plus size={13} />} className="justify-self-start" title={ROLES[r].does} onClick={() => void add(r)}>Add {ROLES[r].title}</Button>
                ))}
                <div className="mt-auto truncate font-mono text-micro text-dim" title={model}>Runs on {model ?? 'the chat’s model'}</div>
              </div>
              {i < STAGES.length - 1 && <CaretRight size={16} aria-hidden className="shrink-0 self-center text-line-strong mobile:hidden" />}
            </li>
          )
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2.5 rounded-[12px] border border-line bg-card px-4 py-3">
        <h4 className="text-ui font-semibold">Meet with the squad</h4>
        <span className="text-caption text-dim">Opens a chat with a first message you can edit</span>
        <span className="flex-1" />
        {(Object.keys(SQUAD_RITUALS) as SquadRitual[]).map((r) => (
          <Button key={r} size="sm" title={SQUAD_RITUALS[r].hint} aria-describedby={`ritual-${squad.id}-${r}`} onClick={() => onStart(r)}>
            {SQUAD_RITUALS[r].label}
            <span id={`ritual-${squad.id}-${r}`} className="sr-only">{SQUAD_RITUALS[r].hint}</span>
          </Button>
        ))}
      </div>
    </section>
  )
}

function MakeSquad({ open, onClose, onMade }: { open: boolean; onClose(): void; onMade(s: Squad): void }) {
  const [name, setName] = useState('Product squad')
  const [extra, setExtra] = useState<SquadRole[]>([])
  const [busy, setBusy] = useState(false)
  const make = async () => {
    setBusy(true)
    const s = await attempt(() => api.squads.create({ name, extra }))
    setBusy(false)
    if (s) onMade(s)
  }
  return (
    <Modal open={open} onClose={onClose} title="Make a squad" width={520} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !name.trim()} onClick={() => void make()}>{busy ? 'Making…' : 'Make squad'}</Button></>}>
      <div className="grid gap-4">
        <label className="grid gap-1 text-caption text-dim">
          Name
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </label>
        <div className="grid gap-1.5">
          <div className="text-caption text-dim">Every squad has</div>
          <p className="text-ui text-muted">{CORE_ROLES.map((r) => ROLES[r].title).join(', ')}.</p>
        </div>
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 text-caption text-dim">Also add</legend>
          {OPTIONAL_ROLES.map((r) => (
            <label key={r} className="flex items-start gap-2.5 rounded-lg p-1.5 hover:bg-elev-2">
              <input type="checkbox" className="mt-1 accent-crimson" checked={extra.includes(r)} onChange={(e) => setExtra((x) => (e.target.checked ? [...x, r] : x.filter((y) => y !== r)))} />
              <span>
                <span className="text-ui text-fg">{ROLES[r].title}</span>
                <span className="block text-caption text-dim">{ROLES[r].does}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="text-caption text-dim">Each member is an agent on this page with memory on: change its name, look, model or instructions there.</p>
      </div>
    </Modal>
  )
}

function ManageSquad({ squad, agents, onClose, onChanged, onOpenAgent }: { squad: Squad; agents: Map<string, Agent>; onClose(): void; onChanged(): void; onOpenAgent(id: string): void }) {
  const [name, setName] = useState(squad.name)
  const missing = [...CORE_ROLES, ...OPTIONAL_ROLES].filter((r) => !squad.members.some((m) => m.role === r))
  const act = async (fn: () => Promise<unknown>) => {
    await attempt(fn)
    onChanged()
  }
  return (
    <Modal open onClose={onClose} title={`Manage ${squad.name}`} width={560}>
      <div className="grid gap-4">
        <div className="flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Squad name" maxLength={40} />
          <Button variant="outline" disabled={!name.trim() || name.trim() === squad.name} onClick={() => void act(() => api.squads.rename(squad.id, name))}>Rename</Button>
        </div>
        <ul className="divide-y divide-line rounded-[10px] border border-line">
          {squad.members.map((m) => {
            const a = agents.get(m.agentId)
            if (!a) return null
            return (
              <li key={m.agentId} className="flex items-center gap-3 px-3 py-2">
                <AgentFace agent={a} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-ui text-fg">{a.name}</div>
                  <div className="truncate text-caption text-dim">{ROLES[m.role].title} · {a.model ? a.model.modelId : 'the chat’s model'}</div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => onOpenAgent(a.id)}>Edit agent</Button>
                <Button size="sm" variant="ghost" icon={<UserMinus size={14} />} aria-label={`Remove ${a.name} from the squad`} title="Remove from the squad (the agent stays)" onClick={async () => {
                    if (!(await confirmAction(`${a.name} leaves ${squad.name} but stays on the Agents page. You can add the role back later, as a new agent.`, { title: `Remove ${a.name} from the squad?`, confirmLabel: 'Remove' }))) return
                    await act(() => api.squads.removeRole(squad.id, m.role))
                  }} />
              </li>
            )
          })}
        </ul>
        {missing.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {missing.map((r) => (
              <Button key={r} size="sm" variant="outline" icon={<Plus size={13} />} onClick={() => void act(() => api.squads.addRole(squad.id, r))}>{ROLES[r].title}</Button>
            ))}
          </div>
        )}
        <div className="flex justify-end border-t border-line pt-3">
          <Button
            variant="ghost"
            className="text-danger-hi"
            icon={<Trash size={14} />}
            onClick={async () => {
              if (!(await confirmAction(`${squad.name} is deleted. Its agents stay on the Agents page; delete them there if you don't need them.`, { title: `Delete ${squad.name}?`, confirmLabel: 'Delete squad', danger: true }))) return
              await act(() => api.squads.remove(squad.id))
              onClose()
            }}
          >
            Delete squad
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function StartWithSquad({ start, agents, onClose }: { start: Start; agents: Map<string, Agent>; onClose(): void }) {
  const { squad, mode } = start
  const talk = mode === 'talk'
  const [idea, setIdea] = useState('')
  const [folder, setFolder] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [missing, setMissing] = useState<'idea' | 'folder' | null>(null)
  const ideaRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    void api.settings.get().then((s) => setFolder((f) => f ?? s.defaultWorkspace ?? null), () => undefined)
  }, [])
  const needsFolder = mode !== 'estimate'
  const pick = async () => {
    const [dir] = await api.app.pickPaths({ directory: true, title: 'The project folder' })
    if (dir) {
      setFolder(dir)
      setMissing((m) => (m === 'folder' ? null : m))
    }
  }
  const go = async () => {
    if (talk && !idea.trim()) {
      setMissing('idea')
      ideaRef.current?.focus()
      return
    }
    if (needsFolder && !folder) {
      setMissing('folder')
      return
    }
    setBusy(true)
    if (talk) {
      const chat = await attempt(() => api.squads.talk(squad.id, folder!, idea))
      if (chat) openChat(chat.id)
    } else {
      const r = await attempt(() => api.squads.ritual(squad.id, mode, folder))
      if (r) {
        leaveDraft(r.chat.id, r.message)
        openChat(r.chat.id)
      }
    }
    setBusy(false)
  }
  const title = talk ? `What should ${squad.name} build?` : `${SQUAD_RITUALS[mode].label} with ${squad.name}`
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      width={540}
      footer={
        <>
          {talk && <span className="mr-auto self-center text-caption text-dim mobile:hidden">You approve the spec before anything is built.</span>}
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={() => void go()}>
            {busy ? 'Starting…' : talk ? 'Pitch it' : 'Open chat'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {talk ? (
          <>
            <Seats squad={squad} agents={agents} />
            <div className={clsx('rounded-[12px] border bg-card focus-within:border-line-strong', missing === 'idea' ? 'border-danger-line' : 'border-line')}>
              <label htmlFor="squad-idea" className="sr-only">Your pitch</label>
              <Textarea id="squad-idea" ref={ideaRef} rows={4} value={idea} onChange={(e) => { setIdea(e.target.value); if (missing === 'idea') setMissing(null) }} autoFocus placeholder="Customers can download each invoice as a PDF from the billing page…" className="border-0 bg-transparent text-body focus-visible:outline-none" aria-invalid={missing === 'idea' || undefined} aria-describedby={missing === 'idea' ? 'squad-idea-error' : undefined} />
              <div className="flex items-center gap-2 border-t border-line px-3 py-2">
                <Folder size={14} className="shrink-0 text-dim" aria-hidden />
                <span className={clsx('min-w-0 flex-1 truncate text-caption', folder ? 'font-mono text-muted' : missing === 'folder' ? 'text-danger-hi' : 'text-dim')} title={folder ?? undefined}>{folder ? `in ${folder}` : 'Choose the project folder'}</span>
                <Button size="sm" variant="ghost" onClick={() => void pick()}>{folder ? 'Change folder' : 'Choose'}</Button>
              </div>
            </div>
            {missing === 'idea' && <p id="squad-idea-error" role="alert" className="-mt-2 text-caption text-danger-hi">Describe the feature first: the squad starts from it.</p>}
          </>
        ) : (
          <p className="text-ui text-muted">{SQUAD_RITUALS[mode].hint}. A chat opens with the squad and a first message you can edit before sending.</p>
        )}
        {!talk && (
          <div className={clsx('flex items-center gap-2 rounded-[10px] border bg-card p-3', missing === 'folder' ? 'border-danger-line' : 'border-line')}>
            <Folder size={16} className="shrink-0 text-muted" />
            <span className={clsx('min-w-0 flex-1 truncate text-caption', folder ? 'font-mono text-fg' : 'text-dim')}>{folder ?? (needsFolder ? 'Choose the project folder' : 'No folder (optional)')}</span>
            <Button size="sm" variant="outline" onClick={() => void pick()}>{folder ? 'Change' : 'Choose'}</Button>
          </div>
        )}
        {missing === 'folder' && <p role="alert" className="-mt-2 text-caption text-danger-hi">Choose the project folder: the squad reads and builds the code there.</p>}
      </div>
    </Modal>
  )
}

/** The squad around the pitch: who asks first (Grill's leads) lit, the rest by the stage they lead. */
function Seats({ squad, agents }: { squad: Squad; agents: Map<string, Agent> }) {
  const stageOf = (r: SquadRole) => (Object.keys(STAGE_ROLES) as (keyof typeof STAGE_ROLES)[]).find((st) => STAGE_ROLES[st].includes(r))
  const first = new Set<SquadRole>(['pm', 'ba'])
  const seats = squad.members.flatMap((m) => { const a = agents.get(m.agentId); return a ? [{ role: m.role, agent: a }] : [] }).sort((x, y) => Number(first.has(y.role)) - Number(first.has(x.role)))
  if (!seats.length) return null
  return (
    <ul className="-mx-4 -mt-4 flex flex-wrap justify-center gap-4 bg-[radial-gradient(100%_120%_at_50%_0%,rgb(207_40_69/0.12),transparent_70%)] px-4 pt-5 pb-1" aria-label={`${squad.name} members`}>
      {seats.map(({ role, agent }) => {
        const asks = first.has(role)
        const st = stageOf(role)
        return (
          <li key={role} className={clsx('grid w-16 justify-items-center gap-1 text-center', !asks && 'opacity-60')}>
            <AgentFace agent={agent} size={44} className={clsx(asks && 'outline-2 outline-offset-2 outline-crimson')} />
            <span className="w-full truncate text-caption text-fg">{agent.name}</span>
            <span className="text-micro text-dim">{asks ? 'asks first' : st === 'grill' ? 'spec' : st}</span>
          </li>
        )
      })}
    </ul>
  )
}
