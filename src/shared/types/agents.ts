import type { AgentLook } from '../agent-look'
import type { ThinkingLevel } from './chat'
import type { FileAccess, AutoApprove } from './projects'
import type { ModelRef } from './providers'

export type SkillMode = 'off' | 'auto' | 'always'

/** What an agent may use: the same switches a chat has. */
export interface AgentSetup {
  skillsEnabled: boolean
  skillsOff: string[]
  skillsAlways: string[]
  webEnabled: boolean
  customTools: boolean
  subagents: boolean
  codeIntel: boolean
  imagesEnabled: boolean
  knowledgeEnabled: boolean
  /** Empty = every collection. */
  collectionIds: string[]
  /** null = every switched-on server (see shared/mcp-select). */
  mcpServers: string[] | null
  disabledTools: string[]
  /** The most it may do in the chat's folder (a chat with less access keeps its own). */
  fileAccess: FileAccess
  shell: boolean
  autoApprove: AutoApprove
}

export const DEFAULT_AGENT_SETUP: AgentSetup = {
  skillsEnabled: true,
  skillsOff: [],
  skillsAlways: [],
  webEnabled: false,
  customTools: true,
  subagents: true,
  codeIntel: true,
  imagesEnabled: true,
  knowledgeEnabled: true,
  collectionIds: [],
  mcpServers: null,
  disabledTools: [],
  fileAccess: 'read',
  shell: false,
  autoApprove: 'none'
}

/** The built-in agents, editable but not deletable. (Scout and worker are access modes of a plain `task` job, not agents.) */
export type AgentBuiltin = 'designer' | 'researcher' | 'reviewer' | 'merger'

/** The skills the built-in Designer always applies. */
export const DESIGNER_SKILLS = ['ui-ux-pro-max', 'frontend-design', 'web-design-guidelines']

/** A saved agent: who it is, what it's for, and what it may use. */
export interface Agent extends AgentSetup {
  id: string
  name: string
  /** How other agents decide to hand it work, and what the user sees in pickers. */
  purpose: string
  /** Its system prompt (added after Cloth's own). */
  instructions: string
  /** null = the model of the chat it works in. */
  model: ModelRef | null
  /** null = the chat's effort. */
  thinking: ThinkingLevel | null
  /** The tier (an AgentTier id) whose model and effort it uses when it has none of its own; null = none. */
  tier: string | null
  /** How it's drawn: a pattern in its own colour, with eyes (shared/agent-look). null = one from its id. */
  look: AgentLook | null
  /** Keeps notes across chats (the `remember` tool) and starts every job with them. */
  memory: boolean
  builtin: AgentBuiltin | null
  createdAt: number
  updatedAt: number
}

export type AgentInput = Partial<Omit<Agent, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>>

/** What one agent did over the last seven days, and what it is doing now. */
export interface AgentActivity {
  jobs: number
  failed: number
  lastAt: number
  /** Jobs per local day, oldest first; the last entry is today. */
  days: number[]
  /** Jobs running right now. */
  running: number
  /** The latest running job's description, while one runs. */
  current?: string
}

/** Who made a change to an agent: Cloth's own pages, a chat's agent, an app through Cloth's MCP server, a hand edit of its file, or Cloth itself. */
export type AgentChangeSource = 'app' | 'chat' | 'mcp' | 'file' | 'cloth'

/** An agent as one version saved it: everything that defines it, without its id and dates. */
export type AgentSnapshot = Omit<Agent, 'id' | 'createdAt' | 'updatedAt'>

/** One entry in an agent's history: what happened, who did it, and the agent as it was afterwards. */
export interface AgentVersion {
  id: string
  agentId: string
  /** 1 for the oldest version kept, counting up. */
  version: number
  at: number
  /** 'saved' is the first version of an agent made before history was kept. 'deleted' keeps the agent as it was. */
  action: 'created' | 'saved' | 'edited' | 'rolled back' | 'deleted' | 'restored'
  source: AgentChangeSource
  /** The app (for 'mcp') or the chat title (for 'chat') that made it, when known. */
  by: string | null
  /** The settings this version changed from the one before it (name, purpose, instructions, model, …). */
  changes: string[]
  /** Why: given by whoever made the change, or Cloth's own ("Rolled back to version 3"). */
  note: string | null
  snapshot: AgentSnapshot
}

/** Who is making a change, for the agent's history. */
export interface AgentChangeOrigin {
  source: AgentChangeSource
  by?: string | null
  note?: string | null
}

/** A job Cloth handed an agent started or ended. */
export type AgentJobEvent = { type: 'job'; agentId: string; state: 'start' | 'done' | 'failed'; description: string }

/** Starting points for a new agent. */
export const AGENT_TEMPLATES: { id: string; name: string; summary: string; agent: AgentInput }[] = [
  {
    id: 'ui-reviewer',
    name: 'UI reviewer',
    summary: 'Design skills, a real browser, read and edit',
    agent: {
      name: 'UI reviewer',
      purpose: "Reviews and fixes interfaces against the project's design system, and checks the result in a real browser.",
      instructions:
        `You review and fix user interfaces.

- Start from the project's design system (DESIGN.md or its tokens) and use its colours, type and spacing; never hard-code new values.
- Check contrast, focus states, keyboard use and small screens as well as looks.
- When a browser tool is available, open the page at phone and desktop widths, in light and dark themes, and fix what is off before reporting.
- Keep changes small and say what you changed and why.`,
      fileAccess: 'write',
      shell: false
    }
  },
  {
    id: 'release-helper',
    name: 'Release helper',
    summary: 'Git and shell, asks before every command',
    agent: {
      name: 'Release helper',
      purpose: 'Prepares releases: changelogs, version bumps, tags and checks, asking before each command.',
      instructions:
        `You help prepare releases.

- Read the git history and the changelog before writing anything.
- Explain each command before running it; never push, publish or delete without the user saying so.
- Run the tests and build before calling a release ready.
- Report the version, what changed and anything that blocks the release.`,
      fileAccess: 'write',
      shell: true,
      autoApprove: 'none'
    }
  },
  {
    id: 'code-tour',
    name: 'Code tour guide',
    summary: 'Read-only, code intelligence',
    agent: {
      name: 'Code tour guide',
      purpose: 'Explains how a codebase is organised and how a feature works, with file references; read-only.',
      instructions:
        `You explain codebases.

- Start with the big picture (what it does, how it is laid out), then go as deep as asked.
- Use definitions and references to follow the code rather than guessing.
- Refer to files with paths and line numbers.
- Do not change anything.`,
      fileAccess: 'read',
      codeIntel: true
    }
  }
]
