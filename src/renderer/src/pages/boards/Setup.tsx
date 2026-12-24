import { useState } from 'react'
import clsx from 'clsx'
import { ArrowClockwise, Check, Folder, GithubLogo, Kanban, Shuffle, User, X } from '@phosphor-icons/react'
import type { BoardOverview, BoardProjectSettings } from '@shared/boards'
import { randomLook, type AgentLook } from '@shared/agent-look'
import { api, useAsync } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { AgentFace } from '@/components/AgentFace'
import { Button, Field, IconButton, Input, Modal, Spinner, Switch } from '@/components/ui'

export const CLOTHLING_INSTRUCTIONS = `You are the board's agent: you take tickets from idea to a pull request that is safe to merge.

- Before writing requirements, read the ticket's details, earlier specs and the code they point at; ask nothing you can find out yourself.
- Build in small, tested steps, following the project's own conventions and checks.
- Keep the pull request mergeable: when checks fail, read the logs, find the root cause and fix it; never skip or weaken a check.
- Use remember for what will matter on later tickets: how the project is built and tested, the user's preferences, mistakes not to repeat.`

export type GithubStatus = { installed: boolean; user: string | null }

const LINE_ITEM = 'inline-flex h-8 items-center gap-1.5 rounded-md px-1.5 text-ui font-medium outline-none transition-colors hover:bg-tint/[0.06] focus-visible:ring-2 focus-visible:ring-crimson-line disabled:pointer-events-none'

export function useGithub() {
  return useAsync<GithubStatus>(() => api.boards.github(), [], 'boards:github')
}

export function SetupLine({ first, repo, agent, github, onFolder, onGithub, onAgent, onTracker, onDismiss }: { first: string; repo: string | null; agent: string | null; github: GithubStatus | undefined; onFolder(): void; onGithub(): void; onAgent?(): void; onTracker?(): void; onDismiss?(): void }) {
  return (
    <div role="group" aria-label="Board setup" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-5 py-2 mobile:px-3">
      <span className="mr-1 text-ui text-muted">{first}</span>
      <button type="button" onClick={onGithub} className={clsx(LINE_ITEM, github?.user ? 'text-fg' : 'text-muted')}>
        {github?.user ? <Check size={14} aria-hidden className="text-ok" /> : <GithubLogo size={14} aria-hidden />}
        {!github ? 'Checking GitHub…' : github.user ? 'GitHub connected' : 'Connect GitHub, optional'}
      </button>
      <button type="button" onClick={onFolder} title={repo ?? undefined} className={clsx(LINE_ITEM, 'max-w-[320px]')}>
        {repo ? <Check size={14} aria-hidden className="text-ok" /> : <Folder size={14} aria-hidden className="text-warn" />}
        <span className="truncate">{repo ? (repo.split(/[\\/]/).filter(Boolean).pop() ?? repo) : 'Choose a folder'}</span>
      </button>
      <button type="button" onClick={onAgent} disabled={!onAgent} title={onAgent ? undefined : 'Choose a folder first'} className={clsx(LINE_ITEM, agent ? 'text-fg' : 'text-muted')}>
        {agent ? <Check size={14} aria-hidden className="text-ok" /> : <User size={14} aria-hidden />}
        {agent ?? 'Agent name, optional'}
      </button>
      {onTracker && (
        <button type="button" onClick={onTracker} className={clsx(LINE_ITEM, 'text-muted')}>
          <Kanban size={14} aria-hidden />
          Use Plane or Jira
        </button>
      )}
      {onDismiss && (
        <IconButton aria-label="Hide setup" title="Hide setup" className="ml-auto" onClick={onDismiss}>
          <X size={14} />
        </IconButton>
      )}
    </div>
  )
}

const CODE = 'rounded bg-elev-2 px-1 font-mono text-caption'

export function GithubModal({ open, onClose, github, loading, onCheck }: { open: boolean; onClose(): void; github: GithubStatus | undefined; loading: boolean; onCheck(): void }) {
  return (
    <Modal open={open} onClose={onClose} title="GitHub" width={440} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <div className="grid gap-3 text-ui text-muted">
        {loading || !github ? (
          <Spinner />
        ) : github.user ? (
          <p>
            Signed in with the GitHub CLI as <span className="font-mono text-fg" translate="no">{github.user}</span>. Agents can open pull requests when you allow it in the project’s settings.
          </p>
        ) : (
          <p>
            {github.installed ? 'The GitHub CLI is installed but not signed in.' : 'Pull requests go through the GitHub CLI, which isn’t installed. Get it from cli.github.com.'} Run <code className={CODE}>gh auth login</code> in a terminal, then check again. Boards work without it: finished changes wait for you to apply.
          </p>
        )}
        <div>
          <Button size="sm" icon={<ArrowClockwise size={14} />} disabled={loading} onClick={onCheck}>Check again</Button>
        </div>
      </div>
    </Modal>
  )
}

export function AgentModal({ open, onClose, overview, github, onSaveSettings }: { open: boolean; onClose(): void; overview: BoardOverview; github: GithubStatus | undefined; onSaveSettings(patch: Partial<BoardProjectSettings>): Promise<void> }) {
  const [name, setName] = useState('Cloth Agent')
  const [look, setLook] = useState<AgentLook>(() => randomLook())
  const [busy, setBusy] = useState(false)
  const [prs, setPrs] = useState(true)
  const gitReady = !!github?.user && overview.repoGit === true && overview.settings?.git !== 'pr'
  const create = async () => {
    setBusy(true)
    const agent = await attempt(() =>
      api.agents.create({
        name: name.trim(),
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
      await onSaveSettings({ agents: { planner: agent.id, reviewer: overview.settings?.agents.reviewer ?? null, implementer: agent.id }, ...(gitReady && prs ? { git: 'pr' as const } : {}) })
      useApp.getState().toast(`${agent.name} takes tickets now`, 'ok')
      onClose()
    }
    setBusy(false)
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Name your board’s agent"
      width={460}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>Keep the built-in agents</Button>
          <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void create()}>Create agent</Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="flex items-center gap-4">
          <AgentFace look={look} size={64} />
          <div className="grid flex-1 gap-2">
            <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" spellCheck={false} /></Field>
            <Button size="sm" variant="ghost" className="justify-self-start" icon={<Shuffle size={14} />} onClick={() => setLook(randomLook())}>Try another look</Button>
          </div>
        </div>
        <p className="text-ui text-muted">It writes the requirements and builds each ticket, and remembers what it learns. You can edit it in Library, Agents.</p>
        {gitReady && (
          <div className="flex items-center justify-between gap-3 text-ui">
            <span>Open a pull request for finished tickets</span>
            <Switch checked={prs} onChange={setPrs} ariaLabel="Open a pull request for finished tickets" />
          </div>
        )}
      </div>
    </Modal>
  )
}
