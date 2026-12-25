import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Bug, CaretDown, CheckCircle, FileText, Flask, FolderOpen, FolderSimple, GitPullRequest, Shuffle, Ticket } from '@phosphor-icons/react'
import { TRACKER_NAMES, type BoardOverview } from '@shared/boards'
import { randomLook, type AgentLook } from '@shared/agent-look'
import { api, useAsync } from '@/lib/api'
import { folderName, recentFolders } from '@/lib/folders'
import { attempt } from '@/lib/store'
import { AgentFace } from '@/components/AgentFace'
import { Button, Input, PageHeader, PageTitle, Switch } from '@/components/ui'
import { COLUMN, type ColumnId } from './Columns'
import { ConnectForm } from './ConnectForm'
import { pickClass } from './parts'

export const AGENT_INSTRUCTIONS = `You are the board's agent: you take tickets from idea to a change that is safe to merge.

- Before writing a spec, read the ticket's details, earlier specs and the code they point at; ask nothing you can find out yourself.
- Build in small, tested steps, following the project's own conventions and checks.
- Keep the pull request mergeable: when checks fail, read the logs, find the root cause and fix it; never skip or weaken a check.
- Use remember for what will matter on later tickets: how the project is built and tested, the user's preferences, mistakes not to repeat.`

export function useGithub() {
  return useAsync(() => api.boards.github(), [], 'boards:github')
}

export async function chooseFolder(): Promise<string | null> {
  return (await attempt(() => api.app.pickPaths({ directory: true, title: 'Where is your code?' })))?.[0] ?? null
}

export async function makeBoardAgent(name: string, look: AgentLook): Promise<string | null> {
  const made = await attempt(() =>
    api.agents.create({
      name,
      purpose: 'The board’s own agent: writes the spec for each ticket, builds it and keeps its pull request mergeable.',
      instructions: AGENT_INSTRUCTIONS,
      look,
      memory: true,
      fileAccess: 'write',
      shell: true,
      webEnabled: true,
      knowledgeEnabled: true,
      codeIntel: true,
      subagents: true,
      skillsEnabled: true
    })
  )
  return made?.id ?? null
}

export function PullRequestSub({ user, checking, onCheck }: { user: string | null | undefined; checking: boolean; onCheck(): void }) {
  if (user) return <>GitHub is connected</>
  return (
    <>
      Run <code className="font-mono" translate="no">gh auth login</code> first.{' '}
      <button type="button" className="text-crimson-text hover:underline" disabled={checking} onClick={onCheck}>{checking ? 'Checking…' : 'Check again'}</button>
    </>
  )
}

const IDEAS = [
  { text: 'Find and fix one bug', icon: Bug },
  { text: 'Add tests where there are none', icon: Flask },
  { text: 'Write a README for new people', icon: FileText }
]

