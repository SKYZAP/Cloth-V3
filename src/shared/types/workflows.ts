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
  workspace: string | null
  automation: Automation | null
  createdAt: number
  updatedAt: number
}

export type AutomationDelivery = 'chat' | 'notify' | 'knowledge'

export interface Automation {
  prompt: string
  agentId: string | null
  tools: string[]
  servers: { id: string; tools: string[] | null }[]
  collectionIds: string[]
  skills: string[]
  deliver?: AutomationDelivery
  collectionId?: string | null
  watch: AutomationWatch | null
  commands: AutomationCommands | null
}

export type AutomationWatch =
  | { kind: 'url'; url: string; everyMinutes: number }
  | { kind: 'mcp'; serverId: string; tool: string; args: Record<string, unknown>; everyMinutes: number }
  | { kind: 'file'; path: string; everyMinutes: number }
  | { kind: 'git'; repo: string; event: 'commits' | 'pr_review' | 'ci_failed'; everyMinutes: number }

export type AutomationCommands = { mode: 'container'; image: string; network: boolean; empty?: boolean } | { mode: 'allowlist'; allow: string[] }

export function commandAllowed(command: string, allow: string[]): boolean {
  const c = command.trim().replace(/\s+/g, ' ')
  if (!c || /[;&|`<>\n]|\$\(/.test(c)) return false
  return allow.some((a) => {
    const p = a.trim().replace(/\s+/g, ' ')
    return !!p && (c === p || c.startsWith(`${p} `))
  })
}

export interface AutomationDraft {
  name: string
  automation: Automation
  cron: string | null
  workspace: string | null
  steps?: string[]
  tell?: string
  commands?: string[]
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
  iterations?: number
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
  checkpoint?: { results: Record<string, { output: unknown; branch?: string }>; waitingNodeId?: string }
  workspace?: string | null
  files?: string[]
  reports?: WorkflowRunReport[]
  startedAt: number
  finishedAt: number | null
}

export type WorkflowRunReport = { kind: 'chat'; chatId: string; title: string } | { kind: 'notify'; title?: string } | { kind: 'knowledge'; collection: string; title: string }

export interface WorkflowRunSummary {
  id: string
  workflowId: string
  trigger: WorkflowRun['trigger']
  status: WorkflowRun['status']
  startedAt: number
  durationMs: number | null
  steps: number
  error: string | null
  failedStep: string | null
  reports?: WorkflowRunReport[]
}

export type MissedWhy = 'asleep' | 'closed'

export interface MissedRun {
  id: string
  name: string
  count: number
  last: number
  why: MissedWhy
}

export interface WorkflowOverview {
  flows: { id: string; runs: WorkflowRunSummary[]; upcoming: number[] }[]
  recent: WorkflowRunSummary[]
  missed: MissedRun[]
}

export type WorkflowEvent =
  | { type: 'run'; run: WorkflowRun }
  | { type: 'automation'; workflowId: string; name: string; runId: string; ok: boolean; summary: string; chatId: string | null; notify: boolean; title?: string }
  | { type: 'schedule'; workflowId: string; nextRunAt: number | null }
  | { type: 'missed'; missed: MissedRun[]; notify: boolean }
  | { type: 'changed'; workflowId: string }
