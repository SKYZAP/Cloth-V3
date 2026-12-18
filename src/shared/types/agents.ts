import type { AgentLook } from '../agent-look'
import type { ThinkingLevel } from './chat'
import type { FileAccess, AutoApprove } from './projects'
import type { ModelRef } from './providers'

export type SkillMode = 'off' | 'auto' | 'always'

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
  collectionIds: string[]
  mcpServers: string[] | null
  disabledTools: string[]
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

export type AgentBuiltin = 'designer' | 'researcher' | 'reviewer' | 'merger'

export const DESIGNER_SKILLS = ['ui-ux-pro-max', 'frontend-design', 'web-design-guidelines']

export interface Agent extends AgentSetup {
  id: string
  name: string
  purpose: string
  instructions: string
  model: ModelRef | null
  thinking: ThinkingLevel | null
  tier: string | null
  look: AgentLook | null
  memory: boolean
  builtin: AgentBuiltin | null
  createdAt: number
  updatedAt: number
}

export type AgentInput = Partial<Omit<Agent, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>>

export interface AgentActivity {
  jobs: number
  failed: number
  lastAt: number
  days: number[]
  running: number
  current?: string
}

export type AgentChangeSource = 'app' | 'chat' | 'mcp' | 'file' | 'cloth'

export type AgentSnapshot = Omit<Agent, 'id' | 'createdAt' | 'updatedAt'>

export interface AgentVersion {
  id: string
  agentId: string
  version: number
  at: number
  action: 'created' | 'saved' | 'edited' | 'rolled back' | 'deleted' | 'restored'
  source: AgentChangeSource
  by: string | null
  changes: string[]
  note: string | null
  snapshot: AgentSnapshot
}

export interface AgentChangeOrigin {
  source: AgentChangeSource
  by?: string | null
  note?: string | null
}

export type AgentJobEvent = { type: 'job'; agentId: string; state: 'start' | 'done' | 'failed'; description: string }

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