export function Setup({ data, onData, onStart, onDone, onSample }: { data: BoardOverview | undefined; onData(o: BoardOverview): void; onStart(): void; onDone(): void; onSample?(): void }) {
  const [step, setStep] = useState(0)
  const [folder, setFolder] = useState<string | null>(data?.settings?.repo ?? null)
  const [name, setName] = useState('Cloth Agent')
  const [look, setLook] = useState<AgentLook>(() => randomLook())
  const [prs, setPrs] = useState(true)
  const [ticket, setTicket] = useState('')
  const [busy, setBusy] = useState(false)
  const github = useGithub()
  const tracked = !!data?.connection && data.connection.kind !== 'cloth'
  const names = ['Your code', 'Your agent', ...(tracked ? [] : ['First ticket'])]
  const last = step === names.length - 1
  const agent = name.trim() || 'your agent'
  const first = ticket.trim()

  const saveFolder = async () => {
    onStart()
    const o = data?.connection ? data : await api.boards.connect({ kind: 'cloth' })
    if (!o.projectId) return onData(o)
    const project = o.projects.find((p) => p.id === o.projectId)
    if (o.connection?.kind === 'cloth' && project?.name === 'My board') await api.boards.renameProject(o.projectId, folderName(folder) ?? project.name)
    onData(await api.boards.saveSettings(o.projectId, { repo: folder }))
  }
  const finish = async (withTicket: boolean) => {
    if (!data?.projectId) return onDone()
    const id = await makeBoardAgent(name.trim(), look)
    if (!id) return
    let o = await api.boards.saveSettings(data.projectId, { agents: { planner: id, reviewer: null, implementer: id }, ...(data.repoGit && github.data?.user ? { git: prs ? 'pr' : 'none' } : {}) })
    if (withTicket && first) o = await api.boards.createTicket({ title: first, goal: '', auto: true })
    onData(o)
    onDone()
  }
  const go = async (withTicket = true) => {
    setBusy(true)
    await attempt(async () => {
      if (step === 0) await saveFolder()
      if (last) await finish(withTicket)
      else setStep(step + 1)
    })
    setBusy(false)
  }
  const ready = step === 0 ? !!folder : step === 1 ? !!name.trim() : true

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={<PageTitle>Set up your board</PageTitle>} actions={onSample && <Button variant="ghost" onClick={onSample}>Look at a sample first</Button>} />
      <div className="flex min-h-0 flex-1">
        <div className="flex w-[500px] shrink-0 flex-col gap-7 overflow-y-auto px-9 py-7 max-lg:mx-auto max-lg:max-w-full mobile:w-full mobile:px-4 mobile:py-5">
          <ol aria-label="Set up your board" className="flex gap-2">
            {names.map((label, i) => (
              <li key={label} className="flex-1">
                <button type="button" disabled={i > step || busy} aria-current={i === step ? 'step' : undefined} onClick={() => setStep(i)} className={clsx('grid w-full gap-2 rounded-md py-1 text-left text-ui font-medium outline-none focus-visible:ring-2 focus-visible:ring-crimson-line', i <= step ? 'text-fg' : 'text-dim')}>
                  {label}
                  <span className={clsx('h-1 rounded-full', i < step ? 'bg-ok' : i === step ? 'bg-crimson' : 'bg-line-strong')} />
                </button>
              </li>
            ))}
          </ol>
          {step === 0 && <CodeStep folder={folder} onFolder={setFolder} data={data} onData={(o) => { onStart(); onData(o) }} />}
          {step === 1 && (
            <div className="grid grid-cols-1 gap-5">
              <Ask>Who does the work?</Ask>
              <div className="flex items-center gap-[18px] rounded-[12px] border border-line bg-card p-[18px]">
                <AgentFace look={look} size={72} />
                <div className="grid min-w-0 flex-1 gap-2">
                  <label className="grid gap-1.5 text-ui font-medium text-muted">
                    Agent name
                    <Input className="h-9" value={name} maxLength={40} autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value)} />
                  </label>
                  <Button size="sm" variant="ghost" className="-ml-2 justify-self-start" icon={<Shuffle size={14} />} onClick={() => setLook(randomLook())}>New look</Button>
                </div>
              </div>
              {data?.repoGit && (
                <div className="flex items-center gap-3 rounded-[12px] border border-line bg-card px-4 py-3.5">
                  <GitPullRequest size={20} aria-hidden className="shrink-0 text-muted" />
                  <div className="min-w-0 flex-1">
                    <div className="text-ui font-medium">Open a pull request for each ticket</div>
                    <div className="text-caption text-dim"><PullRequestSub user={github.data?.user} checking={github.loading} onCheck={() => void github.reload()} /></div>
                  </div>
                  <Switch checked={prs && !!github.data?.user} disabled={!github.data?.user} onChange={setPrs} ariaLabel="Open a pull request for each ticket" />
                </div>
              )}
            </div>
          )}
          {step === 2 && (
            <div className="grid grid-cols-1 gap-5">
              <Ask>What should {agent} do first?</Ask>
              <label className="grid gap-2 text-ui font-medium text-muted">
                First ticket
                <Input className="h-11 text-body" value={ticket} autoFocus autoComplete="off" onChange={(e) => setTicket(e.target.value)} placeholder="Add a search box to the orders page…" />
              </label>
              <div className="grid grid-cols-1 gap-2">
                <span className="text-caption text-dim">Or start from one of these</span>
                {IDEAS.map(({ text, icon: Glyph }) => (
                  <button key={text} type="button" aria-pressed={ticket === text} onClick={() => setTicket(text)} className={clsx(pickClass(ticket === text), 'items-center')}>
                    <Glyph size={17} aria-hidden className="text-muted" />
                    {text}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="mt-auto flex gap-2">
            {step > 0 && <Button variant="ghost" className="h-10" disabled={busy} onClick={() => setStep(step - 1)}>Back</Button>}
            <span className="flex-1" />
            {step === 2 && first && <Button variant="ghost" className="h-10" disabled={busy} onClick={() => void go(false)}>Skip</Button>}
            <Button variant="primary" className="h-10 px-5" loading={busy} disabled={!ready} onClick={() => void go()}>{!last ? 'Continue' : first ? 'Start work' : 'Open my board'}</Button>
          </div>
        </div>
        <Preview title={folderName(folder)} agent={step > 0 ? { name: agent, look } : null} ticket={step === 2 ? first : ''} />
      </div>
    </div>
  )
}

const Ask = ({ children }: { children: ReactNode }) => <h2 className="text-[24px] leading-tight font-semibold tracking-tight [overflow-wrap:anywhere]">{children}</h2>

function CodeStep({ folder, onFolder, data, onData }: { folder: string | null; onFolder(path: string): void; data: BoardOverview | undefined; onData(o: BoardOverview): void }) {
  const recent = useAsync(async () => {
    const [chats, projects] = await Promise.all([api.chat.list(), api.projects.list()])
    return recentFolders(chats, projects, null, 3).map((f) => f.path)
  }, [])
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<'plane' | 'jira' | null>(null)
  const kindNow = data?.connection?.kind
  const paths = [...(folder && !recent.data?.includes(folder) ? [folder] : []), ...(recent.data ?? [])]
  return (
    <div className="grid grid-cols-1 gap-5">
      <Ask>Where is your code?</Ask>
      <div className="grid grid-cols-1 gap-2">
        {paths.length > 0 && (
          <div role="radiogroup" aria-label="Folder" className="grid grid-cols-1 gap-2">
            {paths.map((path) => (
              <button key={path} type="button" role="radio" aria-checked={folder === path} title={path} onClick={() => onFolder(path)} className={clsx(pickClass(folder === path), 'items-center')}>
                <FolderSimple size={20} aria-hidden className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-semibold">{folderName(path)}</span>
                  <span className="block truncate text-caption text-dim">{path}</span>
                </span>
                {folder === path && <CheckCircle size={20} weight="fill" aria-hidden className="shrink-0 text-crimson-hi" />}
              </button>
            ))}
          </div>
        )}
        <button type="button" onClick={async () => { const dir = await chooseFolder(); if (dir) onFolder(dir) }} className={clsx(paths.length ? 'flex h-11 items-center gap-3 rounded-[10px] px-3.5 text-left text-ui text-muted outline-none hover:bg-tint/[0.05] hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line' : clsx(pickClass(false), 'items-center'))}>
          <FolderOpen size={18} aria-hidden />
          {paths.length ? 'Choose another folder' : 'Choose a folder'}
        </button>
      </div>
      <div className="border-t border-line pt-3.5 text-ui">
        {kindNow && kindNow !== 'cloth' ? (
          <p className="flex items-center gap-2 text-muted"><CheckCircle size={16} weight="fill" aria-hidden className="text-ok" />Tickets come from {TRACKER_NAMES[kindNow]}</p>
        ) : (
          <>
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-8 items-center gap-2 rounded-md text-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line">
              <Ticket size={16} aria-hidden />
              My tickets are in Plane or Jira
              <CaretDown size={12} aria-hidden className={clsx('transition-transform', open && 'rotate-180')} />
            </button>
            {open && (
              <div className="mt-2.5 grid gap-4">
                <div className="grid grid-cols-2 gap-2">
                  {(['plane', 'jira'] as const).map((k) => <Button key={k} aria-pressed={kind === k} className={clsx('h-9', kind === k && 'border-crimson-line')} onClick={() => setKind(k)}>Connect {TRACKER_NAMES[k]}</Button>)}
                </div>
                {kind && <ConnectForm key={kind} kind={kind} onConnected={onData} />}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function Preview({ title, agent, ticket }: { title: string | null; agent: { name: string; look: AgentLook } | null; ticket: string }) {
  return (
    <div aria-hidden="true" className="flex min-w-0 flex-1 flex-col justify-center border-l border-line bg-tint/[0.02] p-6 max-lg:hidden mobile:hidden">
      <div className="mx-auto flex h-[480px] max-h-full w-full max-w-[860px] flex-col gap-3.5 rounded-[12px] border border-line bg-bg p-4">
        <div className="flex items-center gap-2 truncate text-ui font-semibold"><FolderSimple size={16} className="shrink-0 text-muted" />{title ?? 'Your board'}</div>
        <div className="grid min-h-0 flex-1 grid-cols-4 gap-2.5">
          {(['todo', 'working', 'you', 'done'] as ColumnId[]).map((id) => (
            <div key={id} className="flex min-w-0 flex-col gap-2 rounded-[10px] bg-panel p-2.5">
              <span className={clsx('truncate text-caption font-semibold', id === 'todo' && ticket ? 'text-fg' : 'text-muted')}>{COLUMN[id].title}</span>
              {id === 'todo' && ticket ? <span className="line-clamp-4 rounded-lg border border-crimson-line bg-elev p-2.5 text-caption font-medium [overflow-wrap:anywhere]">{ticket}</span> : id === 'working' && agent ? <span className="flex min-w-0 items-center gap-2 rounded-lg border border-line bg-elev p-2 text-caption"><AgentFace look={agent.look} size={22} /><span className="truncate">{agent.name}</span></span> : <span className="h-11 rounded-lg border border-dashed border-line-strong" />}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
