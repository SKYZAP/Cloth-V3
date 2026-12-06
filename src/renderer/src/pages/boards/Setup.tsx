import { useEffect, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowClockwise, Check, Folder, GithubLogo, Kanban, Shuffle } from '@phosphor-icons/react'
import type { BoardOverview, BoardProjectSettings } from '@shared/boards'
import type { Agent } from '@shared/types'
import { randomLook, type AgentLook } from '@shared/agent-look'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Spinner } from '@/components/ui'
import { PageShell } from '@/components/Page'
import { AgentFace } from '@/components/AgentFace'

/*
 * Board setup: GitHub (the gh CLI), a ticket provider, the code folder, then Cloth Agent, the board's own agent:
 * you name it and pick its look. Cloth Agent has memory and the core tools, writes the requirements and builds
 * every ticket; pull requests are opened when GitHub is connected and kept mergeable.
 */

export const CLOTHLING_INSTRUCTIONS = `You are the board's agent: you take tickets from idea to a pull request that is safe to merge.

- Before writing requirements, read the ticket's details, earlier specs and the code they point at; ask nothing you can find out yourself.
- Build in small, tested steps, following the project's own conventions and checks.
- Keep the pull request mergeable: when checks fail, read the logs, find the root cause and fix it; never skip or weaken a check.
- Use remember for what will matter on later tickets: how the project is built and tested, the user's preferences, mistakes not to repeat.`

type Step = 'github' | 'tickets' | 'code' | 'clothling'

/** One line of the setup checklist: a tick or its number, what it is, and a one-line summary. The current step opens its form underneath. */
function Item({ n, title, summary, done, current, action, children }: { n: number; title: string; summary: ReactNode; done: boolean; current: boolean; action?: ReactNode; children?: ReactNode }) {
  return (
    <li aria-current={current ? 'step' : undefined} className={clsx('grid grid-cols-[28px_minmax(0,1fr)_auto] items-start gap-x-3.5 border-b border-line px-[18px] py-4 last:border-b-0', current && 'bg-panel')}>
      <span aria-hidden className={clsx('flex h-7 w-7 items-center justify-center rounded-full text-ui font-semibold', done ? 'bg-ok/15 text-ok' : current ? 'bg-crimson-soft text-crimson-text' : 'bg-elev-2 text-dim')}>
        {done ? <Check size={14} weight="bold" /> : n}
      </span>
      <div className="min-w-0">
        <h2 className="text-body font-semibold">
          {title}
          <span className="sr-only">{done ? ', done' : current ? ', current step' : ''}</span>
        </h2>
        <div className={clsx('mt-0.5 text-ui', done || current ? 'text-dim' : 'text-dim/70')}>{summary}</div>
      </div>
      <div className="self-center">{action}</div>
      {current && children && <div className="col-start-2 col-end-4 mt-3 grid gap-3 mobile:col-start-1">{children}</div>}
    </li>
  )
}

/**
 * Shown until the board is set up. `connectForm` is the board's connect form (Cloth board, Plane or Jira);
 * `overview` is null until a provider is connected.
 */
