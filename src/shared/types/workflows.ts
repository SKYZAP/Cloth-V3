export type WorkflowNodeType =
  | 'trigger'
  | 'llm'
  | 'agent'
  | 'rag'
  | 'web'
  | 'skill'
  | 'tool'
  | 'http'
  | 'transform'
  | 'condition'
  | 'loop'
  | 'approval'
  | 'subworkflow'
  | 'output'

export interface WorkflowNode {
  id: string
  type: WorkflowNodeType
  position: { x: number; y: number }
  data: Record<string, any> & { key: string; label?: string }
}

export interface WorkflowEdge {
  id: string
  source: string
  target: string
  sourceHandle?: string | null
  targetHandle?: string | null
}

export interface Workflow {
  id: string
  name: string
  description: string
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  cron: string | null
  cronEnabled: boolean
  nextRunAt: number | null
  /** Folder the flow works in: agent nodes and JavaScript tools can create files here. */
  workspace: string | null
  /** Set when the flow is an automation: written as a prompt and edited on the automation screen. */
  automation: Automation | null
  createdAt: number
  updatedAt: number
}

/** @deprecated The automation's agent now decides how to report (report_in_chat, notify, save_to_knowledge). Kept so old data reads. */
export type AutomationDelivery = 'chat' | 'notify' | 'knowledge'

/** A flow written as a prompt: one agent step with exactly the tools, servers, knowledge and skills it may use. */
export interface Automation {
  prompt: string
  /** The saved agent it runs as (its instructions and model); null = Cloth. */
  agentId: string | null
  /** Built-in and custom tools, by name. */
  tools: string[]
  /** External MCP servers by id, each with the tools it may call (null = all of them). */
  servers: { id: string; tools: string[] | null }[]
  collectionIds: string[]
  skills: string[]
  /** @deprecated Ignored: the agent picks how to report with its reporting tools. Kept so old data reads. */
  deliver?: AutomationDelivery
  /** @deprecated Ignored (was where results went when `deliver` was 'knowledge'); save_to_knowledge uses `collectionIds`. */
  collectionId?: string | null
  /** Also run when this changes (null = only on its schedule or when run by hand). */
  watch: AutomationWatch | null
  /** May run commands: in a container on a copy of its folder, or here but only these commands (null = no commands). */
  commands: AutomationCommands | null
}

/** What an automation watches: a cheap check (a web page, an MCP tool's answer) every few minutes. (Watching a folder's files was retired.) */
export type AutomationWatch =
  | { kind: 'url'; url: string; everyMinutes: number }
  | { kind: 'mcp'; serverId: string; tool: string; args: Record<string, unknown>; everyMinutes: number }
  | { kind: 'file'; path: string; everyMinutes: number }
  | { kind: 'git'; repo: string; event: 'commits' | 'pr_review' | 'ci_failed'; everyMinutes: number }

/**
 * container: a Linux container on a copy of its folder; with `empty`, on a folder of its own that starts empty
 * (kept between runs, under Cloth's data folder) instead of one on this PC.
 */
export type AutomationCommands = { mode: 'container'; image: string; network: boolean; empty?: boolean } | { mode: 'allowlist'; allow: string[] }

/** A command an allowlisted automation may run: it starts with an allowed command and chains nothing else. */
export function commandAllowed(command: string, allow: string[]): boolean {
  const c = command.trim().replace(/\s+/g, ' ')
  if (!c || /[;&|`<>\n]|\$\(/.test(c)) return false
  return allow.some((a) => {
    const p = a.trim().replace(/\s+/g, ' ')
    return !!p && (c === p || c.startsWith(`${p} `))
  })
}

/** An automation drafted from a plain description, for the user to check before saving (nothing is saved). */
export interface AutomationDraft {
  /** 2–5 words, sentence case. */
  name: string
  /** The prompt rewritten as a clear instruction, and what it may use (only things that exist). */
  automation: Automation
  /** 5-field cron in local time (e.g. "30 8 * * 1-5"); null = only on changes or by hand. */
  cron: string | null
  /** A folder named in the description that exists on disk; else null. */
  workspace: string | null
}

export interface AutomationInput {
  name?: string
  automation?: Automation
  cron?: string | null
  cronEnabled?: boolean
  workspace?: string | null
}

export type NodeRunStatus = 'pending' | 'running' | 'waiting' | 'ok' | 'error' | 'skipped'

export interface NodeRunTrace {
  nodeId: string
  key: string
  type: WorkflowNodeType
  status: NodeRunStatus
  input?: unknown
  output?: unknown
  error?: string
  startedAt?: number
  durationMs?: number
  /** Loop nodes: iterations run. Body nodes: times the node ran across iterations. */
  iterations?: number
  /** Retry attempts performed before succeeding or failing. */
  retries?: number
}

export interface WorkflowRun {
  id: string
  workflowId: string
  trigger: 'manual' | 'cron' | 'mcp' | 'change' | 'webhook' | 'file'
  status: 'running' | 'waiting' | 'ok' | 'error'
  input: unknown
  output: unknown
  nodes: NodeRunTrace[]
  error: string | null
  /** Saved completed-node outputs for resuming paused approval nodes or failed runs. */
  checkpoint?: { results: Record<string, { output: unknown; branch?: string }>; waitingNodeId?: string }
  /** The workspace this run used, and the files it created or changed there (absolute paths). */
  workspace?: string | null
  files?: string[]
  /** How an automation's run reported, set when it ends (empty: it had nothing to report). Absent on older runs. */
  reports?: WorkflowRunReport[]
  startedAt: number
  finishedAt: number | null
}

/** One way an automation's run reported: a chat it opened, a notification, or a note saved to Knowledge. */
export type WorkflowRunReport = { kind: 'chat'; chatId: string; title: string } | { kind: 'notify'; title?: string } | { kind: 'knowledge'; collection: string; title: string }

/** A run at a glance, for the Flows overview. */
export interface WorkflowRunSummary {
  id: string
  workflowId: string
  trigger: WorkflowRun['trigger']
  status: WorkflowRun['status']
  startedAt: number
  durationMs: number | null
  /** Steps that ran. */
  steps: number
  error: string | null
  /** Label of the step that failed. */
  failedStep: string | null
}

export interface WorkflowOverview {
  /** Per flow: its last 10 runs (newest first) and its scheduled runs in the next 7 days. */
  flows: { id: string; runs: WorkflowRunSummary[]; upcoming: number[] }[]
  /** The latest runs across every flow, newest first. */
  recent: WorkflowRunSummary[]
}

export type WorkflowEvent =
  | { type: 'run'; run: WorkflowRun }
  /**
   * An automation finished (`chatId` when its agent reported in a chat). `notify` when its agent asked for a desktop
   * notification (then `title` and `summary` are that notification's) or the run failed.
   */
  | { type: 'automation'; workflowId: string; name: string; runId: string; ok: boolean; summary: string; chatId: string | null; notify: boolean; title?: string }
  | { type: 'schedule'; workflowId: string; nextRunAt: number | null }
