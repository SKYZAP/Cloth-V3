import { useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import type { Icon } from '@phosphor-icons/react'
import { CaretDown, FolderSimple, GitPullRequest, Kanban, Path, SlidersHorizontal, Terminal, Ticket, Trash } from '@phosphor-icons/react'
import { MAPPED_STAGES, stageLabel, TRACKER_NAMES, type BoardOverview, type BoardProjectSettings, type GitMode } from '@shared/boards'
import { BOARD_KEY_RULE, boardKeyError, normaliseBoardKey } from '@shared/board-key'
import { randomLook, type AgentLook } from '@shared/agent-look'
import type { Agent } from '@shared/types'
import { api } from '@/lib/api'
import { useBackHandler } from '@/lib/back'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { folderName } from '@/lib/folders'
import { AgentFace } from '@/components/AgentFace'
import { Inspector } from '@/components/Inspector'
import { Button, confirmAction, Field, IconButton, Input, Select, Switch, Textarea } from '@/components/ui'
import { AgentPicks } from './AgentPicks'
import { Face } from './Columns'
import { ConnectForm } from './ConnectForm'
import { DrawerHead } from './parts'
import { makeBoardAgent, PullRequestSub, useGithub } from './Setup'
import type { Run } from './Ticket'

interface Props {
  overview: BoardOverview
  agents: Agent[]
  onAgents(): void
  onData(o: BoardOverview): void
  onFolder(): Promise<boolean>
  onClose(): void
  run: Run
}

export function SettingsDrawer({ open, ...rest }: Props & { open: boolean }) {
  useBackHandler(open, rest.onClose)
  return (
    <Inspector open={open} label="Board settings" onClose={rest.onClose} width={460}>
      <DrawerHead title="Board settings" onClose={rest.onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
        <Rows key={rest.overview.projectId} {...rest} />
      </div>
    </Inspector>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-2 px-1 text-micro font-semibold uppercase tracking-wider text-muted">{title}</h3>
      <div className="rounded-xl border border-line bg-card px-4">{children}</div>
    </section>
  )
}

function Row({ icon: Glyph, mark, name, sub, control, open, children }: { icon?: Icon; mark?: ReactNode; name: string; sub?: ReactNode; control?: ReactNode; open?: boolean; children?: ReactNode }) {
  return (
    <div className="border-t border-line first:border-t-0">
      <div className="flex min-h-[60px] items-center gap-3 py-3">
        {Glyph ? <Glyph size={18} aria-hidden className="mx-[5px] shrink-0 text-muted" /> : mark}
        <div className="min-w-0 flex-1">
          <div className="truncate text-ui font-medium">{name}</div>
          {sub && <div className="truncate text-caption text-dim">{sub}</div>}
        </div>
        {control}
      </div>
      {open && <div className="grid gap-4 pb-4 pl-10">{children}</div>}
    </div>
  )
}

function Line({ name, sub, children }: { name: string; sub?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 text-ui">
      <div className="min-w-0 flex-1">
        <div>{name}</div>
        {sub && <div className="text-caption text-dim">{sub}</div>}
      </div>
      {children}
    </div>
  )
}

type Part = 'agent' | 'from' | 'reviews' | 'commands' | 'name' | 'stages'

function Rows({ overview: o, agents, onAgents, onData, onFolder, onClose, run }: Props) {
  const [part, setPart] = useState<Part | null>(null)
  const [connecting, setConnecting] = useState<'plane' | 'jira' | null>(null)
  const github = useGithub()
  const s = o.settings
  const project = o.projects.find((p) => p.id === o.projectId)
  const kind = o.connection?.kind ?? 'cloth'
  const local = kind === 'cloth'
  const tracker = TRACKER_NAMES[kind]
  const [commands, setCommands] = useState(s?.commands.join('\n') ?? '')
  const savedCmdRef = useRef(s?.commands.join('\n') ?? '')
  const cmdRef = useRef(commands)
  const flushRef = useRef<() => void>(() => undefined)
  savedCmdRef.current = s?.commands.join('\n') ?? ''
  cmdRef.current = commands
  flushRef.current = () => {
    if (!project || !s) return
    if (cmdRef.current !== savedCmdRef.current) {
      void run(() => api.boards.saveSettings(project.id, { commands: cmdRef.current.split('\n') }))
    }
  }
  useSyncEffect(() => () => flushRef.current(), [])
  useWindowKey(
    (e) => {
      if (e.key !== 'Escape' || part === null || e.defaultPrevented || document.querySelector('[role="alertdialog"]')) return
      e.preventDefault()
      e.stopPropagation()
      setPart(null)
    },
    [part],
    true
  )
  if (!s || !project) return null
  const save = (patch: Partial<BoardProjectSettings>, done?: string) => run(() => api.boards.saveSettings(project.id, patch), done)
  const agent = agents.find((a) => a.id === s.agents.implementer)
  const more = (id: Part, label: string) => (
    <IconButton aria-label={`${part === id ? 'Hide' : 'Show'} ${label}`} aria-expanded={part === id} onClick={() => setPart(part === id ? null : id)}>
      <CaretDown size={14} className={clsx('transition-transform motion-reduce:transition-none', part === id && 'rotate-180')} />
    </IconButton>
  )
  const count = (key: 'reviewRounds' | 'feedbackRounds' | 'checkFixes', from: number, label: string) => (
    <Select className="w-20" aria-label={label} value={String(s[key])} onChange={(e) => void save({ [key]: Number(e.target.value) })}>
      {[0, 1, 2, 3, 4, 5].slice(from).map((n) => <option key={n} value={n}>{n || 'Off'}</option>)}
    </Select>
  )
  const leave = async () => {
    if (!(await confirmAction(`Agents working on ${tracker} tickets stop. The tickets stay in ${tracker}.`, { title: `Disconnect ${tracker}?`, confirmLabel: 'Disconnect', danger: true }))) return
    if (await run(async () => { const next = await api.boards.disconnect(); return next.connection ? next : api.boards.connect({ kind: 'cloth' }) }, `Disconnected ${tracker}`)) onClose()
  }
  const remove = async () => {
    if (!(await confirmAction('Its tickets, specs and changes you haven’t approved are deleted. Your code folder stays as it is.', { title: `Delete ${project.name}?`, confirmLabel: 'Delete board', danger: true }))) return
    if (await run(() => api.boards.deleteProject(project.id), `Deleted ${project.name}`)) onClose()
  }
  return (
    <div className="space-y-5 pt-4">
      <Group title="Workspace & agent">
        <Row icon={FolderSimple} name="Folder" sub={<span title={s.repo ?? undefined}>{folderName(s.repo) ?? 'None yet'}</span>} control={<Button size="sm" onClick={() => void onFolder()}>{s.repo ? 'Change' : 'Choose'}</Button>} />
        <Row mark={<Face who={agent ?? 'cloth'} size={28} />} name="Agent" sub={`${agent?.name ?? 'Cloth'} · Writes, builds and tests tickets`} open={part === 'agent'} control={<Button size="sm" aria-expanded={part === 'agent'} onClick={() => setPart(part === 'agent' ? null : 'agent')}>{part === 'agent' ? 'Done' : 'Edit'}</Button>}>
          <AgentPicks value={s.agents} agents={agents} onChange={(next) => void save({ agents: next })} />
          {!agent && <NewAgent onMade={(id) => { onAgents(); void save({ agents: { ...s.agents, planner: id, implementer: id } }) }} />}
        </Row>
        {local && (
          <Row icon={Kanban} name="Board name" sub={`${project.name}, ${project.key}-1`} control={more('name', 'board name')} open={part === 'name'}>
            <NameFields overview={o} run={run} />
          </Row>
        )}
      </Group>

      <Group title="Delivery & git">
        <Row
          icon={GitPullRequest}
          name="Open pull requests"
          sub={o.repoGit === false ? 'The folder doesn’t use git' : <PullRequestSub user={github.data?.user} checking={github.loading} onCheck={() => void github.reload()} />}
          control={<Switch checked={s.git === 'pr'} disabled={s.git !== 'pr' && (o.repoGit !== true || !github.data?.user)} onChange={(on) => void save({ git: on ? 'pr' : 'none' })} ariaLabel="Open pull requests" />}
          open={s.git === 'pr' || o.repoGit !== false}
        >
          {s.git !== 'pr' && o.repoGit !== false && (
            <Line name="Finished work">
              <Select className="w-44" aria-label="Finished work" value={s.git} onChange={(e) => void save({ git: e.target.value as GitMode })}>
                <option value="none">Waits in a copy</option>
                <option value="commit">Goes on a local branch</option>
              </Select>
            </Line>
          )}
          {s.git === 'pr' && (
            <>
              <Line name="Tries to fix failed checks">{count('checkFixes', 0, 'Tries to fix failed checks')}</Line>
              <Line name="Rounds of answering comments">{count('feedbackRounds', 0, 'Rounds of answering comments')}</Line>
              {s.feedbackRounds > 0 && <Line name="Reply on the pull request" sub="From your GitHub account"><Switch checked={s.prReplies} onChange={(v) => void save({ prReplies: v })} ariaLabel="Reply on the pull request" /></Line>}
              <Line name="Merge by itself" sub="When checks and the review pass"><Switch checked={s.autoMerge} onChange={(v) => void save({ autoMerge: v })} ariaLabel="Merge by itself" /></Line>
            </>
          )}
        </Row>
        <Row icon={SlidersHorizontal} name="Reviews and retries" sub={s.approvals ? 'You approve each spec' : 'Runs from spec to finished on its own'} control={more('reviews', 'reviews and retries')} open={part === 'reviews'}>
          <Line name="Stop for approvals"><Switch checked={s.approvals} onChange={(v) => void save({ approvals: v })} ariaLabel="Stop for approvals" /></Line>
          <Line name="Tries to pass the review" sub={s.approvals ? 'Then it asks you' : 'Then it finishes and lists what is left'}>{count('reviewRounds', 1, 'Tries to pass the review')}</Line>
        </Row>
      </Group>

      <Group title="Tracker & sync">
        <Row
          icon={Ticket}
          name="Tickets from"
          sub={local ? 'This computer' : (o.connection?.label ?? tracker)}
          open={part === 'from'}
          control={local ? <Button size="sm" aria-expanded={part === 'from'} onClick={() => setPart(part === 'from' ? null : 'from')}>Connect Plane or Jira</Button> : <Button size="sm" variant="danger" onClick={() => void leave()}>Disconnect</Button>}
        >
          <div className="grid grid-cols-2 gap-2">
            {(['plane', 'jira'] as const).map((k) => <Button key={k} aria-pressed={connecting === k} className={clsx(connecting === k && 'border-crimson-line')} onClick={() => setConnecting(k)}>{TRACKER_NAMES[k]}</Button>)}
          </div>
          {connecting && <ConnectForm key={connecting} kind={connecting} onConnected={(next) => { onData(next); onClose() }} />}
        </Row>
        {!local && (
          <Row icon={Path} name={`Update ${tracker}`} sub={s.trackerUpdates ? 'Moves tickets and adds the spec' : 'Off, Cloth only reads tickets'} control={<><Switch checked={s.trackerUpdates} onChange={(v) => void save({ trackerUpdates: v })} ariaLabel={`Update ${tracker}`} />{more('stages', `${tracker} states`)}</>} open={part === 'stages'}>
            {MAPPED_STAGES.map((st) => (
              <Line key={st} name={stageLabel(st, s)}>
                <Select className="w-48" aria-label={`${tracker} state for ${stageLabel(st, s)}`} value={s.stateMap[st] ?? ''} onChange={(e) => void save({ stateMap: { ...s.stateMap, [st]: e.target.value || null } })}>
                  <option value="">Don’t move it</option>
                  {o.states.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select>
              </Line>
            ))}
          </Row>
        )}
      </Group>

      <Group title="Safety & commands">
        <Row icon={Terminal} name="Commands" sub={`${s.commands.length} allowed`} control={more('commands', 'commands')} open={part === 'commands'}>
          <Field label="The agent may run these, one per line">
            <Textarea rows={6} className="font-mono text-caption" spellCheck={false} value={commands} onChange={(e) => setCommands(e.target.value)} onBlur={() => { if (commands !== s.commands.join('\n')) void save({ commands: commands.split('\n') }) }} />
          </Field>
        </Row>
      </Group>

      {local && (
        <Group title="Danger zone">
          <Row
            icon={Trash}
            name={`Delete ${project.name}`}
            sub="Deletes its tickets, specs and unapproved changes"
            control={
              <Button size="sm" variant="danger" onClick={() => void remove()}>
                Delete board
              </Button>
            }
          />
        </Group>
      )}
    </div>
  )
}

function NewAgent({ onMade }: { onMade(id: string): void }) {
  const [name, setName] = useState('')
  const [look] = useState<AgentLook>(() => randomLook())
  const [busy, setBusy] = useState(false)
  const make = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const id = await makeBoardAgent(name.trim(), look)
    setBusy(false)
    if (id) onMade(id)
  }
  return (
    <form onSubmit={make} className="flex items-end gap-2">
      <AgentFace look={look} size={32} />
      <Field label="Or make one for this board" className="flex-1"><Input value={name} maxLength={40} autoComplete="off" placeholder="Its name" onChange={(e) => setName(e.target.value)} /></Field>
      <Button type="submit" loading={busy} disabled={!name.trim()}>Create</Button>
    </form>
  )
}

function NameFields({ overview: o, run }: { overview: BoardOverview; run: Run }) {
  const project = o.projects.find((p) => p.id === o.projectId)!
  const [name, setName] = useState(project.name)
  const [key, setKey] = useState(project.key)
  const error = key === project.key ? null : boardKeyError(key, o.projects.filter((p) => p.id !== project.id).map((p) => p.key))
  const changed = (!!name.trim() && name.trim() !== project.name) || key !== project.key
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (name.trim() && name.trim() !== project.name) await run(() => api.boards.renameProject(project.id, name.trim()))
    if (key !== project.key) await run(() => api.boards.setProjectKey(project.id, key))
  }
  return (
    <form onSubmit={save} className="grid gap-3">
      <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Ticket key" hint={error ? <span className="text-danger-hi">{error}</span> : BOARD_KEY_RULE}><Input className="w-28 font-mono uppercase" value={key} spellCheck={false} aria-invalid={!!error} onChange={(e) => setKey(normaliseBoardKey(e.target.value))} /></Field>
      <Button type="submit" className="justify-self-end" disabled={!changed || !!error}>Save name</Button>
    </form>
  )
}