export function BoardSetup({ overview, connectForm, onSaveSettings, onDone }: { overview: BoardOverview | null; connectForm(onConnected: (o: BoardOverview) => void): ReactNode; onSaveSettings(patch: Partial<BoardProjectSettings>): Promise<void>; onDone(): void }) {
  const [gh, setGh] = useState<{ installed: boolean; user: string | null } | null>(null)
  const [ghSkipped, setGhSkipped] = useState(false)
  const [name, setName] = useState('Cloth Agent')
  const [look, setLook] = useState<AgentLook>(() => randomLook())
  const [busy, setBusy] = useState(false)
  const checkGh = () => {
    setGh(null)
    void api.boards.github().then(setGh, () => setGh({ installed: false, user: null }))
  }
  useEffect(checkGh, [])

  const connected = !!overview?.connection
  const repo = overview?.settings?.repo ?? null
  const ghDone = !!gh?.user || ghSkipped
  const step: Step = !ghDone ? 'github' : !connected ? 'tickets' : !repo ? 'code' : 'clothling'

  const pickRepo = async () => {
    const [dir] = await api.app.pickPaths({ directory: true, title: 'The code folder for this board' })
    if (dir) await onSaveSettings({ repo: dir })
  }

  const finish = async () => {
    setBusy(true)
    const agent: Agent | undefined | null = await attempt(() =>
      api.agents.create({
        name: name.trim() || 'Cloth Agent',
        purpose: 'The board’s own agent: writes requirements for tickets, builds them in their own branch and keeps their pull requests mergeable.',
        instructions: CLOTHLING_INSTRUCTIONS,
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
    if (agent) {
      const s = overview?.settings
      const gitReady = !!gh?.user && overview?.repoGit === true
      await onSaveSettings({
        agents: { planner: agent.id, reviewer: s?.agents.reviewer ?? null, implementer: agent.id },
        ...(gitReady ? { git: 'pr' as const } : {})
      })
      useApp.getState().toast(`${agent.name} is ready. Add a ticket to start.`, 'ok')
      onDone()
    }
    setBusy(false)
  }

  const agentName = name.trim() || 'Cloth Agent'
  return (
    <PageShell title="Set up your board">
      <div className="flex flex-wrap items-start gap-7">
        <section className="min-w-0 flex-[999_1_520px]" aria-label="Setup steps">
          <p className="-mt-2 mb-5 max-w-[58ch] text-ui text-dim">Four things, then {agentName} takes tickets from idea to a pull request you merge.</p>
          <ol className="overflow-hidden rounded-[14px] border border-line bg-card">
            <Item
              n={1}
              title="GitHub"
              done={ghDone}
              current={step === 'github'}
              summary={
                gh === null ? 'Checking the GitHub CLI…' : gh.user ? <span className="flex items-center gap-1.5"><GithubLogo size={14} />Signed in with the GitHub CLI as <span className="font-mono text-muted" translate="no">{gh.user}</span></span> : ghSkipped ? 'Skipped. No pull requests for now.' : gh.installed ? 'The GitHub CLI is installed but not signed in.' : 'Pull requests go through the GitHub CLI, which isn’t installed.'
              }
              action={ghDone && !gh?.user ? <Button size="sm" variant="ghost" onClick={() => (setGhSkipped(false), checkGh())}>Check again</Button> : undefined}
            >
              {gh === null ? (
                <Spinner />
              ) : (
                <>
                  <p className="text-ui text-muted">
                    {gh.installed ? <>Run <code className="rounded bg-elev-2 px-1 font-mono text-caption">gh auth login</code> in a terminal, then check again.</> : <>Install it from cli.github.com, run <code className="rounded bg-elev-2 px-1 font-mono text-caption">gh auth login</code>, then check again.</>}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="primary" icon={<ArrowClockwise size={14} />} onClick={checkGh}>Check again</Button>
                    <Button size="sm" variant="ghost" onClick={() => setGhSkipped(true)}>Skip: no pull requests for now</Button>
                  </div>
                </>
              )}
            </Item>
            <Item
              n={2}
              title="Tickets"
              done={connected}
              current={step === 'tickets'}
              summary={connected ? <span className="flex items-center gap-1.5"><Kanban size={14} />{overview!.connection!.label}</span> : 'A Cloth board on this computer, Plane or Jira'}
            >
              {connectForm(() => undefined)}
            </Item>
            <Item
              n={3}
              title="Code folder"
              done={!!repo}
              current={step === 'code'}
              summary={repo ? <span className="block truncate font-mono text-caption" title={repo}>{repo}</span> : 'The folder with the code the tickets are about'}
              action={repo ? <Button size="sm" variant="ghost" onClick={() => void pickRepo()}>Change</Button> : undefined}
            >
              <p className="text-ui text-muted">In a git repository each ticket gets its own branch and worktree.</p>
              <div><Button size="sm" variant="primary" icon={<Folder size={14} />} onClick={() => void pickRepo()}>Choose folder</Button></div>
            </Item>
            <Item n={4} title="Name your agent" done={false} current={step === 'clothling'} summary="Shown on every card it works on">
              <label className="grid gap-1 text-caption text-dim">
                Name
                <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" spellCheck={false} />
              </label>
              <div><Button size="sm" variant="ghost" icon={<Shuffle size={14} />} onClick={() => setLook(randomLook())}>Try another look</Button></div>
            </Item>
          </ol>
          {step === 'clothling' && (
            <div className="mt-[18px] flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy || !name.trim()} onClick={() => void finish()}>{busy ? 'Creating…' : `Create ${agentName} and open the board`}</Button>
              <Button variant="ghost" disabled={busy} onClick={onDone}>Use the built-in agents</Button>
            </div>
          )}
        </section>
        <aside aria-label={`${agentName}, preview`} className="grid min-w-0 flex-[1_1_320px] justify-items-center gap-[18px] rounded-[18px] border border-crimson-line/60 p-7 text-center" style={{ background: 'radial-gradient(120% 80% at 50% 0%, rgb(207 40 69 / 0.14), var(--color-card) 60%)' }}>
          <button type="button" onClick={() => setLook(randomLook())} title="Try another look" className="rounded-[30%] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-crimson-line">
            <AgentFace look={look} size={148} />
            <span className="sr-only">Try another look</span>
          </button>
          <div>
            <div className="text-[22px] font-semibold [overflow-wrap:anywhere]">{agentName}</div>
            <div className="text-ui text-dim">The board’s agent</div>
          </div>
          <ul className="grid w-full gap-2.5 text-left text-ui text-muted">
            {[
              ['Remembers', 'what it learns across tickets. Read and edit its notes on the Agents page.'],
              ['Builds', 'each ticket on its own branch, running the project’s own commands.'],
              ['Keeps pull requests mergeable', 'and fixes failed checks when you turn that on.'],
              ['Asks you', 'before merging, every time.']
            ].map(([b, rest]) => (
              <li key={b} className="rounded-[10px] border border-line bg-bg/40 px-3 py-2.5"><b className="font-semibold text-fg">{b}</b> {rest}</li>
            ))}
          </ul>
        </aside>
      </div>
    </PageShell>
  )
}
