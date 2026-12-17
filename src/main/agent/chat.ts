import { basename, join } from 'node:path'
import { squadModel, squadPrompt } from './squads'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { git, repoRoot } from '../panel/git'
import {
  getCurrentSystemMessage,
  isContextOverflow,
  isRecoverableLength,
  isRetryableAssistantError,
  retryDelayMs,
  type AssistantMessage,
  type ImageContent,
  type SystemMessage,
  type TextContent,
  type ToolResultMessage,
  type UserMessage
} from '@earendil-works/pi-ai'
import { Agent, type AgentMessage } from '@earendil-works/pi-agent-core'
import { CLOTH_IDENTITY } from '../providers/runtime'
import type { ChatOrigin, ChatWorktree, ComputerTrace, ContainerSettings, GeneratedImage, JobReport, ImageSize, Permissions, PlanProposal, QuestionRound, ReviewFinding, SharedSkills, SkillMode, SpecWorkflow, StageGate, WorkflowStage } from '@shared/types'
import { FINDINGS_HEAD, findingsLogLines, handoverText, nextFeatureNote, nextStage, specIndexLine, STAGE_NAME, STAGE_OPEN, stageNote, stageText, WORKFLOW_SECTION, workflowSection } from './workflow'
import { appendFeatureLog, cleanupLogLine, cleanupWorkflow, commitWorkflowFinish, copyWorkingChanges, createWorkerTree, finishWorkerTree, parkWorkerTree, removeWorkerTree, WORKTREES_DIR, type MergeResult, type WorkerTree } from './worktrees'
import { checkNote, parseCheckReport, VERIFIER_INSTRUCTIONS } from './checks'
import { maskStaleObservations, stripToolResults, type StrippedResult } from './strip'
import { buildRepoMap } from './repomap'
import { SwarmBlackboard } from './blackboard'
import type { MemoryScopeRef, MemoryStore, SessionSearchIndex } from './memory-store'
import { contextIsGuess, openFix } from '@shared/types'
import { hasLegacyCaps, isPermissions, legacyPermissions, permissionCaps, type LegacyCaps } from '@shared/permissions'
import { agentSlug } from '@shared/mention'
import { normalizeEffort } from '@shared/effort'
import { toolSummary } from '@shared/tool-summary'
import type { Agent as SavedAgent, AgentSetup, AgentTier, SubagentActivity, TodoItem, ApprovalDecision, ChatAttachment, ChatEvent, ChatSession, ChatSetup, ContextSlice, ContextSliceKey, ContextUsage, FileChange, ModelRef, PendingApproval, PendingQuestion, SubagentRun, SubagentSettings, ThinkingLevel, ToolTrace, UiAttachment, UiBlock, UiMessage } from '@shared/types'
import type { ProjectService } from './projects'
import type { AgentService } from './agents'
import type { McpClientService } from '../mcp/client'
import type { SwatchService } from '../swatches/swatches'
import { ChatThemes, type ThemeInput } from './themes'
import { NO_THEME, THEME_DIALS, THEME_PATTERNS, type ChatTheme } from '@shared/chat-themes'
import type { SwatchTrace } from '@shared/swatches'
import { attachmentContent, FILE_OPEN, parseFileBlock } from './attachments'
import type { ContainerService } from './containers'
import type { ApprovalService, CheckpointStore } from './workspace'
import type { LspManager } from './lsp'
import { CODING_RULES, folderNotes, loadRules } from './rules'
import { agentInstruction } from './formatters'
import type { ImageService } from '../images'
import { json, tx } from '../core/db'
import { hostShellNote } from '../core/shell-env'
import { gitBashPath, shellCwd, type BackgroundShells, type ChatTerminals } from './shell'
import { errorMessage, newId, type Ctx } from '../core/context'
import type { ProviderService } from '../providers/providers'
import { DEFAULT_AGENT_TIERS, DEFAULT_SUBAGENTS, type SettingsService } from '../core/settings'
import type { RagService } from '../rag/rag'
import type { SkillService } from '../skills/skills'
import type { WebService } from '../web/web'
import type { CustomToolService } from '../tools/custom'
import { allowedSkill, buildTools, inPlanMode, type ToolDetails, type ToolScope } from './tools'
import { scultaManager } from './sculta'
import { runAsCall } from './workspace'
import { Type } from 'typebox'
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import { computerOffered, type ComputerController } from '../computer/tool'
import { pruneScreenshots } from '../computer/prune'
import { budget, compactedHistory, cutOffEmpty, datedSummaries, estimateHistory, fitToolResults, latestResults, planCompaction, silentEmptyReply, splitSummary, summarize, SUMMARY_OPEN, withSummary } from './compaction'
import { estimateTokens } from '@earendil-works/pi-coding-agent'
import type { UsageService } from '../core/usage'
import type { HubAdmin } from './admin'
import { OPENSPEC_SECTION, openspecSection } from './openspec'
import type { NudgeInput, OpenSpecStepReport, PendingNudge } from '@shared/types'
import type { MergeConfidence } from '@shared/merge'
import { memoryForPrompt } from '@shared/memory'

/** A nudge held for the running agent: its prepared message and what was written, to hand back if the run doesn't take it. */
interface HeldNudge {
  id: string
  input: NudgeInput
  message: UserMessage
}
import { accessLabel, accessOf, capAccess, maxDelegatedAccess, type AgentAccess } from '@shared/access'

/** What a background job starts from: a chat of its own, set up by the chat service. */
export interface JobStart {
  parentId: string
  toolCallId: string
  job: string
  prompt: string
  systemPrompt: string
  model: ModelRef
  thinking: ThinkingLevel | undefined
  access: AgentAccess
  agentId: string | null
  worktree: boolean
}

/** Starts background jobs as chats (the chat service), for the `task` tool. */
export interface JobLauncher {
  start(input: JobStart): Promise<{ chatId: string; title: string; branch: string | null }>
  /** Background jobs a chat started that are still running. */
  running(parentId: string): number
}

/** Moves a chat into a worktree of its own when its agent asks (see ChatWorktrees.isolate). */
export interface WorktreeLauncher {
  /** The chat could move: it changes files in a folder of its own and isn't in a worktree yet. */
  offered(chatId: string): boolean
  start(chatId: string, reason: string): Promise<{ workspace: string; branch: string; base: string; pending: number }>
}

/** What a background job is told: it has a chat of its own, and its report goes back to the agent that started it. */
const JOB_INSTRUCTIONS = (role: SubagentRun['role']) =>
  [
    'You are a background job: an agent in another chat started you with the brief below, and this chat is yours. Work on your own and finish without waiting for anyone; the user can open this chat and reply later.',
    role === 'scout'
      ? 'You only read and search: do not try to change anything.'
      : role === 'verifier'
        ? VERIFIER_INSTRUCTIONS
        : 'Make the changes the job asks for, keeping them minimal.',
    `When done, reply with a report: it is sent back to the agent that started you. Start it with a line \`Result: done\`, \`Result: partly done\` or \`Result: blocked\`, then: ${role === 'scout' ? 'what you found (file paths with line numbers, names, facts)' : 'the files you changed, one line each with what changed'}; the verification you ran and its outcome; open questions or risks ("none" if none). Keep it under ~300 words, no preamble.`
  ].join('\n')

import { UNSLOP } from './unslop'

const SUBAGENT_INSTRUCTIONS = (role: SubagentRun['role']) =>
  role === 'verifier'
    ? ['You are a subagent: another agent delegated this job to you. Work autonomously — you cannot ask the user or the other agent questions.', VERIFIER_INSTRUCTIONS].join('\n')
    : [
    'You are a subagent: another agent delegated this job to you. Work autonomously — you cannot ask the user or the other agent questions.',
    role === 'scout'
      ? 'You are a read-only scout: investigate with the tools you have and do not attempt to change anything. Read the files you need together (read with `paths`); its output is line-numbered, so cite those numbers rather than searching the files again.'
      : 'You are a worker: make the changes the job asks for, keeping them minimal. Each edit may be reviewed by the user.',
    `When done, reply with a report — it is all the other agent will see. Start it with a line \`Result: done\`, \`Result: partly done\` or \`Result: blocked\`, then: ${role === 'scout' ? 'what you found (file paths with line numbers, names, facts)' : 'the files you changed, one line each with what changed'}; the verification you ran and its outcome; open questions or risks ("none" if none). Keep it under ~300 words, no preamble.`
  ].join('\n')

/**
 * Whether a finished stage moves on without the person: a build, and a review with nothing left that must be fixed.
 * Grilling always waits: its decisions and the spec are the person's. (An older chat's Spec stage goes on, as it did.)
 */
export function autoAdvances(gate: StageGate | undefined, flow: SpecWorkflow | null | undefined): boolean {
  if (!gate || !flow || flow.autoContinue === false) return false
  if (gate.stage === 'spec' || gate.stage === 'tickets') return true
  if (gate.stage === 'build') return true
  if (gate.stage === 'review') return !(gate.findings ?? []).some(openFix)
  return false
}

/** The notice a Spec → Ship run sends when it ends: finished, waiting for the person, or failed (null: it went on by itself). */
export function workflowReport(r: { error?: string; finished?: StageGate; onward: boolean; wrapped: boolean; slug: string | null; reply: string }): { title: string; body: string } | null {
  const what = r.slug ? ` (${r.slug})` : ''
  const clipped = (s: string) => (s.length > 180 ? `${s.slice(0, 180)}…` : s)
  if (r.wrapped && !r.error) return { title: `Spec → Ship finished${what}`, body: clipped(r.reply.replace(/\s+/g, ' ').trim()) || 'The feature is built, checked and committed.' }
  if (r.error && (r.finished || r.wrapped)) return { title: `Spec → Ship stopped${what}`, body: clipped(r.error) }
  if (!r.finished || r.onward) return null
  const open = (r.finished.findings ?? []).filter(openFix).length
  const body =
    r.finished.stage === 'review' && open
      ? `${open} finding${open === 1 ? '' : 's'} to fix before shipping still open: pick what to fix.`
      : r.finished.stage === 'grill'
        ? 'The spec is written: approve it to start building.'
        : `${STAGE_NAME[r.finished.stage]} is waiting for your OK.`
  return { title: `Spec → Ship needs you${what}`, body }
}

/** What a subagent's report says it achieved: its first `Result:` line, or undefined without one. */
export function parseOutcome(text: string): SubagentRun['outcome'] {
  const m = /^\s*\**result\**\s*:\s*\**\s*(done|partly done|partially done|blocked)/im.exec(text)
  if (!m) return undefined
  const v = m[1].toLowerCase()
  return v === 'done' ? 'done' : v === 'blocked' ? 'blocked' : 'partial'
}

const SLICE_LABELS: Record<ContextSliceKey, string> = {
  system: 'System prompt',
  tools: 'Tool definitions',
  skills: 'Invoked skills',
  summary: 'Summary',
  user: 'Your messages',
  assistant: 'Replies & thinking',
  toolResults: 'Tool calls & results'
}

const TITLE_SYSTEM = `You name chat conversations for a sidebar. Reply with the title only: 2 to 6 words that say specifically what the conversation is about — the project, task, file or question — in sentence case. No quotes, no trailing punctuation, no emoji, and never generic words like "Chat", "Help", "Question" or "Conversation".`

/** A model's reply turned into a sidebar title (or '' when it gave nothing usable). */
export function cleanTitle(raw: string): string {
  const line =
    raw
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean) ?? ''
  let t = line
    .replace(/[*_`#]+/g, '')
    .replace(/^(title|chat title)\s*[:\-–]\s*/i, '')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/[.!?:;,]+$/, '')
    .trim()
  if (t.length > 60) t = t.slice(0, 60).replace(/\s+\S*$/, '')
  return t
}

/** Sent when an unattended agent reaches its step limit. */
const OUT_OF_STEPS = "You've reached your step limit. Don't call any more tools: finish now with your final answer in the format your instructions ask for, saying what's done and what's left."
const SKILL_OPEN = '<skill-invocation name="'
const SKILL_CLOSE = '</skill-invocation>'
const AGENT_OPEN = '<agent-mention name="'
const AGENT_CLOSE = '</agent-mention>'
const PLAN_OPEN = '<plan-approval mode="'
const PLAN_CLOSE = '</plan-approval>'
/** What the user sees for the message that approves a plan. */
export const PLAN_APPROVED_TEXT = 'Approved the plan'
/** A background job's brief starts with this block (naming the chat that started it). */
const JOB_BRIEF_OPEN = '<job-brief from="'
const JOB_BRIEF_CLOSE = '</job-brief>'
/** The message that brings background jobs' reports back: which jobs (as JSON), then the reports. */
const JOBS_OPEN = '<job-reports jobs="'
const JOBS_CLOSE = '</job-reports>'
/** The most of the reports one message carries; a longer one is cut, and stays whole in its job's chat. */
const JOB_REPORTS_CHARS = 24_000

/** A finished job's report on its way back, with its text for the model. */
export type PendingJobReport = JobReport & { text: string }

/** The message that hands finished background jobs' reports to the agent that started them. */
export function jobReportMessage(reports: PendingJobReport[], now = Date.now()): UserMessage {
  const each = Math.floor(JOB_REPORTS_CHARS / Math.max(1, reports.length))
  const said = { done: 'finished', failed: 'failed', stopped: 'was stopped' } as const
  const body = reports
    .map((r) => {
      const text = r.text.length > each ? `${r.text.slice(0, each)}\n… (cut short here: the whole report is in the job's chat)` : r.text
      const where = r.branch ? ` Its changes are on branch ${r.branch}, in a worktree of its own: the user merges them (or opens a pull request) from its chat.` : ''
      return `Background job "${r.title}" ${said[r.status]}.${where}\n\n${text}`
    })
    .join('\n\n---\n\n')
  const meta = JSON.stringify(reports.map(({ chatId, title, status, branch }) => ({ chatId, title, status, ...(branch ? { branch } : {}) }))).replace(/"/g, '&quot;')
  const text = `${JOBS_OPEN}${meta}">\n${reports.length === 1 ? 'A background job you started has ended' : `${reports.length} background jobs you started have ended`}. Carry on with what this unblocks; when nothing is left, tell the user briefly where things stand.\n\n${body}\n${JOBS_CLOSE}`
  return { role: 'user', content: [{ type: 'text', text }], timestamp: now }
}

/** Which jobs a report message brought back (empty when its list can't be read). */
function parseJobReports(text: string): JobReport[] {
  try {
    const list = JSON.parse(text.slice(JOBS_OPEN.length, text.indexOf('"', JOBS_OPEN.length)).replace(/&quot;/g, '"')) as JobReport[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/** Blocks the user message carries for the model only (never shown as the user's text). */
const hidden = (text: string) => text.startsWith(SKILL_OPEN) || text.startsWith(AGENT_OPEN) || text.startsWith(FILE_OPEN) || text.startsWith(PLAN_OPEN) || text.startsWith(STAGE_OPEN) || text.startsWith(JOB_BRIEF_OPEN) || text.startsWith(JOBS_OPEN)

/** The system prompt section that says which permission mode the chat is in now. */
export const PERMISSIONS_SECTION = 'permissions'

/**
 * What the agent is told about the chat's permission mode. A chat's system prompt is fixed at its
 * first run (it lives in the history), so this goes in a named section that a later system message
 * replaces whenever the mode changes. null = nothing to say (no folder, not planning).
 */
export function permissionSection(p: Permissions, where: { workspace: string | null; container: unknown }): string | null {
  if (p === 'plan') {
    return [
      '## Permissions: Plan mode',
      'This chat is in Plan mode (this replaces anything said earlier about changing files or approvals): you can read and search, but not change files, run commands or use the computer. First explore what you need to understand the task (read the relevant files, search, look things up). Then call `present_plan` once, with a short title and concrete, ordered steps (which files change and how, what to run, how to check it), plus notes for risks or open questions (notes are Markdown and may include a ```mermaid diagram of the change), and, when the change adds or changes states (a status, a workflow, a lifecycle, a UI flow), a state diagram of them, and stop — do not write the plan out again as text. The user approves the plan (the chat then leaves Plan mode and you carry it out) or asks for changes; then revise it and call `present_plan` again. Answer plain questions directly, without a plan.'
    ].join('\n')
  }
  if (!where.workspace) return null
  if (where.container) {
    return p === 'auto'
      ? '## Permissions: Auto\nThis chat is in Auto mode (this replaces anything said earlier about approvals): changes and commands in the container run without asking; the user reviews the changes before they reach their folder.'
      : '## Permissions: Manual\nThis chat is in Manual mode (this replaces anything said earlier about approvals): changes and commands in the container run without asking (nothing in the container counts as risky); the user reviews the changes before they reach their folder.'
  }
  return p === 'auto'
    ? '## Permissions: Auto\nThis chat is in Auto mode (this replaces anything said earlier about approvals): nothing needs approval. File changes, commands and risky actions (deleting or writing outside the workspace, git push / reset --hard / clean, installing packages, downloading from the network, running elevated or changing system settings) all run without asking, and the user can undo file changes. Take risky actions only when the task needs them, and say what you did.'
    : '## Permissions: Manual\nThis chat is in Manual mode (this replaces anything said earlier about approvals): file changes and commands run without asking, and the user can undo changes. Risky actions pause until the user OKs them: deleting or writing outside the workspace, git push / reset --hard / clean, installing packages, downloading from the network, running elevated or changing system settings. Batch risky steps where you can (e.g. one install for all packages) and explain why each is needed. If one is declined, do not retry it or work around it; ask how to proceed.'
}

/** What a chat stores: fileAccess / shell / autoApprove are worked out from `permissions`, never stored. */
type SessionConfig = Omit<ChatSession, 'id' | 'title' | 'createdAt' | 'updatedAt' | 'fileAccess' | 'shell' | 'autoApprove'>
/** Settings for a new or changed chat; the old switches (fileAccess, shell, autoApprove) still work and become a permission mode. */
export type SessionInput = Partial<SessionConfig> & LegacyCaps

/**
 * The permission mode from the most specific layer that says anything about it: its `permissions`,
 * else its old switches (filled in from the layers under it), else `fallback`.
 */
function resolvePermissions(layers: SessionInput[], where: { workspace: string | null; container: unknown }, fallback: Permissions): Permissions {
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i]
    if (isPermissions(layer.permissions)) return layer.permissions
    if (hasLegacyCaps(layer)) {
      const below = layers.slice(i).reverse().reduce<LegacyCaps>((acc, l) => ({ ...acc, ...definedCaps(l) }), {})
      return legacyPermissions(below, where)
    }
  }
  return fallback
}

const definedCaps = (l: LegacyCaps): LegacyCaps => ({
  ...(l.fileAccess !== undefined ? { fileAccess: l.fileAccess } : {}),
  ...(l.shell !== undefined ? { shell: l.shell } : {}),
  ...(l.autoApprove !== undefined ? { autoApprove: l.autoApprove } : {})
})

/** A config without the old switches (they are derived, never stored). */
function withoutCaps<T extends LegacyCaps>(c: T): Omit<T, 'fileAccess' | 'shell' | 'autoApprove'> {
  const { fileAccess: _f, shell: _s, autoApprove: _a, ...rest } = c
  return rest
}

interface SessionRow {
  id: string
  title: string
  config: string
  preview?: string | null
  created_at: number
  updated_at: number
}

const DEFAULT_CONFIG: SessionConfig = {
  model: null,
  systemPrompt: '',
  collectionIds: [],
  knowledgeEnabled: true,
  skillsEnabled: true,
  webEnabled: false,
  customTools: true,
  workspace: null,
  permissions: 'manual',
  subagents: true,
  codeIntel: true,
  imagesEnabled: true,
  computerUse: false,
  thinking: 'low',
  projectId: null,
  container: null,
  mcpServers: null,
  disabledTools: [],
  skillsOff: [],
  skillsAlways: [],
  agentId: null,
  autoTiers: true,
  contextLimit: null
}

/** The capability switches a chat copies from an agent when it is set up from one (its folder access becomes a permission mode). */
const SETUP_KEYS: (keyof AgentSetup)[] = ['skillsEnabled', 'skillsOff', 'skillsAlways', 'webEnabled', 'customTools', 'subagents', 'codeIntel', 'imagesEnabled', 'knowledgeEnabled', 'collectionIds', 'mcpServers', 'disabledTools']

/**
 * What the Setup panel sets for every chat at once: its tools, skills, servers, knowledge and context
 * limit. Chats set up from an agent keep the agent's own; the rest share one saved setup.
 */
export const SHARED_KEYS = ['skillsEnabled', 'skillsOff', 'skillsAlways', 'webEnabled', 'customTools', 'subagents', 'codeIntel', 'imagesEnabled', 'knowledgeEnabled', 'collectionIds', 'mcpServers', 'disabledTools', 'autoTiers', 'contextLimit'] as const satisfies readonly (keyof SessionConfig)[]
type SharedSetup = Partial<Pick<SessionConfig, (typeof SHARED_KEYS)[number]>>
const SHARED_KV = 'chat.sharedSetup'
/** The reasoning effort last picked for each model ("providerId::modelId"), so a chat on that model starts on it. */
const EFFORT_KV = 'chat.effortByModel'
const modelKey = (m: ModelRef) => `${m.providerId}::${m.modelId}`
const pickShared = (o: Partial<SessionConfig>): SharedSetup => Object.fromEntries(SHARED_KEYS.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])) as SharedSetup

/** An agent's switches as a tool scope (its folder access capped at what the caller has). */
export function agentScope(agent: AgentSetup, base: ToolScope): ToolScope {
  const write = agent.fileAccess === 'write' && base.fileAccess === 'write'
  return {
    ...base,
    skillsEnabled: agent.skillsEnabled,
    skillsOff: agent.skillsOff,
    skillsAlways: agent.skillsAlways,
    webEnabled: agent.webEnabled,
    customTools: agent.customTools,
    codeIntel: agent.codeIntel,
    images: agent.imagesEnabled,
    knowledgeEnabled: agent.knowledgeEnabled,
    collectionIds: agent.collectionIds,
    disabledTools: agent.disabledTools,
    fileAccess: write ? 'write' : 'read',
    shell: !!base.shell && agent.shell,
    // A saved agent is who's working: its memory, and it doesn't delegate to itself.
    ...('id' in agent && typeof agent.id === 'string' ? { agentId: agent.id } : {})
  }
}

export interface AgentRunOptions {
  model: ModelRef
  prompt: string
  systemPrompt?: string
  scope: ToolScope
  thinking?: ThinkingLevel
  history?: AgentMessage[]
  signal?: AbortSignal
  maxTurns?: number
  /** The latest assistant turn, and what the run is doing now and which files it has changed so far. */
  onEvent?: (turn: UiMessage, progress: RunProgress) => void
  /** Tools only this run gets (an automation's reporting tools), on top of what the scope allows. */
  extraTools?: AgentTool<any, ToolDetails>[]
}

export interface RunProgress {
  /** The tool running now (the latest started, when several run at once); null between tools. */
  current: SubagentActivity | null
  /** Workspace files changed so far, in the order they were first changed. */
  files: string[]
}

/** The model and effort a delegated job runs with, and the tier behind them. */
export interface Delegation {
  model: ModelRef
  thinking: ThinkingLevel | undefined
  tier?: AgentTier
  /** Set when the requested tier doesn't exist (it was ignored). */
  note?: string
}

/**
 * Where a delegated job's model and effort come from: the tier the delegating agent asked for
 * (when its chat lets it pick tiers), else the agent's own model and effort, else the agent's tier,
 * else `fallback` (Settings → Subagents, then the chat). A tier without a model uses the chat's.
 */
export function resolveDelegation(input: {
  tierArg?: string
  autoTiers: boolean
  tiers: AgentTier[]
  agent: { model: ModelRef | null; thinking: ThinkingLevel | null; tier?: string | null } | null
  chat: { model: ModelRef; thinking: ThinkingLevel | undefined }
  fallback: { model: ModelRef; thinking: ThinkingLevel | undefined }
  usable: (m: ModelRef | null | undefined) => m is ModelRef
}): Delegation {
  const { chat, usable } = input
  const byId = (id: string | null | undefined) => (id ? input.tiers.find((t) => t.id === id) : undefined)
  const asked = input.autoTiers && input.tierArg ? input.tierArg : undefined
  const explicit = byId(asked)
  const note = asked && !explicit ? `Note: there is no tier "${asked}", so it was ignored.` : undefined
  if (explicit) return { model: usable(explicit.model) ? explicit.model : chat.model, thinking: explicit.thinking ?? chat.thinking, tier: explicit }
  const agent = input.agent
  const own = agent && usable(agent.model) ? agent.model : null
  const tier = byId(agent?.tier)
  const usesTier = !!tier && (!own || !agent?.thinking)
  return {
    model: own ?? (tier ? (usable(tier.model) ? tier.model : chat.model) : input.fallback.model),
    thinking: agent?.thinking ?? (tier ? (tier.thinking ?? chat.thinking) : input.fallback.thinking),
    ...(usesTier ? { tier } : {}),
    ...(note ? { note } : {})
  }
}

/**
 * The `model` a `task` call asked for: "provider/model" or a model id that only one switched-on provider has.
 * Unknown or ambiguous names are ignored with a note, and the job runs on the model it would have had.
 */
export function resolveModelArg(arg: string | undefined, providers: { id: string; enabled: boolean; models: { id: string; embedding?: boolean; image?: unknown }[] }[]): { model?: ModelRef; note?: string } {
  const want = arg?.trim()
  if (!want) return {}
  const chatModels = providers.filter((p) => p.enabled).flatMap((p) => p.models.filter((m) => !m.embedding && !m.image).map((m) => ({ providerId: p.id, modelId: m.id })))
  const slash = want.indexOf('/')
  const exact = slash > 0 ? chatModels.find((m) => m.providerId === want.slice(0, slash) && m.modelId === want.slice(slash + 1)) : undefined
  if (exact) return { model: exact }
  const byId = chatModels.filter((m) => m.modelId === want)
  if (byId.length === 1) return { model: byId[0] }
  return { note: `Note: ${byId.length ? `"${want}" is offered by more than one provider (${byId.map((m) => m.providerId).join(', ')}); give it as provider/model` : `there is no switched-on model "${want}"`}, so the job ran on its usual model.` }
}

/** Calls fn at most once per `ms` with the latest value (the first at once, the last after the wait). */
export function throttle<T>(fn: (v: T) => void, ms: number): ((v: T) => void) & { cancel(): void } {
  let last = 0
  let timer: NodeJS.Timeout | null = null
  let pending: { v: T } | null = null
  const flush = () => {
    timer = null
    if (!pending) return
    const { v } = pending
    pending = null
    last = Date.now()
    fn(v)
  }
  const call = (v: T) => {
    pending = { v }
    if (timer) return
    const wait = last + ms - Date.now()
    if (wait <= 0) flush()
    else timer = setTimeout(flush, wait)
  }
  return Object.assign(call, {
    cancel: () => {
      if (timer) clearTimeout(timer)
      timer = null
      pending = null
    }
  })
}

/** The todo list as the latest successful todo_write left it. */
export function latestTodos(messages: AgentMessage[]): TodoItem[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'toolResult' || m.toolName !== 'todo_write' || m.isError) continue
    const todos = (m.details as { todos?: TodoItem[] } | undefined)?.todos
    if (Array.isArray(todos)) return todos
  }
  return []
}

/** Built-in tools the Tools page can run on their own: they only read. */
export const TRYABLE = ['web_search', 'web_fetch', 'rag_search', 'skill_list', 'sculta_inspect', 'read', 'ls', 'find', 'grep', 'ast_grep']
const FOLDER_TOOLS = ['read', 'ls', 'find', 'grep', 'ast_grep']

/** The most of ~/.cloth/AGENTS.md that goes into a prompt. */
const PERSONAL_NOTES_LIMIT = 12_000

export class AgentRuntime {
  readonly blackboard = new SwarmBlackboard()

  constructor(
    readonly providers: ProviderService,
    private rag: RagService,
    private skills: SkillService,
    private web: WebService,
    private custom: CustomToolService,
    private ws: { approvals?: ApprovalService; checkpoints?: CheckpointStore; lsp?: LspManager; rulesDir?: string; plansDir?: string; formattersDir?: string; images?: ImageService; settings?: SettingsService; mcp?: McpClientService; agents?: AgentService; computer?: ComputerController | null; hub?: HubAdmin; swatches?: SwatchService; background?: BackgroundShells; terminals?: ChatTerminals; memories?: MemoryStore; sessionSearch?: SessionSearchIndex } = {}
  ) {}

  /** Commands chats started with run_in_background. */
  get background(): BackgroundShells | undefined {
    return this.ws.background
  }

  /** Cloth itself for the agent's hub tools: other chats, agents, automations, MCP servers, providers (set once the services exist). */
  attachHub(hub: HubAdmin): void {
    this.ws.hub = hub
  }

  /** Background jobs as chats of their own, for `task` (set by the chat service). */
  attachJobs(jobs: JobLauncher): void {
    this.jobs = jobs
  }
  private jobs: JobLauncher | null = null

  /** Chats moving into a worktree of their own when the agent asks, for `work_in_worktree` (set by the app's services). */
  attachWorktrees(worktrees: WorktreeLauncher): void {
    this.worktrees = worktrees
  }
  private worktrees: WorktreeLauncher | null = null

  /** The chats' terminals, for terminal_read (set once the side panel's terminals exist). */
  attachTerminals(terminals: ChatTerminals): void {
    this.ws.terminals = terminals
  }

  /** Computer use on this machine (set by the app; absent in tests and on unsupported systems). */
  attachComputer(computer: ComputerController | null): void {
    this.ws.computer = computer
  }

  /** A run is over or waits for the user: give the mouse and keyboard back. */
  releaseComputer(owner: string): void {
    void this.ws.computer?.release(owner)
  }

  private computerAvailable(parent: Omit<AgentRunOptions, 'prompt'>): boolean {
    // Plan mode is read-only: no mouse and keyboard either.
    if (!this.ws.computer || !parent.scope.computerUse || inPlanMode(parent.scope)) return false
    try {
      return computerOffered(parent.scope, this.providers.resolve(parent.model).model.input, true)
    } catch {
      return false
    }
  }

  get mcpClients(): McpClientService | undefined {
    return this.ws.mcp
  }

  get memories(): MemoryStore | undefined {
    return this.ws.memories
  }

  get sessionSearch(): SessionSearchIndex | undefined {
    return this.ws.sessionSearch
  }

  /** Saved agents other agents may hand work to by name. */
  delegates(self?: string | null): SavedAgent[] {
    return (this.ws.agents?.list() ?? []).filter((a) => a.id !== self)
  }

  private subagentSettings(): SubagentSettings {
    return this.ws.settings?.get().subagents ?? DEFAULT_SUBAGENTS
  }

  private tiers(): AgentTier[] {
    return this.ws.settings?.get().agentTiers ?? DEFAULT_AGENT_TIERS
  }

  /** The user's starred chat models, as a hint for the `task` tool's model ("; the user's favourites: a/b, c/d"). */
  private starredHint(): string {
    const keys = (this.ws.settings?.get().starredModels ?? []).map((k) => k.replace('::', '/')).slice(0, 8)
    return keys.length ? `; the user's favourites: ${keys.join(', ')}` : ''
  }

  // Subagents running now across every chat, and the tasks waiting for a slot.
  private activeSubagents = 0
  private subagentQueue: (() => void)[] = []

  private async subagentSlot(signal: AbortSignal | undefined, onWait: () => void): Promise<() => void> {
    const limit = Math.max(1, this.subagentSettings().maxParallel)
    if (this.activeSubagents >= limit) {
      onWait()
      await new Promise<void>((resolve, reject) => {
        const go = () => {
          signal?.removeEventListener('abort', cancel)
          resolve()
        }
        const cancel = () => {
          this.subagentQueue = this.subagentQueue.filter((f) => f !== go)
          reject(new Error('Cancelled'))
        }
        signal?.addEventListener('abort', cancel, { once: true })
        this.subagentQueue.push(go)
      })
    }
    this.activeSubagents++
    let released = false
    return () => {
      if (released) return
      released = true
      this.activeSubagents--
      this.subagentQueue.shift()?.()
    }
  }

  async systemPrompt(scope: ToolScope, extra: string): Promise<string> {
    // Immutable cacheable prefix first; volatile session context (date, live doc counts, memory) is appended at the tail
    // so Anthropic / OpenAI / llama.cpp prompt caches stay warm across turns.
    const lines = [
      'You are Cloth, a local developer assistant running inside an offline developer hub.',
      'Be precise and concise. Use Markdown. Prefer showing code over describing it.',
      'For a diagram (a flow, a sequence of calls, states, an architecture, a data model, a timeline), write a ```mermaid code block: it is drawn as a diagram. Use one when a picture shows structure or flow more clearly than text, not by default.',
      '',
      UNSLOP
    ]
    const volatile: string[] = [`Today is ${new Date().toISOString().slice(0, 10)}.`]
    const collections = scope.knowledgeEnabled === false ? [] : this.rag.listCollections().filter((c) => !scope.collectionIds.length || scope.collectionIds.includes(c.id))
    if (collections.length) {
      lines.push(
        '',
        '## Knowledge base',
        'Use `rag_search` whenever the question may be answered by the local knowledge base. Search iteratively: refine queries if results are weak. Ground claims in results and cite them inline as [n] using the numbers from the most recent search. If the knowledge base has nothing relevant, say so.'
      )
      volatile.push('Available knowledge collections:', ...collections.map((c) => `- ${c.name}${c.description ? ` — ${c.description}` : ''} (${c.docCount} docs)`))
    }
    const installed = scope.skillsEnabled || scope.skillsAlways?.length ? await this.skills.list().catch(() => []) : []
    if (scope.skillsEnabled) {
      const skills = installed.filter((s) => allowedSkill(scope, s.name) && !scope.skillsAlways?.includes(s.name))
      if (skills.length) {
        lines.push(
          '',
          '## Skills',
          'Load only the 1–2 skills directly matching the task with `skill_use` (use exact names listed below — never guess uninstalled skill names or load unrelated meta/workflow skills; use `threejs-environments`, not `3d-modeling`, for Three.js/WebGL scenes).',
          ...skills.map((s) => `- ${s.name}: ${s.description}`)
        )
      }
    }
    for (const s of installed.filter((x) => scope.skillsAlways?.includes(x.name))) {
      lines.push('', `## Skill: ${s.name} (always on)`, 'Follow this skill whenever it applies.', '', this.skills.instructions(s))
    }
    const self = scope.agentId ? this.ws.agents?.find(scope.agentId) : null
    if (self?.memory) {
      const notes = memoryForPrompt(this.ws.agents!.readMemory(self.id))
      volatile.push('', '### Your memory', notes ? `Notes you kept from earlier jobs (save new ones with \`remember\`, remove wrong ones with its forget):\n${notes}` : 'You have no notes yet. Save what will matter in later jobs with `remember`.')
    }
    if (scope.webEnabled) {
      lines.push('', '## Web', 'You can search the public web with `web_search` and read pages with `web_fetch`. Prefer the local knowledge base for project-specific questions; use the web for current or external information, and cite web results as [n].')
    }
    if (scope.subagents && !scope.depth) {
      lines.push(
        '',
        '## Subagents',
        'Use `task` to hand a self-contained job to a subagent with its own fresh context — e.g. exploring a large codebase, researching a question across many files or pages, or independent investigations you can run in parallel (call `task` several times in one turn). Don’t send an agent to explore code you will then need to read yourself to make the change: for a change touching a handful of files, read them yourself, since a scout’s report doesn’t save you that reading. access "reader" only reads and searches; "writer" can also edit files; "operator" can also run commands. kind "check" makes it a check that runs finished work (tests, probe scripts, the real app), changes no project files and reports only findings it proved with a command and its output; anything that makes or fixes something is kind "build" (the default). Give the subagent everything it needs in the prompt: it cannot see this conversation. It returns a concise report; relay what matters. Do simple lookups yourself.'
      )
      const named = this.delegates(scope.agentId)
      if (named.length) lines.push('These saved agents can take a job (pass its name as `agent`) when the job matches their purpose:', ...named.map((a) => `- ${a.name}: ${a.purpose || 'no purpose given'}`))
      if (scope.autoTiers && this.tiers().length) {
        lines.push(
          'For multi-step work, plan with `todo_write` first and delegate the steps to agents with `task` (pass `step`). Give each job the cheapest `tier` that gets that step right the first time; when unsure between two tiers, pick the higher.',
          "Write each brief so it stands alone: the agent can't see this chat. Name the files, the constraints, what done looks like and how to check it.",
          "Treat each report as a claim: check the changed files (and rerun the check when it's cheap) before telling the user it's done. If something is wrong, send the job back with the specific defects, at most twice, then rethink the plan or ask the user.",
          'Keep visual and UX design decisions yourself; put the decided design into the brief.'
        )
      }
    }
    const external = this.ws.mcp?.tools(scope) ?? []
    if (external.length) {
      const servers = [...new Set(external.map((t) => t.name.split('__')[1]))]
      lines.push('', '## External tools', `Tools from these MCP servers are available (named mcp__<server>__<tool>): ${servers.join(', ')}.${servers.includes('playwright') ? ' With Playwright you can open pages in a real browser, interact with them and take screenshots — use it to check UI you build (open the page, look at the screenshot or snapshot, fix what is off).' : ''}`)
    }
    if (this.imagesAvailable(scope)) lines.push('', '## Images', 'You can create images with `generate_image` when the user asks for a picture, illustration, logo, mockup or similar. The image appears inline for the user.')
    // A chat's current permission mode is told in its own section (permissionSection), which can change later.
    const planning = inPlanMode(scope) && !!scope.sessionId && !scope.depth
    if (scope.sessionId && !scope.depth) {
      lines.push('', '## Planning', 'For tasks with three or more steps, keep a todo list with `todo_write`: write the plan first, then update it when a step finishes (several items at once is fine) rather than before and after each step. Skip it for simple questions and short changes.')
      if (this.ws.approvals) lines.push('When you need a decision, a preference or information only the user has before you can continue, ask with the `ask_user` tool (offer options when you can) instead of guessing or ending your reply with questions — the user answers in the chat and you carry on with the answer. Ask one question per call; call it again for the next one. Do not ask about things you can find out yourself.')
    }
    if (scope.workspace) {
      // The same rules the tools are built with (buildTools): outside a chat, changes and commands need approval up front, an allowlist or a container.
      const unattended = !scope.sessionId
      const autoEdits = !!scope.autoApprove && scope.autoApprove() !== 'none'
      // Auto or Manual in a chat: changes and commands run without asking (Manual still asks before risky ones).
      const autoAll = !unattended && !!scope.autoApprove && scope.autoApprove() === 'all'
      const writable = scope.fileAccess === 'write' && (!!scope.sessionId || autoEdits)
      const shell = scope.shell && (scope.sessionId || scope.commandAllow?.length || scope.container) ? (scope.container || process.platform !== 'win32' ? 'bash' : 'powershell') : null
      lines.push(
        '',
        '## Workspace',
        scope.container
          ? `You work in an isolated copy of ${scope.container.folder ? `the user's folder ${scope.container.folder}` : 'an empty workspace'}, inside a Linux container (image ${scope.container.image}) where it is mounted at /workspace. Tool paths are relative to the workspace root: write "src/app.ts", never an absolute path. Your file changes stay in the copy until the user reviews them and applies them to their folder, so work freely — but say what you changed when you finish. Dependencies (node_modules, .venv) are not copied: install them in the container when you need them.`
          : `The workspace root is ${scope.workspace}. Tool paths are relative to that root: write "src/app.ts", never "${basename(scope.workspace)}/src/app.ts" or an absolute path. Nothing outside the workspace is accessible.`,
        'Explore with ls, find (glob) and grep, and read files with read before changing or quoting them. Work in few steps: when you already know which files you need, read them together (read with `paths`), and make independent calls (reads, searches, separate edits) in the same turn rather than one per turn; read output is line-numbered, so cite lines from it instead of searching again. Don’t re-read a file you just wrote or edited unless a tool said it changed. For code structure (calls, definitions, usages) prefer ast_grep: patterns are code with $NAME / $$$ARGS placeholders, e.g. `fetch($URL, $$$REST)`. To see what changed in a git repository (uncommitted work, or against a branch or commit), use git_diff.',
        writable
          ? unattended
            ? 'You can change files: use ast_edit for mechanical refactors across many places, edit for targeted changes to existing files (exact text replacement) and write for new files or full rewrites. Nobody is watching this run, so changes are made without asking: keep them minimal and focused on the task, and say what you changed when you finish.'
            : autoAll
              ? 'You can change files: use ast_edit for mechanical refactors across many places (renames, API migrations), edit for targeted changes to existing files (exact text replacement) and write for new files or full rewrites. Changes are applied without asking (the user can undo each one), so keep them minimal and focused on the request, and say what you changed when you finish.'
              : 'You can change files: use ast_edit for mechanical refactors across many places (renames, API migrations), edit for targeted changes to existing files (exact text replacement) and write for new files or full rewrites. The user reviews each change as a diff and may decline it — if a change is declined, do not retry it; ask what they would like instead. Keep changes minimal and focused on the request.'
          : planning
            ? 'Access is read-only in Plan mode: you cannot create or modify files or run commands. Put the changes in your plan instead.'
            : 'Access is read-only: you cannot create or modify files. If the user asks for changes, show them as code instead.',
        ...(writable
          ? [
              'When you write tests, cover each rule and edge case the request spells out (one test or more per rule), not only the happy path.',
              ...this.formattingLines(scope.workspace, !!shell)
            ]
          : []),
        ...(scope.codeIntel !== false ? ['Use `lsp` for code intelligence (TypeScript/JavaScript, Python, and Go, Rust or C/C++ when their server is installed): go to definition, find references, hover types, outline symbols, and check diagnostics. After you change such files, type errors are reported in the edit or write result — fix them before finishing; don’t run `lsp` diagnostics on a file you just changed, the result already checked it.'] : []),
        ...(shell
          ? [
              scope.container
                ? `You can run commands with bash in the container (working directory /workspace). It is Linux: use its package manager or language tools to install what you need. ${unattended ? 'Nobody is watching this run, so commands run without asking.' : 'Unless the user auto-approves commands, they approve each one, so explain why a command is needed.'}`
                : scope.commandAllow?.length
                  ? `You can run only these commands with ${shell} (working directory = the workspace), each on its own and with any arguments: ${scope.commandAllow.map((c) => `\`${c}\``).join(', ')}. Anything else, or chaining commands with ; && | or redirects, is refused.`
                  : autoAll
                    ? `You can run commands with ${shell} (working directory = the workspace). Commands run without asking; the Permissions section says whether risky ones (deleting or writing outside the workspace, git push / reset --hard / clean, installing packages, downloading from the network, running elevated or changing system settings) wait for the user's OK first. If one is declined, do not retry it or work around it; ask how to proceed.`
                    : unattended
                      ? `You can run commands with ${shell} (working directory = the workspace).`
                      : `You can run commands with ${shell} (working directory = the workspace). The user approves each command, so prefer read-only commands and explain why a command is needed.`,
              ...(!scope.container && hostShellNote() ? [hostShellNote()!] : []),
              ...(scope.container
                ? [
                    'Commands are stopped after 5 minutes unless you pass a larger timeout. Never run servers or other long-running processes in the foreground: start them in the background with output to a log file, listening on 0.0.0.0 (e.g. `nohup npm run dev -- --host 0.0.0.0 > /tmp/dev.log 2>&1 &`), then check they respond (e.g. with curl) and tell the user the port. Cloth opens container servers on the user’s PC automatically.'
                  ]
                : scope.commandAllow?.length
                  ? []
                  : [
                      unattended
                        ? `Commands are stopped after 5 minutes unless you pass a larger timeout. Never run servers or other long-running processes in the foreground: start them in the background with output to a log file (e.g. ${shell === 'bash' ? '`nohup npm run dev > /tmp/dev.log 2>&1 &`' : "`Start-Process npm -ArgumentList 'run','dev' -RedirectStandardOutput dev.log`"}), then check they respond (e.g. with curl) and tell the user the port.`
                        : 'Commands are stopped after 5 minutes unless you pass a larger timeout. Run servers, watchers and anything else that keeps running with run_in_background: true; it returns an id at once, shell_output reads its new output and shell_stop stops it. Check a server responds before telling the user its port. `cd` carries over from one command to the next while it stays in the workspace.',
                      ...(shell === 'powershell' && gitBashPath() ? ['Git Bash is installed too: the `bash` tool runs bash commands (Unix tools, paths like /c/Users/…). Use whichever fits; both start in the same folder.'] : [])
                    ])
            ]
          : [])
      )
      lines.push(...(await this.codingRulesSection(scope.workspace, writable)))
      // Inject a compact AST Repo Map into the volatile tail so the agent immediately knows the codebase layout.
      const repoMap = await buildRepoMap(scope.workspace, 2400).catch(() => '')
      if (repoMap) volatile.push('', '### Workspace map (key files & symbols)', repoMap)
    }
    if (scope.mcpServers?.length && this.ws.mcp) {
      const deferred = this.ws.mcp.deferredServers(scope)
      if (deferred.length) {
        volatile.push(
          '',
          '### Deferred / starting MCP servers',
          'Call `mcp_discover` to search or load tools from these servers on demand (loaded tools become callable on the very next step):',
          ...deferred.map((s) => `- ${s.name} (${s.state}${s.toolCount ? `, ~${s.toolCount} tools` : ''})`)
        )
      }
    }
    const personal = this.personalNotes()
    if (personal) lines.push('', '## The user’s own instructions', 'From their AGENTS.md in Cloth’s config folder. They apply to every chat; project notes win where the two disagree.', '', personal)
    if (extra.trim()) lines.push('', '## Instructions', extra.trim())
    if (this.ws.memories) {
      const scopes: MemoryScopeRef[] = [{ scope: 'global', scopeId: 'global' }]
      if (scope.projectId) scopes.push({ scope: 'project', scopeId: scope.projectId })
      if (scope.workspace) scopes.push({ scope: 'repo', scopeId: scope.workspace })
      if (scope.agentId) scopes.push({ scope: 'agent', scopeId: scope.agentId })
      const memDigest = this.ws.memories.forPrompt(scopes, 1600)
      if (memDigest) volatile.push('', '### Remembered preferences & facts', memDigest)
    }
    if (volatile.length) lines.push('', '## Session context', ...volatile)
    return lines.join('\n')
  }

  /** ~/.cloth/AGENTS.md: the user's instructions for every chat ('' when there are none). */
  private personalNotes(): string {
    const text = this.ws.settings?.files.readText('AGENTS.md')?.trim() ?? ''
    return text.length > PERSONAL_NOTES_LIMIT ? `${text.slice(0, PERSONAL_NOTES_LIMIT)}\n… (truncated)` : text
  }

  /** What the agent is told about formatters and linters (Settings → Chat → Formatting and linting). */
  private formattingLines(folder: string, shell: boolean): string[] {
    const checks = this.ws.settings?.get().codeChecks
    if (!checks || checks.when === 'off') return []
    if (checks.when === 'cloth') return ['After each write or edit, Cloth runs the folder’s formatters and linters on the changed files and adds what they did and found to the result. Fix what they report before finishing.']
    if (!shell) return []
    const text = agentInstruction(folder, checks, this.ws.formattersDir ?? null)
    return text ? [text] : []
  }

  /** How to write code (agents that can change files) and the folder's AGENTS.md, for any agent working in a folder (rules.ts). */
  private async codingRulesSection(folder: string, writable: boolean): Promise<string[]> {
    const notes = await folderNotes(folder)
    const checked = writable && (await loadRules(folder, this.ws.rulesDir ?? null).catch(() => [])).length > 0
    if (!writable && !notes) return []
    return [
      '',
      '## Coding rules',
      ...(writable ? [`Follow these in all code you write or change.${notes ? ' Where the project notes below disagree, the project notes win.' : ''}`, '', CODING_RULES] : []),
      ...(notes ? ['', notes] : []),
      ...(checked ? ['', 'Changed files are checked against the coding rules: violations the change introduced are reported in the tool result. Fix them before finishing.'] : [])
    ]
  }

  /**
   * Run one built-in tool outside any chat, for the Tools page's Try it. Only tools that read are
   * offered: nobody is there to approve a change or a command.
   */
  async tryTool(name: string, args: Record<string, unknown>, folder: string | null): Promise<string> {
    if (!TRYABLE.includes(name)) throw new Error(`${name} changes things or needs a chat, so it can't be tried here`)
    const scope: ToolScope = { collectionIds: [], knowledgeEnabled: true, skillsEnabled: false, webEnabled: true, customTools: false, workspace: folder, fileAccess: 'read', shell: false, codeIntel: false, subagents: false }
    const tool = this.toolset({ model: { providerId: '', modelId: '' }, scope }).find((t) => t.name === name)
    if (!tool) throw new Error(folder || !FOLDER_TOOLS.includes(name) ? `${name} isn't available` : 'Pick a folder for this tool to look in')
    const out = await tool.execute(`try_${Date.now()}`, args)
    return out.content.map((c) => (c.type === 'text' ? c.text : '[image]')).join('\n')
  }

  private modelHasVision(model: ModelRef): boolean {
    if (!model.providerId || !model.modelId) return false
    try {
      return this.providers.resolve(model).model.input.includes('image')
    } catch {
      return false
    }
  }

  /** The tools an agent with this scope gets, without the ones switched off by name. */
  toolset(parent: Omit<AgentRunOptions, 'prompt'>, usage = false): AgentTool<any, ToolDetails>[] {
    const scope: ToolScope = { ...parent.scope, vision: parent.scope.vision ?? this.modelHasVision(parent.model) }
    const off = new Set(scope.disabledTools ?? [])
    const only = scope.onlyTools ? new Set(scope.onlyTools) : null
    return [
      ...buildTools({ rag: this.rag, skills: this.skills, web: this.web, custom: this.custom, blackboard: this.blackboard, ...(usage ? { usage: this.providers.usage } : {}), ...this.ws }, scope),
      ...(scope.subagents && (scope.depth ?? 0) < 2 ? [this.taskTool(parent)] : []),
      ...(this.imagesAvailable(scope) ? [this.imageTool()] : []),
      ...(this.swatchesAvailable(scope) ? [this.swatchTool(scope)] : []),
      ...(this.lookSwatchAvailable(scope) ? [this.lookSwatchTool(scope)] : []),
      ...(this.mockupsAvailable(scope) ? [this.mockupTool(scope), this.lookTool()] : []),
      ...(this.themesAvailable(scope) ? [this.themeTool()] : []),
      ...(this.worktreeAvailable(scope) ? [this.worktreeTool(scope)] : []),
      ...(this.computerAvailable(parent) ? [this.computerTool(scope)] : []),
      ...(this.ws.mcp?.tools(scope) ?? [])
    ]
      .filter((t) => !off.has(t.name) && (!only || only.has(t.name)))
      .concat(parent.extraTools ?? [])
  }

  /** The tool declarations an agent with this scope is given, as the model sees them. */
  toolDefinitions(scope: ToolScope): string {
    const tools = this.toolset({ model: { providerId: '', modelId: '' }, scope })
    return JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })))
  }

  /**
   * Everything a chat's setup could add to a request, item by item: every tool it could have with its
   * folder settings (switched on or not), its skills, and the knowledge section.
   */
  async setup(scope: ToolScope, servers: string[]): Promise<ChatSetup> {
    const est = (s: string) => Math.ceil(s.length / 4)
    const model = { providerId: '', modelId: '' }
    const live = new Set(this.toolset({ model, scope }).map((t) => t.name))
    const full: ToolScope = { ...scope, webEnabled: true, customTools: true, subagents: true, images: true, skillsEnabled: true, knowledgeEnabled: true, codeIntel: true, disabledTools: [], skillsOff: [], mcpServers: servers, mcpLoaded: new Set(servers) }
    const tools = this.toolset({ model, scope: full }).map((t) => ({
      name: t.name,
      description: t.description,
      tokens: est(JSON.stringify({ name: t.name, description: t.description, parameters: t.parameters })),
      on: live.has(t.name)
    }))
    const skills = (await this.skills.list().catch(() => []))
      .filter((s) => !scope.skillNames || scope.skillNames.includes(s.name))
      .map((s) => ({
        name: s.name,
        description: s.description,
        mode: (scope.skillsOff?.includes(s.name) ? 'off' : scope.skillsAlways?.includes(s.name) ? 'always' : 'auto') as ChatSetup['skills'][number]['mode'],
        listedTokens: est(`- ${s.name}: ${s.description}\n`),
        fullTokens: est(this.skills.instructions(s))
      }))
    const collections = scope.knowledgeEnabled === false ? [] : this.rag.listCollections().filter((c) => !scope.collectionIds.length || scope.collectionIds.includes(c.id))
    const knowledgeTokens = collections.length ? est('## Knowledge base\nUse `rag_search` whenever the question may be answered by the local knowledge base. Search iteratively: refine queries if results are weak. Ground claims in results and cite them inline as [n] using the numbers from the most recent search. If the knowledge base has nothing relevant, say so.') + collections.reduce((n, c) => n + est(`- ${c.name}${c.description ? ` — ${c.description}` : ''} (${c.docCount} docs)\n`), 0) : 0
    return { tools, skills, knowledgeTokens }
  }

  createAgent(opts: Omit<AgentRunOptions, 'prompt'> & { systemPrompt: string }): Agent {
    const { model } = this.providers.resolve(opts.model)
    const agent = new Agent({
      initialState: {
        systemPrompt: opts.systemPrompt,
        model,
        thinkingLevel: model.reasoning ? (opts.thinking ?? 'off') : 'off',
        tools: this.toolset(opts, true),
        messages: opts.history ?? []
      },
      sessionId: opts.scope.sessionId ?? undefined,
      streamFn: (m, ctx, streamOpts) => this.providers.streamSimple(m, ctx, { ...streamOpts, cacheRetention: 'long' }),
      getApiKey: async (providerId) => this.providers.apiKey(providerId) || 'cloth-local',
      identity: CLOTH_IDENTITY,
      maxRetryDelayMs: 60_000,
      toolExecution: 'parallel'
    })
    // Wave-based screenshot pruning (batch = 3) preserves KV prompt cache between waves, plus zero-cost duplicate-read elision.
    agent.transformContext = async (messages) => {
      const pruned = pruneScreenshots(messages, 3, 3)
      return maskStaleObservations(pruned, { maskStale: false }).messages
    }
    this.providers.usage.track(agent)
    return agent
  }

  /** computer: screenshots, mouse and keyboard, after the chat's one-time consent. */
  private computerTool(scope: ToolScope): AgentTool<any, ToolDetails> {
    const approvals = this.ws.approvals
    const chat = scope.computer
    const sessionId = scope.sessionId
    const tool = this.ws.computer!.tool({
      owner: scope.computerOwner ?? sessionId ?? 'run',
      consent:
        chat && sessionId && approvals
          ? {
              granted: () => chat.granted(),
              ask: async (toolCallId, text, signal) => {
                const d = await approvals.request({ sessionId, toolCallId, kind: 'computer', command: text }, signal)
                if (d === 'deny') return false
                chat.grant()
                return true
              }
            }
          : null,
      onStop: () => chat?.stop()
    })
    return tool as unknown as AgentTool<any, ToolDetails>
  }

  private imagesAvailable(scope: ToolScope): boolean {
    return !!scope.images && !scope.depth && !!scope.sessionId && !!this.ws.images?.defaultModel()
  }

  /** generate_image: create an image with the configured image model; the UI shows it inline. */
  private worktreeAvailable(scope: ToolScope): boolean {
    return !!this.worktrees && !!scope.sessionId && !scope.depth && scope.fileAccess === 'write' && !scope.container && !!scope.workspace && this.worktrees.offered(scope.sessionId)
  }

  /** Move this chat into a worktree of its own, when its branch already has changes waiting that aren't its own. */
  private worktreeTool(scope: ToolScope): AgentTool<any, ToolDetails> {
    const worktrees = this.worktrees!
    return {
      name: 'work_in_worktree',
      label: 'Work in a worktree',
      description:
        "Move this chat into a git worktree of its own: a separate checkout on a new branch from the folder's last commit, so your changes stay apart until the user merges them back or opens a pull request. Use it only when `git status` shows changes on the current branch that aren't yours (the user's work in progress, or another chat's) and you're about to change files, so the two don't mix. It's refused when the branch has no changes waiting: then work in the folder. The changes waiting are NOT in the worktree. Call it before you edit anything; don't use it to switch branches.",
      parameters: Type.Object({
        reason: Type.String({ description: 'One sentence for the user: which changes you are keeping apart from, and why' })
      }),
      execute: async (_id, params) => {
        const p = params as { reason: string }
        const r = await worktrees.start(scope.sessionId!, p.reason)
        // Every later tool call this run reads the folder from the scope.
        scope.workspace = r.workspace
        return {
          content: [
            {
              type: 'text',
              text: `This chat now works in a worktree on branch \`${r.branch}\` (from \`${r.base}\`), at ${r.workspace}. The ${r.pending} change${r.pending === 1 ? '' : 's'} waiting in the folder stay there and aren't in this checkout. Tool paths are still relative to the workspace root. Don't switch branches or merge into ${r.base}: the user does that from the chat.`
            }
          ],
          details: {} as ToolDetails
        }
      }
    }
  }

  private imageTool(): AgentTool<any, ToolDetails> {
    const images = this.ws.images!
    return {
      name: 'generate_image',
      label: 'Generate image',
      description:
        'Create an image from a text description with the image model configured in Cloth. The user sees the image inline in the chat, so do not repeat a link. Write a rich prompt: subject, composition, style, lighting, colours, and any text that must appear.',
      parameters: Type.Object({
        prompt: Type.String({ description: 'Detailed description of the image' }),
        size: Type.Optional(Type.Union([Type.Literal('auto'), Type.Literal('1024x1024'), Type.Literal('1536x1024'), Type.Literal('1024x1536')], { description: 'square, landscape or portrait (default auto)' }))
      }),
      execute: async (_id, params, signal, onUpdate) => {
        const p = params as { prompt: string; size?: ImageSize }
        const model = images.defaultModel()
        const base: GeneratedImage = { status: 'generating', prompt: p.prompt, size: p.size ?? 'auto', model: model?.modelId, startedAt: Date.now() }
        onUpdate?.({ content: [{ type: 'text', text: 'Generating…' }], details: { image: base } as unknown as ToolDetails })
        const img = await images.generate({ prompt: p.prompt, size: p.size, signal })
        const image: GeneratedImage = { id: img.id, status: 'complete', prompt: img.prompt, revisedPrompt: img.revisedPrompt, size: img.size, width: img.width, height: img.height, model: img.model, startedAt: base.startedAt }
        const dims = img.width && img.height ? `${img.width}×${img.height} ` : ''
        return {
          content: [{ type: 'text', text: `Generated a ${dims}image with ${img.model}; it is shown to the user.${img.revisedPrompt ? ` The model revised the prompt to: ${img.revisedPrompt}` : ''}` }],
          details: { image } as unknown as ToolDetails
        }
      }
    }
  }

  private themesAvailable(scope: ToolScope): boolean {
    return !!this.ws.settings && !!scope.sessionId && !scope.depth && !scope.disabledTools?.includes('chat_theme') && (!scope.onlyTools || scope.onlyTools.includes('chat_theme'))
  }

  /** chat_theme: list, make, adjust, apply and delete the animated chat backgrounds. */
  private themeTool(): AgentTool<any, ToolDetails> {
    const themes = new ChatThemes(this.ws.settings!)
    const num = (description: string) => Type.Optional(Type.Number({ description }))
    const describe = (t: ChatTheme) => `${t.id}${t.builtin ? ' (built in)' : ''}: "${t.name}", ${t.pattern}, colours ${t.colors.join(' ')}, ${THEME_DIALS.map((k) => `${k} ${t[k]}`).join(', ')}`
    return {
      name: 'chat_theme',
      label: 'Chat theme',
      description:
        'Change the animated background behind Cloth chats when the user asks (a new look, a colour, calmer or livelier, stronger or fainter). action "list" shows every theme, which is on and the strength; "strength" sets how much of the background shows behind the chat (0.1 faint to 1 full, the same for every theme; it also works alongside any other action); "create" makes one from an existing theme (from, default the current one) with your changes; "update" changes one (a built-in theme is copied instead); "apply" switches to one, or to "none" for no background; "delete" removes one the user or you made. Patterns: "flow" (a slow swirling flow field) or "waves" (soft horizontal bands). colors are four #rrggbb from darkest to brightest; keep the darkest near black so text stays readable. Dials: scale 0.5–4 (higher = smaller detail), intensity 0–1 (swirl), speed 0–2 (0 = still), drift 0–0.5, grain 0–0.5, vignette 0–1, brightness -0.6–0.3, blur 0–0.03. Changes show at once.',
      parameters: Type.Object({
        action: Type.Union([Type.Literal('list'), Type.Literal('create'), Type.Literal('update'), Type.Literal('apply'), Type.Literal('delete'), Type.Literal('strength')]),
        id: Type.Optional(Type.String({ description: 'The theme to update, apply or delete (its id or name); "none" with apply turns the background off' })),
        from: Type.Optional(Type.String({ description: 'create: the theme to start from (default the current one)' })),
        name: Type.Optional(Type.String({ description: 'create: required, 1–4 words. update: renames' })),
        pattern: Type.Optional(Type.Union(THEME_PATTERNS.map((p) => Type.Literal(p)), { description: 'flow: a turbulent field; waves: soft bands; mesh: large blended blobs; swirl: dithered spiral arms; halftone: a dot screen' })),
        colors: Type.Optional(Type.Array(Type.String(), { minItems: 4, maxItems: 4, description: 'Four #rrggbb, darkest first' })),
        scale: num('0.5–4'),
        intensity: num('0–1'),
        speed: num('0–2'),
        drift: num('0–0.5'),
        grain: num('0–0.5'),
        vignette: num('0–1'),
        brightness: num('-0.6–0.3'),
        blur: num('0–0.03'),
        strength: num('How much of the background shows behind the chat, 0.1–1 (for every theme)'),
        apply: Type.Optional(Type.Boolean({ description: 'create/update: also switch to it (default true)' }))
      }),
      execute: async (_id, params) => {
        const { action, id, from, apply, strength, ...rest } = params as { action: string; id?: string; from?: string; apply?: boolean; strength?: number } & ThemeInput
        const input = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as ThemeInput
        if (action === 'strength' && strength === undefined) throw new Error('strength needs a strength from 0.1 to 1')
        const setStrength = strength !== undefined ? ` Strength is ${themes.setStrength(strength)}.` : ''
        const text = (() => {
          if (action === 'list') {
            const { themes: all, active, strength: now } = themes.list()
            return `Current: ${active}, strength ${now}\n${all.map(describe).join('\n')}`
          }
          if (action === 'strength') return 'The background strength changed.'
          if (action === 'create') {
            if (!input.name) throw new Error('create needs a name')
            const t = themes.create(input as ThemeInput & { name: string }, from, apply !== false)
            return `Made ${describe(t)}${apply !== false ? '. It is on now.' : '.'}`
          }
          if (!id) throw new Error(`${action} needs id`)
          if (action === 'update') {
            const t = themes.update(id, input, apply !== false)
            return `${t.id === id ? 'Updated' : 'Built-in themes stay as they are, so made a copy:'} ${describe(t)}${apply !== false ? '. It is on now.' : '.'}`
          }
          if (action === 'apply') {
            const on = themes.apply(id)
            return on === NO_THEME ? 'The chat background is off.' : `Switched to ${on}.`
          }
          if (action === 'delete') {
            themes.remove(id)
            return `Deleted ${id}.`
          }
          throw new Error(`Unknown action ${action}`)
        })()
        return { content: [{ type: 'text', text: text + setStrength }], details: {} as ToolDetails }
      }
    }
  }

  private swatchesAvailable(scope: ToolScope): boolean {
    return !!this.ws.swatches && !!scope.sessionId && !scope.depth && !scope.disabledTools?.includes('publish_swatch') && (!scope.onlyTools || scope.onlyTools.includes('publish_swatch'))
  }

  private lookSwatchAvailable(scope: ToolScope): boolean {
    return !!this.ws.swatches && !!scope.sessionId && !scope.depth && !scope.disabledTools?.includes('look_at_swatch') && (!scope.onlyTools || scope.onlyTools.includes('look_at_swatch'))
  }

  /** publish_swatch: save a page the user can open in Cloth and, with network sharing on, on their other devices. */
  private swatchTool(scope: ToolScope): AgentTool<any, ToolDetails> {
    const swatches = this.ws.swatches!
    return {
      name: 'publish_swatch',
      label: 'Publish swatch',
      description:
        'Publish a swatch: a self-contained interactive app, page, 3D model, diagram, document or SVG that opens live in Cloth (chat side panel + Swatches library) and on LAN devices when network sharing is on. Formats: "react" (JSX/TSX component with Tailwind CSS + React 19, lucide-react, recharts, framer-motion, d3, three, lodash via ESM importmap — export default a component), "html" (complete HTML/CSS/JS page), "3d" (Sculta-Pipe 3D script compiled to .glb and shown in an interactive Three.js OrbitControls studio viewer with wireframe/reset/.glb download), "mermaid" (Mermaid diagram with zoom/pan & SVG export), "markdown" (clean formatted document), or "svg" (vector graphic). Interactive "html"/"react" swatches can persist per-swatch state across reloads with `await window.clothStorage.get(key)` / `set(key, val)` / `remove(key)` / `keys()` / `clear()`. Make it responsive for mobile too. To update an existing swatch, pass its `id` with either full `content` OR surgical `patches` (`[{ old, new }]`) to edit without rewriting the whole file. For visual/3D swatches, call `look_at_swatch` after publishing to inspect the live render and fix any lighting, layout, or console issues. Do not paste the content into your reply; the user sees a card for it.',
      parameters: Type.Object({
        title: Type.Optional(Type.String({ description: 'Short name, 2 to 6 words, sentence case (required for a new swatch; optional when updating by id)' })),
        content: Type.Optional(Type.String({ description: 'Full source for a new swatch or complete rewrite (omit when using patches with id)' })),
        patches: Type.Optional(
          Type.Array(
            Type.Object({
              old: Type.String({ description: 'Exact unique substring in the current swatch to replace' }),
              new: Type.String({ description: 'Replacement text' })
            }),
            { description: 'Incremental find-and-replace edits applied to an existing swatch (requires id)' }
          )
        ),
        format: Type.Optional(Type.Union([Type.Literal('html'), Type.Literal('react'), Type.Literal('3d'), Type.Literal('mermaid'), Type.Literal('markdown'), Type.Literal('svg')], { description: 'Default: inferred automatically from content' })),
        id: Type.Optional(Type.String({ description: 'An existing swatch id to update (creates a new saved version)' }))
      }),
      execute: async (_id, params) => {
        const p = params as { title?: string; content?: string; patches?: { old: string; new: string }[]; format?: string; id?: string }
        const sw = swatches.publish({ ...p, sessionId: scope.sessionId ?? null })
        const links = swatches.links(sw.id)
        const network = links.filter((l) => l.kind !== 'local')
        const where = network.length ? ` Other devices on the network can open it at ${network[0].url}.` : ' It opens on this computer; the user can turn on network sharing on the Swatches page to open it on other devices.'
        return {
          content: [{ type: 'text', text: `Published "${sw.title}" (id ${sw.id}, version ${sw.version}, ${sw.format}). The user sees a card to open it.${where}` }],
          details: { swatch: { id: sw.id, title: sw.title, version: sw.version, format: sw.format } } as unknown as ToolDetails
        }
      }
    }
  }

  /** look_at_swatch: render a published swatch or workspace HTML/Three.js scene in a hidden WebGL/WebGPU window and return PNG + console errors. */
  private lookSwatchTool(scope: ToolScope): AgentTool<any, ToolDetails> {
    const swatches = this.ws.swatches!
    const viewSchema = Type.Object({
      label: Type.String({ description: 'Short label for this viewpoint (e.g. "spawn", "corridor", "closeup", "deep-room")' }),
      query: Type.Optional(Type.String({ description: 'URL query string for this view (e.g. "preview=1&view=corridor")' })),
      click: Type.Optional(Type.String({ description: 'Optional CSS selector to click after load before capturing' })),
      settleMs: Type.Optional(Type.Number({ description: 'Wait time in ms after load (100–6000)' }))
    })
    return {
      name: 'look_at_swatch',
      label: 'Look at swatch / 3D render',
      description:
        'Render a published swatch (by id) OR a workspace HTML/Three.js/WebGL/WebGPU file (by relative path) in a hidden browser window and return live screenshot image(s) plus browser console/shader errors. Use `views` (up to 4 viewpoints in one call, e.g. spawn, corridor, close-up, deeper room) to inspect multi-angle 3D walkthroughs in a single step instead of making repeated single-view calls. Batch your visual fixes into 2–3 holistic passes rather than tweaking one constant per screenshot.',
      parameters: Type.Object({
        id: Type.Optional(Type.String({ description: 'Published swatch id (from publish_swatch)' })),
        path: Type.Optional(Type.String({ description: 'Relative path to an HTML file inside the workspace (e.g. "artifacts/backrooms/index.html")' })),
        version: Type.Optional(Type.Number({ description: 'Optional swatch version (defaults to latest; only used with id)' })),
        width: Type.Optional(Type.Number({ description: 'Viewport width in CSS px (320–2560, default 1280)' })),
        height: Type.Optional(Type.Number({ description: 'Viewport height in CSS px (240–2560, default 720)' })),
        query: Type.Optional(Type.String({ description: 'Optional URL query string for a single capture (e.g. "preview=1&seed=42")' })),
        click: Type.Optional(Type.String({ description: 'Optional CSS selector to click after load (e.g. "#enter-floor") before capturing' })),
        settleMs: Type.Optional(Type.Number({ description: 'Wait time in ms after load for WebGL/WebGPU shaders & CDN scripts (100–6000, default 1600–1800)' })),
        views: Type.Optional(Type.Array(viewSchema, { maxItems: 4, description: 'Optional batch of up to 4 viewpoints to capture in one call (overrides top-level query/click per view)' }))
      }),
      execute: async (_id, params) => {
        const p = params as {
          id?: string
          path?: string
          version?: number
          width?: number
          height?: number
          query?: string
          click?: string
          settleMs?: number
          views?: { label: string; query?: string; click?: string; settleMs?: number }[]
        }
        if (!p.id && !p.path) throw new Error('Provide either a swatch id or a workspace HTML path')
        if (!p.id && !scope.workspace) throw new Error('No workspace is open in this chat — pass a swatch id or open a workspace folder first')

        const viewList = p.views?.length
          ? p.views.slice(0, 4)
          : [{ label: '', query: p.query, click: p.click, settleMs: p.settleMs }]
        const maxSide = viewList.length > 1 ? 1024 : 1568
        const content: AgentToolResult<ToolDetails>['content'] = []

        for (const v of viewList) {
          const common = {
            width: p.width,
            height: p.height,
            query: v.query ?? p.query,
            click: v.click ?? p.click,
            settleMs: v.settleMs ?? p.settleMs,
            maxSide
          }
          let png: Buffer
          let errors: string[]
          let header: string
          if (p.id) {
            const shot = await swatches.snapshotSwatch(p.id, { ...common, version: p.version })
            png = shot.png
            errors = shot.errors
            header = `${v.label ? `[${v.label}] ` : ''}Swatch "${shot.title}" (${shot.format}, v${shot.version}) at ${shot.width}×${shot.height}:`
          } else {
            const shot = await swatches.snapshotWorkspaceHtml(scope.workspace!, p.path!, common)
            png = shot.png
            errors = shot.errors
            header = `${v.label ? `[${v.label}] ` : ''}Workspace HTML "${shot.path}" at ${shot.width}×${shot.height}:`
          }
          const errBlock = errors.length ? `\nConsole errors (${errors.length}):\n${errors.map((e) => `- ${e}`).join('\n')}` : '\nConsole errors: none.'
          const visionNote = scope.vision ? '' : '\n(Active model does not accept images; inspect console diagnostics above.)'
          content.push({ type: 'text', text: `${header}${errBlock}${visionNote}` })
          if (scope.vision) content.push({ type: 'image' as const, data: png.toString('base64'), mimeType: 'image/png' })
        }

        return { content, details: {} as ToolDetails }
      }
    }
  }

  private mockupsAvailable(scope: ToolScope): boolean {
    return !!this.ws.swatches && !!scope.sessionId && !scope.depth && !scope.disabledTools?.includes('publish_mockup') && (!scope.onlyTools || scope.onlyTools.includes('publish_mockup'))
  }

  /** publish_mockup: a set of boards (screens) the user sees on a canvas, plays and tweaks; a new version on each call. */
  private mockupTool(scope: ToolScope): AgentTool<any, ToolDetails> {
    const swatches = this.ws.swatches!
    const tweak = Type.Object({
      key: Type.String({ description: 'Identifier the board reads: window.tweaks[key]' }),
      label: Type.String({ description: 'Shown in the Tweaks panel' }),
      kind: Type.Union([Type.Literal('enum'), Type.Literal('boolean'), Type.Literal('range'), Type.Literal('color')]),
      options: Type.Optional(Type.Array(Type.String(), { description: 'enum: 2 to 8 values' })),
      min: Type.Optional(Type.Number()),
      max: Type.Optional(Type.Number()),
      step: Type.Optional(Type.Number()),
      default: Type.Union([Type.String(), Type.Number(), Type.Boolean()], { description: 'Value the board starts with (a #rrggbb hex for color)' })
    })
    return {
      name: 'publish_mockup',
      label: 'Publish mockup',
      description:
        'Publish a mockup: a set of boards (screens or states of a UI) the user sees on a canvas in Cloth, can play full size, tweak and export as PNGs. Use it when the user asks to mock up, visualise or design UI before it is built, or to compare options side by side. ' +
        'Each board is one complete, self-contained HTML page whose root is exactly width × height CSS px (desktop app 1440 × 900, phone 390 × 844); inline CSS and JS, web fonts and CDN libraries are fine; it runs sandboxed. Make it look like the real product, with real copy, not lorem ipsum. Animate with CSS keyframes or a small script where motion matters. ' +
        "Tweaks are levers the user switches in a panel (a state such as working / waiting / done, a count, a toggle, an accent colour): the board reads window.tweaks.<key> when it starts and listens for window.addEventListener('tweaks', e => …) (e.detail holds every value) to re-render. Set interactive true for a board with working controls or animation. " +
        "When the chat's project has a design system, its CSS variables and component classes are already on every board: use them. " +
        'To change a mockup pass its id: give only the boards that change (by name; fields you leave out stay), add new names, or remove names; every call is a new version on the same link. After publishing, check your boards with look_at_mockup and fix what is off. Do not paste the boards into your reply; the user sees a card.',
      parameters: Type.Object({
        title: Type.Optional(Type.String({ description: 'Short name, 2 to 6 words, sentence case (required for a new mockup)' })),
        id: Type.Optional(Type.String({ description: 'An existing mockup to change (from an earlier publish_mockup)' })),
        boards: Type.Array(
          Type.Object({
            name: Type.String({ description: 'Slug, unique in the mockup: lowercase letters, digits, hyphens (e.g. "live", "phone-done")' }),
            title: Type.Optional(Type.String({ description: 'Shown above the board, e.g. "2 · While it works"' })),
            width: Type.Optional(Type.Number({ description: 'CSS px (required for a new board)' })),
            height: Type.Optional(Type.Number({ description: 'CSS px (required for a new board)' })),
            html: Type.Optional(Type.String({ description: 'The whole page (required for a new board)' })),
            interactive: Type.Optional(Type.Boolean({ description: 'Has working controls or animation (default: it has tweaks or a script)' })),
            tweaks: Type.Optional(Type.Array(tweak, { description: 'Up to 12 levers for the Tweaks panel' }))
          }),
          { description: 'Boards to add or change, in canvas order' }
        ),
        remove: Type.Optional(Type.Array(Type.String(), { description: 'Names of boards to take out' }))
      }),
      execute: async (_id, params) => {
        const p = params as { title?: string; id?: string; boards: Record<string, unknown>[]; remove?: string[] }
        const { swatch: sw, mockup } = swatches.publishMockup({ ...p, sessionId: scope.sessionId ?? null })
        const boards = mockup.boards.map((b) => `${b.name} (${b.width}×${b.height}${b.tweaks.length ? `, tweaks: ${b.tweaks.map((t) => t.key).join(', ')}` : ''})`).join('; ')
        return {
          content: [{ type: 'text', text: `Published mockup "${sw.title}" (id ${sw.id}, version ${sw.version}${mockup.design ? `, design system ${mockup.design}` : ''}). Boards: ${boards}. The user sees a card to open it. Look at the boards you changed with look_at_mockup before you finish.` }],
          details: { swatch: { id: sw.id, title: sw.title, version: sw.version, format: sw.format, boards: mockup.boards.map((b) => ({ name: b.name, title: b.title })) } } as unknown as ToolDetails
        }
      }
    }
  }

  /** look_at_mockup: render a board in a hidden window and show the model the picture. */
  private lookTool(): AgentTool<any, ToolDetails> {
    const swatches = this.ws.swatches!
    return {
      name: 'look_at_mockup',
      label: 'Look at board',
      description:
        "Render one board of a mockup you published and see it as an image, the way the user will. Use it after publish_mockup to catch clipped or overflowing text, overlaps, broken layout, unreadable contrast and empty areas, then fix them by publishing the board again. Pass width (e.g. 390) to see it at a phone's width, and tweaks to see another state.",
      parameters: Type.Object({
        id: Type.String({ description: 'The mockup id' }),
        board: Type.String({ description: 'The board name' }),
        width: Type.Optional(Type.Number({ description: "CSS px; default the board's width" })),
        height: Type.Optional(Type.Number({ description: "CSS px; default the board's height" })),
        tweaks: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Boolean()]), { description: 'Tweak values to render with (others keep their defaults)' }))
      }),
      execute: async (_id, params) => {
        const p = params as { id: string; board: string; width?: number; height?: number; tweaks?: Record<string, unknown> }
        const clamp = (n: number | undefined) => (n === undefined ? undefined : Math.min(4000, Math.max(200, Math.round(n))))
        const shot = await swatches.snapshot(p.id, p.board, { width: clamp(p.width), height: clamp(p.height), tweaks: p.tweaks, maxSide: 1568 })
        const set = p.tweaks && Object.keys(p.tweaks).length ? ` with ${Object.entries(p.tweaks).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')}` : ''
        return {
          content: [
            { type: 'text', text: `Board "${p.board}" at ${shot.width}×${shot.height}${set}:` },
            { type: 'image', data: shot.png.toString('base64'), mimeType: 'image/png' }
          ],
          details: {} as ToolDetails
        }
      }
    }
  }

  /** The `task` tool: run a subagent with a fresh context and a scoped toolset. */
  private taskTool(parent: Omit<AgentRunOptions, 'prompt'>): AgentTool<any, ToolDetails> {
    const tiers = parent.scope.autoTiers ? this.tiers() : []
    const steps = !!parent.scope.sessionId && !parent.scope.depth
    const flowNow = parent.scope.workflow?.()
    // Spec → Ship and OpenSpec wait on every job's report, and a container chat's jobs share its copy: there jobs run in the turn.
    const guided = (!!flowNow && flowNow.stage !== 'done') || (!!parent.scope.openspec?.() && parent.scope.openspec()!.step !== 'done')
    const background = !!this.jobs && steps && !parent.scope.container && !guided
    // A job that changes files can work in a git copy of its own (Spec → Ship's build and review stages always do).
    const isolation = maxDelegatedAccess(this.subagentSettings()) !== 'reader' && !!parent.scope.workspace && !parent.scope.container && flowNow?.stage !== 'build' && flowNow?.stage !== 'review'
    return {
      name: 'task',
      label: 'Subagent',
      description:
        maxDelegatedAccess(this.subagentSettings()) !== 'reader'
          ? 'Run a subagent on a self-contained job with its own fresh context and return its report. access sets what a plain job may do: "reader" (default) reads and searches but changes nothing; "writer" can also edit files in the workspace; "operator" can also run commands. kind says what the job is: "build" (default) for anything that makes or fixes something, including a fix that a check found; "check" only for a job that tests or reviews finished work by running it and changes no project files (it reports only findings it proved with a command and its output; in Spec → Ship it works in a throwaway copy of the project). The chat’s own access caps all of these. The subagent cannot see this conversation, so put everything it needs in prompt.'
          : 'Run a read-only subagent (a reader) on a self-contained job with its own fresh context and return its report. It can read and search but not change anything. The subagent cannot see this conversation, so put everything it needs in prompt.',
      parameters: Type.Object({
        description: Type.String({ description: 'Short label for the job (3–6 words), shown to the user' }),
        prompt: Type.String({ description: 'Complete instructions: goal, relevant context, and what to report back' }),
        access: Type.Optional(Type.Union([Type.Literal('reader'), Type.Literal('writer'), Type.Literal('operator')], { description: 'What the job may do (default reader)' })),
        kind: Type.Optional(Type.Union([Type.Literal('build'), Type.Literal('check')], { description: 'build (default): makes or fixes something. check: only tests or reviews finished work and changes no project files' })),
        ...(this.delegates(parent.scope.agentId).length ? { agent: Type.Optional(Type.String({ description: `A saved agent to run instead of a plain job: ${this.delegates(parent.scope.agentId).map((a) => a.name).join(', ')}` })) } : {}),
        ...(tiers.length
          ? {
              tier: Type.Optional(
                Type.Union(
                  tiers.map((t) => Type.Literal(t.id)),
                  { description: `The reasoning level (model and effort) the job runs with. Pick the cheapest that gets it right the first time; when unsure between two, pick the higher. ${tiers.map((t) => `${t.id} (${t.name}): ${t.purpose || 'no purpose given'}`).join(' ')}` }
                )
              )
            }
          : {}),
        model: Type.Optional(Type.String({ description: `Optional: the model the job runs on, as provider/model${this.starredHint()}. Only when the user asked for one or the job clearly needs a different model; otherwise leave it out.` })),
        ...(steps ? { step: Type.Optional(Type.Integer({ description: 'Which step of your todo list this work is for.' })) } : {}),
        ...(parent.scope.workflow?.()?.stage === 'build'
          ? { continueFrom: Type.Optional(Type.String({ description: 'Spec → Ship Build only: a branch an earlier worker left unfinished work on (named in its error). The new worker starts from that work instead of from scratch.' })) }
          : {}),
        ...(background
          ? {
              background: Type.Optional(
                Type.Boolean({
                  description:
                    'true: the job runs in the background as a chat of its own (the user can open it and reply) while you carry on. Its report arrives here as a message when it ends, so don’t wait for it or check on it: do other work, and end your turn when nothing else is left. Use it for long jobs, or several at once whose results you don’t need before your next step. Default false: you wait for the report.'
                })
              )
            }
          : {}),
        ...(isolation
          ? {
              worktree: Type.Optional(
                Type.Boolean({
                  description:
                    'true: a job that changes files works in a git copy of its own on a new branch, so jobs running at the same time don’t edit the same checkout. It starts from the last commit: uncommitted changes aren’t in it. A job you wait for is merged back when it ends (kept on its branch if that conflicts); a background job stays on its branch for the user to merge from its chat. Needs a folder in a git repository.'
                })
              )
            }
          : {})
      }),
      execute: async (id, params, signal, onUpdate) => {
        // `role` is what older turns sent (scout, worker, verifier); it maps onto access and kind.
        const p = params as { description: string; prompt: string; access?: AgentAccess; kind?: 'build' | 'check'; role?: SubagentRun['role']; agent?: string; tier?: string; model?: string; step?: number; continueFrom?: string; background?: boolean; worktree?: boolean }
        const cfg = this.subagentSettings()
        const named = p.agent ? this.ws.agents?.byName(p.agent) : null
        if (p.agent && !named) throw new Error(`There is no agent called "${p.agent}". Run a plain job with an access level instead.`)
        // What was asked (a saved agent's own level, else the job's), capped by Settings → Subagents and by what the chat itself may do.
        const asked: AgentAccess = named ? accessOf(named) : (p.access ?? (p.role === 'worker' ? 'operator' : 'reader'))
        const chatAccess: AgentAccess = parent.scope.fileAccess !== 'write' ? 'reader' : parent.scope.shell ? 'operator' : 'writer'
        const limit = capAccess(maxDelegatedAccess(cfg), chatAccess)
        const access = capAccess(asked, limit)
        const why = limit === chatAccess && chatAccess !== maxDelegatedAccess(cfg) ? (chatAccess === 'reader' ? 'this chat can only read right now' : 'this chat can’t run commands') : 'Settings → Subagents limits what delegated jobs may do'
        // Asking for more than may be given is refused with the reason, so the agent can plan around it instead of being quietly capped.
        if (!named && p.access && access !== p.access) {
          throw new Error(`A job from this chat can be at most a ${accessLabel(limit)} (${why}), so access "${p.access}" isn’t allowed. Ask for "${limit}"${limit === 'reader' ? '' : ' or less'}, or tell the user what you’d need.`)
        }
        const capped = named && access !== asked ? `Ran as a ${accessLabel(access)} rather than the agent’s own ${accessLabel(asked)}: ${why}.` : ''
        if (p.background && !background) throw new Error('Background jobs aren’t available here: run it without background, and wait for its report.')
        if (p.worktree && !isolation) throw new Error('A worktree of its own isn’t available here: run it without worktree.')
        // A check runs things, so it needs a chat that may run commands; without that it is a reader.
        const verify = !named && (p.kind === 'check' || p.role === 'verifier') && !!parent.scope.shell && !!parent.scope.workspace
        const role: SubagentRun['role'] = verify ? 'verifier' : access === 'reader' ? 'scout' : 'worker'
        const nextDepth = (parent.scope.depth ?? 0) + 1
        // Bounded recursive delegation: depth-1 worker leads may delegate leaf scout/verifier sub-tasks (depth 2), never deeper.
        const canRecurse = nextDepth < 2 && !!parent.scope.subagents && role === 'worker'
        let scope: ToolScope = {
          ...parent.scope,
          depth: nextDepth,
          subagents: canRecurse,
          ...(role === 'scout' ? { fileAccess: 'read' as const, shell: false } : role === 'verifier' ? { fileAccess: 'read' as const, shell: true } : { fileAccess: 'write' as const, shell: access === 'operator' && !!parent.scope.shell })
        }
        if (named) {
          scope = { ...agentScope(named, scope), depth: nextDepth, subagents: canRecurse }
          if (named.mcpServers && this.ws.mcp) {
            scope.mcpServers = this.ws.mcp.chatServers(named.mcpServers)
            await this.ws.mcp.ensure(scope.mcpServers)
          }
        }
        // Spec → Ship reviewers read the change and the spec: no browser, web, knowledge, MCP or custom tools to wander into.
        if (parent.scope.workflow?.()?.stage === 'review' && role === 'scout') {
          scope = { ...scope, mcpServers: [], webEnabled: false, knowledgeEnabled: false, customTools: false, computerUse: false, images: false }
        }
        const usable = (m: ModelRef | null | undefined): m is ModelRef => !!m && this.providers.list().some((pr) => pr.id === m.providerId && pr.enabled)
        // The tier asked for, the agent's own model and effort, its tier, then Settings → Subagents and the chat.
        // A plain job (no saved agent) goes straight from the tier to Settings → Subagents and the chat.
        const delegation = resolveDelegation({
          tierArg: p.tier,
          autoTiers: !!parent.scope.autoTiers,
          tiers: this.tiers(),
          agent: named ?? null,
          chat: { model: parent.model, thinking: parent.thinking },
          fallback: { model: usable(cfg.model) ? cfg.model : parent.model, thinking: cfg.thinking === 'inherit' ? parent.thinking : cfg.thinking },
          usable
        })
        const { thinking, tier } = delegation
        // A model the call names wins; otherwise checks run on the review model when one is set (a second family catches what the builder's own misses).
        const pinned = resolveModelArg(p.model, this.providers.list())
        const note = [delegation.note, pinned.note].filter(Boolean).join(' ') || undefined
        const model = pinned.model ?? (role === 'verifier' && usable(cfg.reviewModel) ? cfg.reviewModel : delegation.model)
        const todos = steps && typeof p.step === 'number' && Number.isInteger(p.step) ? (parent.scope.todos?.() ?? []) : []
        const step = p.step !== undefined && p.step >= 1 && p.step <= todos.length ? { step: p.step, stepText: todos[p.step - 1].content } : {}
        const base = {
          role,
          access: role === 'verifier' ? ('operator' as const) : access,
          ...(named ? { agent: named.name } : {}),
          description: p.description || named?.name || 'Subagent',
          model: model.modelId,
          ...(tier ? { tier: tier.id, tierName: tier.name } : {}),
          ...step
        }
        // In the background: a chat of its own runs the job and reports back here when it ends; this call returns now.
        if (p.background && this.jobs && parent.scope.sessionId) {
          const most = Math.max(1, cfg.maxParallel)
          const busy = this.jobs.running(parent.scope.sessionId)
          if (busy >= most) throw new Error(`${busy} background job${busy === 1 ? ' is' : 's are'} still running from this chat (at most ${most} at once). Wait for one to report, or run this job without background.`)
          const started = await this.jobs.start({
            parentId: parent.scope.sessionId,
            toolCallId: id,
            job: base.description,
            prompt: p.prompt,
            systemPrompt: [JOB_INSTRUCTIONS(role), tier?.instructions?.trim() ? `Rules for this job (${tier.name} tier):\n${tier.instructions.trim()}` : '', named ? '' : cfg.instructions.trim()].filter(Boolean).join('\n\n'),
            model,
            thinking,
            access: role === 'verifier' ? 'operator' : access,
            agentId: named?.id ?? null,
            worktree: !!p.worktree && role !== 'scout'
          })
          const where = started.branch ? ` It works on branch ${started.branch} in a worktree of its own; the user merges it (or opens a pull request) from its chat.` : ''
          const notes = [note, capped].filter(Boolean).join(' ')
          return {
            content: [{ type: 'text', text: `Started in the background as its own chat ("${started.title}").${where} Its report arrives here as a message when it ends: don’t wait for it or check on it. Carry on with other work, and end your turn when nothing else is left.${notes ? ` (${notes})` : ''}` }],
            details: { subagent: { ...base, blocks: [], running: false, chatId: started.chatId, ...(started.branch ? { branch: started.branch } : {}) } } as unknown as ToolDetails
          }
        }
        // Show the job as an agent run straight away: until its first update it would be a plain tool card.
        onUpdate?.({ content: [{ type: 'text', text: 'Starting…' }], details: { subagent: { ...base, blocks: [], running: true } } as unknown as ToolDetails })
        const release = await this.subagentSlot(signal, () =>
          onUpdate?.({ content: [{ type: 'text', text: 'Queued…' }], details: { subagent: { ...base, blocks: [], running: true, queued: true } } as unknown as ToolDetails })
        )
        const started = Date.now()
        const job = p.description || named?.name || 'Subagent'
        if (named) this.ws.agents?.jobStarted(named.id, job)
        let files: string[] = []
        // Spec → Ship builds tickets in parallel: a worker gets its own git checkout, merged back when it ends (in Review
        // too, where workers fix what the checks proved). A verifier gets a throwaway checkout with the change as it
        // stands, uncommitted files included, and may change anything there for its probes.
        const flow = parent.scope.workflow?.()
        let tree: WorkerTree | null = null
        let treeNote = ''
        const inFlow = flow?.stage === 'build' || flow?.stage === 'review'
        // Asked for in any chat: its own checkout, merged back when it ends, as in Spec → Ship.
        const ownTree = !inFlow && !!p.worktree && role !== 'scout'
        if ((inFlow || ownTree) && (role === 'worker' || role === 'verifier') && scope.workspace && !scope.container) {
          const label = role === 'verifier' ? `check ${p.description || ''}`.trim() : p.description || 'ticket'
          try {
            tree = await createWorkerTree(scope.workspace, WORKTREES_DIR, { slug: inFlow ? flow!.slug : 'job', label, id, from: inFlow && role === 'worker' ? p.continueFrom?.trim() || undefined : undefined, commitDocs: inFlow })
          } catch (err) {
            if (ownTree) {
              release()
              if (named) this.ws.agents?.jobEnded(named.id, job, false)
              throw new Error(`Couldn't make a git copy for the job: ${errorMessage(err)}. Run it without worktree.`)
            }
            treeNote = `Couldn't make a separate git copy (${errorMessage(err)}), so it worked in the chat's folder${role === 'verifier' ? ', changing nothing' : ''}.`
          }
          if (!tree && ownTree) {
            release()
            if (named) this.ws.agents?.jobEnded(named.id, job, false)
            throw new Error('The chat’s folder isn’t in a git repository on a branch, so the job can’t have a worktree. Run it without worktree.')
          }
          if (tree?.missingFrom) treeNote = `There is no branch ${tree.missingFrom} to carry on from (an earlier worker that changed nothing leaves none), so it started from ${tree.base} in its own copy.`
          if (tree && role === 'verifier') await copyWorkingChanges(tree).catch((err) => (treeNote = `Its copy may miss uncommitted changes (${errorMessage(err)}).`))
          if (tree) {
            scope = { ...scope, workspace: tree.workspace, ...(role === 'verifier' ? { fileAccess: 'write' as const } : {}) }
            // Going on by itself, work in its own copy doesn't stop for approvals (risky actions still ask in Manual).
            if (inFlow && flow!.autoContinue !== false) scope = { ...scope, autoApprove: () => 'all' }
          }
        }
        // Live progress for the chat, at most four updates a second.
        const progress = throttle((run: SubagentRun) => onUpdate?.({ content: [{ type: 'text', text: 'Working…' }], details: { subagent: run } as unknown as ToolDetails }), 250)
        const { result, changes } = await runAsCall(id, 'task', signal, () =>
          this.run({
            model,
            prompt: p.prompt,
            systemPrompt: [
              SUBAGENT_INSTRUCTIONS(role),
              tier?.instructions?.trim() ? `Rules for this job (${tier.name} tier):\n${tier.instructions.trim()}` : '',
              tree && role === 'verifier'
                ? `You are working in your own throwaway copy of the project (with the change as it stands, uncommitted files included). Change whatever your probes need: the copy is deleted when you finish and nothing in it is kept.`
                : tree
                ? [
                    `You are working in your own git copy of the project, on branch ${tree.branch}. Don't commit, merge or switch branches: when you finish, Cloth commits your changes and merges them into ${tree.base} itself, and tells the agent that sent you whether that worked.`,
                    tree.from
                      ? `It carries on from earlier unfinished work (${tree.from}), with the latest ${tree.base} already merged in${tree.conflicts?.length ? `. These files have merge conflicts (<<<<<<< / ======= / >>>>>>> markers): resolve them first, keeping both sides' intent: ${tree.conflicts.join(', ')}` : ', cleanly'}.`
                      : ''
                  ]
                    .filter(Boolean)
                    .join(' ')
                : '',
              named ? `You are the "${named.name}" agent. ${named.purpose}` : '',
              named ? named.instructions.trim() : cfg.instructions.trim()
            ]
              .filter(Boolean)
              .join('\n\n'),
            scope,
            thinking,
            signal,
            // A ticket is a whole vertical slice: Build workers get more room than a quick job, and so do checks that drive the app.
            maxTurns: Math.max(1, cfg.maxTurns, tree ? 80 : 0, role === 'verifier' ? 40 : 0),
            onEvent: (turn, now) => {
              files = now.files
              progress({ ...base, blocks: turn.blocks, running: true, ...(turn.usage ? { usage: turn.usage } : {}), ...(now.current ? { current: now.current } : {}), ...(files.length ? { files } : {}) })
            }
          })
        )
          .catch(async (err) => {
            this.providers.usage.tool('task', 'builtin', Date.now() - started, false)
            if (named) this.providers.usage.agentRun(named.id, role, Date.now() - started, false)
            if (named) this.ws.agents?.jobEnded(named.id, job, false)
            if (tree && role === 'verifier') await removeWorkerTree(tree, true).catch(() => undefined)
            else if (tree) {
              const kept = await parkWorkerTree(tree, p.description || 'ticket').catch(() => null)
              if (kept) throw new Error(`${errorMessage(err)}. Its unfinished work is kept on branch ${kept}: start the next worker with continueFrom "${kept}" to carry on from it.`)
            }
            throw err
          })
          .finally(() => {
            if (parent.scope.sessionId) this.blackboard.releaseOwner(parent.scope.sessionId, named?.id || `subagent-d${nextDepth}`)
            progress.cancel()
            release()
          })
        this.providers.usage.tool('task', 'builtin', Date.now() - started, true)
        if (named) this.providers.usage.agentRun(named.id, role, Date.now() - started, true)
        if (named) this.ws.agents?.jobEnded(named.id, job, true)
        for (const c of changes) if (!files.includes(c.path)) files = [...files, c.path]
        // Its own checkout: commit and merge back. Its changes are commits now, so they aren't offered for undo.
        let merged = ''
        if (tree && role === 'verifier') {
          // A check's copy is thrown away: its probes and scratch files never reach the chat's folder.
          await removeWorkerTree(tree, true).catch((err) => console.warn('[cloth] removing a check copy failed:', errorMessage(err)))
          files = []
        } else if (tree) {
          const t = tree
          let m = await finishWorkerTree(t, p.description || 'Ticket').catch((err): MergeResult => ({ merged: false, files: [], error: `Couldn't merge its work: ${errorMessage(err)}. It is kept on branch ${t.branch}.` }))
          if (!m.merged && m.conflicts?.length) {
            if (parent.scope.sessionId) {
              this.blackboard.write(
                parent.scope.sessionId,
                `merge-conflict:${t.branch}`,
                `Branch ${t.branch} conflicted with ${t.base} in: ${m.conflicts.join(', ')}.`,
                'coordinator',
                ['merge-conflict']
              )
            }
            // Auto-invoke a scoped merge-conflict resolver worker once when enabled (default on).
            if (cfg.autoResolveConflicts !== false && !signal?.aborted && parent.scope.workspace) {
              const resolverTree = await createWorkerTree(parent.scope.workspace, WORKTREES_DIR, { slug: 'merge-fix', label: `resolve ${t.branch}`, id: `${id}_fix`, from: t.branch }).catch(() => null)
              if (resolverTree) {
                try {
                  await this.run({
                    model,
                    prompt: `Resolve the git merge conflicts between branch ${t.branch} and ${t.base} in these files: ${m.conflicts.join(', ')}. Preserve the intent of both sides, remove all conflict markers (<<<<<<<, =======, >>>>>>>), and verify there are no syntax/type errors. Do not run git merge or git commit yourself.`,
                    systemPrompt: 'You are Cloth’s automated Merge-Conflict Resolver. Edit only the conflicting files cleanly and keep both sides’ intended behavior intact.',
                    scope: { ...scope, workspace: resolverTree.workspace, depth: 2, subagents: false, fileAccess: 'write' },
                    thinking,
                    signal,
                    maxTurns: 20
                  })
                  const resolved = await finishWorkerTree(resolverTree, `Resolve merge conflict from ${t.branch}`).catch((): MergeResult => ({ merged: false, files: [] }))
                  if (resolved.merged) {
                    m = resolved
                    if (parent.scope.sessionId) {
                      this.blackboard.write(
                        parent.scope.sessionId,
                        `merge-conflict:${t.branch}`,
                        `Auto-resolved merge conflicts in ${resolved.files.join(', ') || 'conflicting files'} and merged ${t.branch} into ${t.base}.`,
                        'merge-resolver',
                        ['merge-conflict', 'resolved']
                      )
                    }
                  }
                } catch {
                  await removeWorkerTree(resolverTree, false).catch(() => undefined)
                }
              }
            }
          }
          merged = m.merged ? (m.files.length ? `Worked in its own git copy; merged into ${t.base} (${m.files.length} file${m.files.length === 1 ? '' : 's'}).` : 'Worked in its own git copy; it changed nothing.') : (m.error ?? 'Not merged.')
          files = m.files
        }
        const report = result.text || '(the subagent finished without a report)'
        const outcome = role === 'verifier' ? undefined : parseOutcome(result.text)
        // A check counts only with its verdict and proof: a report without them is a gap, never a pass.
        const check = role === 'verifier' ? parseCheckReport(result.text) : null
        const notes = [note, capped, treeNote, merged, check ? checkNote(check) : ''].filter(Boolean)
        const keep = tree ? [] : changes
        const verdict = check ? { verdict: check.verdict, proven: check.findings.length } : {}
        return {
          content: [{ type: 'text', text: notes.length ? `${report}\n\n(${notes.join(' ')})` : report }],
          details: { subagent: { ...base, blocks: result.turn.blocks, running: false, usage: result.turn.usage, ...(files.length ? { files } : {}), ...(outcome ? { outcome } : {}), ...verdict }, ...(keep.length ? { changes: keep } : {}) } as unknown as ToolDetails
        }
      }
    }
  }

  /** Headless agent run (workflows, MCP). Returns the final assistant text and the turn trace. */
  async run(opts: AgentRunOptions): Promise<{ text: string; turn: UiMessage; messages: AgentMessage[] }> {
    // A run that may use the computer holds it under its own name until it ends.
    const owner = opts.scope.computerUse && !opts.scope.depth ? (opts.scope.computerOwner ?? opts.scope.sessionId ?? newId('run_')) : null
    if (owner) opts = { ...opts, scope: { ...opts.scope, computerOwner: owner } }
    try {
      return await this.runAgent(opts)
    } finally {
      if (owner) this.releaseComputer(owner)
    }
  }

  private async runAgent(opts: AgentRunOptions): Promise<{ text: string; turn: UiMessage; messages: AgentMessage[] }> {
    const systemPrompt = await this.systemPrompt(opts.scope, opts.systemPrompt ?? '')
    const agent = this.createAgent({ ...opts, systemPrompt })
    // Headless runs (80-turn subagents, Boards, Workflows) get automatic observation masking, compaction & result fitting
    // so long autonomous runs never overflow the model's context window.
    const { model: resolvedModel } = this.providers.resolve(opts.model)
    const windowSize = resolvedModel.contextWindow || 32_768
    const { threshold: headlessThreshold, keep: headlessKeep } = budget(windowSize)
    let headlessCompactedAt = 0
    let headlessRetryAbove = 0
    agent.prepareRequest = async ({ context }, signal) => {
      let ms = context.messages
      let changed = false
      const total0 = estimateHistory(ms, headlessCompactedAt)
      if (total0 > headlessThreshold) {
        const masked = maskStaleObservations(ms, { keepRecentTools: 6, minChars: 1200, maskStale: true })
        if (masked.masked || masked.deduped) {
          ms = masked.messages
          agent.state.messages = ms.slice()
          changed = true
        }
      }
      const total1 = estimateHistory(ms, headlessCompactedAt)
      if (total1 > Math.max(headlessThreshold, headlessRetryAbove) && ms.findLast((m) => m.role !== 'system')?.role === 'toolResult') {
        try {
          const plan = planCompaction(ms, headlessKeep, { steps: true })
          if (plan) {
            const summary = await summarize(this.providers, opts.model, plan.older, { previous: plan.previous, signal, contextWindow: windowSize })
            const kept = compactedHistory(plan, summary)
            headlessCompactedAt = Date.now()
            ms = datedSummaries(kept, headlessCompactedAt)
            agent.state.messages = ms.slice()
            changed = true
            const after = estimateHistory(ms, headlessCompactedAt)
            headlessRetryAbove = after > headlessThreshold ? after + Math.round(windowSize / 10) : 0
          }
        } catch {
          headlessRetryAbove = total1 + Math.round(windowSize / 10)
        }
      }
      const total2 = estimateHistory(ms, headlessCompactedAt)
      const latest = latestResults(ms).reduce((n, m) => n + estimateTokens(m), 0)
      const fitted = total2 > headlessThreshold && latest ? fitToolResults(ms, Math.max(Math.round(windowSize / 10), headlessThreshold - (total2 - latest))) : ms
      return changed || fitted !== ms ? { context: { ...context, messages: fitted === ms ? ms.slice() : fitted } } : undefined
    }
    const startIndex = agent.state.messages.length
    let turns = 0
    const maxTurns = opts.maxTurns ?? 12
    // What it is doing now and the files it has changed, for live progress.
    const running = new Map<string, SubagentActivity>()
    const files: string[] = []
    // At the step limit the agent gets two more turns to stop using tools and answer; only then is it cut off.
    let wrapping = false
    let outOfSteps = false
    agent.subscribe((e) => {
      if (e.type === 'turn_end') {
        turns++
        const continues = e.toolResults.length > 0
        if (continues && turns >= maxTurns + 2) {
          outOfSteps = true
          agent.abort()
        } else if (continues && turns >= maxTurns && !wrapping) {
          wrapping = true
          agent.steer({ role: 'user', content: [{ type: 'text', text: OUT_OF_STEPS }], timestamp: Date.now() })
        }
      }
      if (e.type === 'tool_execution_start') running.set(e.toolCallId, { tool: e.toolName, summary: toolSummary(e.toolName, e.args) })
      if (e.type === 'tool_execution_end') {
        running.delete(e.toolCallId)
        const changes = (e.result as { details?: ToolDetails } | undefined)?.details?.changes
        if (!e.isError && Array.isArray(changes)) for (const c of changes) if (c.path && !files.includes(c.path)) files.push(c.path)
      }
      if (opts.onEvent && (e.type === 'message_end' || e.type === 'tool_execution_start' || e.type === 'tool_execution_end')) {
        const turn = toUiMessages(agent.state.messages.slice(startIndex), agent.state.pendingToolCalls).at(-1)
        if (turn?.role === 'assistant') opts.onEvent(turn, { current: [...running.values()].at(-1) ?? null, files: [...files] })
      }
    })
    opts.signal?.addEventListener('abort', () => agent.abort(), { once: true })
    await agent.prompt(opts.prompt)
    // Transient error & context overflow recovery for headless/subagent runs.
    let headlessOverflowRetried = false
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (opts.signal?.aborted) break
      const lastMsg = agent.state.messages.findLast((m): m is AssistantMessage => m.role === 'assistant')
      if (!lastMsg) break
      const isOverflow = isContextOverflow(lastMsg, windowSize) || isRecoverableLength(lastMsg, resolvedModel.maxTokens || 8192)
      if (isOverflow && !headlessOverflowRetried) {
        headlessOverflowRetried = true
        const trimmed = agent.state.messages.slice(0, -1)
        const plan = planCompaction(trimmed, Math.min(headlessKeep, Math.round(windowSize * 0.25)), { steps: true })
        if (plan) {
          try {
            const summary = await summarize(this.providers, opts.model, plan.older, { previous: plan.previous, signal: opts.signal, contextWindow: windowSize })
            headlessCompactedAt = Date.now()
            agent.state.messages = datedSummaries(compactedHistory(plan, summary), headlessCompactedAt)
            await agent.continue()
            continue
          } catch {
            break
          }
        }
        break
      }
      if (lastMsg.stopReason === 'error' && isRetryableAssistantError(lastMsg)) {
        const delay = retryDelayMs({ baseDelayMs: 1000, maxAgentDelayMs: 15_000 }, attempt)
        await new Promise((r) => setTimeout(r, delay))
        if (opts.signal?.aborted) break
        agent.state.messages = agent.state.messages.slice(0, -1)
        await agent.continue()
        continue
      }
      break
    }
    const messages = agent.state.messages
    const turn = toUiMessages(messages.slice(startIndex)).filter((m) => m.role === 'assistant').at(-1)
    if (outOfSteps) throw new Error(`Ran out of steps: the agent used all ${maxTurns} of its turns without finishing`)
    if (!turn) throw new Error(agent.state.errorMessage || 'Agent produced no response')
    if (turn.error) throw new Error(turn.error)
    const text = turn.blocks.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('\n').trim()
    return { text, turn, messages }
  }
}

export class ChatService {
  private active = new Map<string, Agent>()
  private compacting = new Set<string>()
  /** Summary to reattach when the message carrying it was rewound away. */
  private carry = new Map<string, string>()
  /** Runs before each run of a chat gets ready (nothing by default). */
  beforeRun?: (id: string) => Promise<void>

  constructor(
    private ctx: Ctx,
    private runtime: AgentRuntime,
    private settings: SettingsService,
    private skills: SkillService,
    private usage?: UsageService,
    private approvals?: ApprovalService,
    private checkpoints?: CheckpointStore,
    private projects?: ProjectService,
    private containers?: ContainerService,
    private agents?: AgentService
  ) {
    runtime.attachJobs({ start: (input) => this.startJob(input), running: (parentId) => this.runningJobs(parentId) })
  }

  // ─── Background jobs ──────────────────────────────────────────────────────
  //
  // A job an agent starts with `task` (background) runs as a chat of its own, filed with the chat that started it. When
  // a run there ends, its report goes back: read by that chat's agent at its next step when it is working, else in a
  // run started for it. Reports that arrive close together go in one message.

  /** Background jobs started by this chat that are still running. */
  runningJobs(parentId: string): number {
    return this.jobsOf(parentId).filter((c) => this.isRunning(c.id)).length
  }

  private jobsOf(parentId: string): ChatSession[] {
    return this.list().filter((c) => c.origin?.kind === 'job' && c.origin.parentId === parentId)
  }

  /** Start a background job: a chat of its own (in a worktree of its own when asked), running the brief. */
  async startJob(i: JobStart): Promise<{ chatId: string; title: string; branch: string | null }> {
    const parent = this.get(i.parentId)
    let workspace = parent.workspace
    let worktree: ChatWorktree | null = null
    if (i.worktree) {
      if (!parent.workspace) throw new Error('This chat has no folder, so the job can’t have a worktree. Run it without worktree.')
      const t = await createWorkerTree(parent.workspace, join(this.ctx.dataDir, 'worktrees'), { slug: 'job', label: i.job, id: newId('j'), commitDocs: false })
      if (!t) throw new Error('The chat’s folder isn’t in a git repository on a branch, so the job can’t have a worktree. Run it without worktree.')
      worktree = { root: t.root, dir: t.dir, branch: t.branch, base: t.base, origin: parent.workspace }
      workspace = t.workspace
    }
    // Never more than the chat that started it: its mode (a chat that is planning gives a Reader, below), and `access`.
    const permissions: Permissions = parent.permissions === 'auto' ? 'auto' : 'manual'
    const child = this.create({
      workspace,
      worktree,
      projectId: parent.projectId,
      model: i.model,
      ...(i.thinking ? { thinking: i.thinking } : {}),
      permissions,
      subagents: false,
      computerUse: false,
      systemPrompt: i.systemPrompt,
      collectionIds: parent.collectionIds,
      knowledgeEnabled: parent.knowledgeEnabled,
      skillsEnabled: parent.skillsEnabled,
      webEnabled: parent.webEnabled,
      customTools: parent.customTools,
      codeIntel: parent.codeIntel,
      imagesEnabled: parent.imagesEnabled,
      mcpServers: parent.mcpServers,
      disabledTools: parent.disabledTools,
      skillsOff: parent.skillsOff,
      skillsAlways: parent.skillsAlways,
      origin: { kind: 'job', parentId: parent.id, toolCallId: i.toolCallId, job: i.job, access: i.access }
    })
    if (i.agentId && this.agents?.find(i.agentId)) {
      this.useAgent(child.id, i.agentId)
      // The agent's own setup, but the job's model, mode and nothing below it.
      this.update(child.id, { model: i.model, ...(i.thinking ? { thinking: i.thinking } : {}), permissions, subagents: false, computerUse: false })
    }
    const title = i.job.replace(/\s+/g, ' ').trim().slice(0, 80) || 'Background job'
    this.update(child.id, { title, titleSource: 'user' })
    const brief: UserMessage = {
      role: 'user',
      content: [
        { type: 'text', text: `${JOB_BRIEF_OPEN}${parent.id}">An agent in another chat started this job.${JOB_BRIEF_CLOSE}` },
        { type: 'text', text: i.prompt }
      ],
      timestamp: Date.now()
    }
    this.ctx.emit('chat', { sessionId: child.id, type: 'setup' } satisfies ChatEvent)
    // Getting ready happens in the background too; a job that can't start reports that it failed.
    void this.run(child.id, brief, '').catch((err) => this.jobEnded(child.id, errorMessage(err), false))
    return { chatId: child.id, title, branch: worktree?.branch ?? null }
  }

  /** Jobs stopped because the chat that started them was stopped: they don't report back. */
  private stoppedWithParent = new Set<string>()
  /** External MCP servers already loaded via `mcp_discover` per chat, so deferred tools stay loaded across turns. */
  private loadedMcpServers = new Map<string, Set<string>>()
  /** Waits before a chat is woken by reports, so jobs finishing together arrive in one message. */
  private wakeTimers = new Map<string, NodeJS.Timeout>()
  /** How long reports gather before they wake the chat that started the jobs. */
  wakeDelayMs = 1500

  private jobReports(parentId: string): PendingJobReport[] {
    return this.ctx.kv.get<PendingJobReport[]>(`jobReports:${parentId}`, [])
  }

  private setJobReports(parentId: string, list: PendingJobReport[]): void {
    if (list.length) this.ctx.kv.set(`jobReports:${parentId}`, list)
    else this.ctx.kv.delete(`jobReports:${parentId}`)
  }

  private takeJobReports(parentId: string): PendingJobReport[] {
    const list = this.jobReports(parentId)
    if (list.length) this.setJobReports(parentId, [])
    return list
  }

  /** A run of a job's chat ended: its report goes back to the chat that started it. */
  private jobEnded(id: string, error: string | undefined, stopped: boolean): void {
    let s: ChatSession
    try {
      s = this.get(id)
    } catch {
      return
    }
    const o = s.origin
    if (o?.kind !== 'job') return
    if (this.stoppedWithParent.delete(id)) return
    let parent: ChatSession
    try {
      parent = this.get(o.parentId)
    } catch {
      return
    }
    if (parent.archivedAt) return
    const status: PendingJobReport['status'] = error ? 'failed' : stopped ? 'stopped' : 'done'
    const reply = this.lastReply(id)
    const text = status === 'done' ? reply || '(it finished without a report)' : status === 'failed' ? `It failed: ${error}${reply ? `\n\nIts last reply:\n${reply}` : ''}` : `The user stopped it before it finished.${reply ? `\n\nIts last reply:\n${reply}` : ''}`
    const report: PendingJobReport = { chatId: id, title: s.title, status, branch: s.worktree?.branch ?? null, text }
    this.setJobReports(parent.id, [...this.jobReports(parent.id).filter((r) => r.chatId !== id), report])
    this.wakeSoon(parent.id)
  }

  /** Wake the chat with the reports waiting for it, once they've had a moment to gather. */
  private wakeSoon(parentId: string): void {
    const t = this.wakeTimers.get(parentId)
    if (t) clearTimeout(t)
    this.wakeTimers.set(
      parentId,
      setTimeout(() => {
        this.wakeTimers.delete(parentId)
        void this.wake(parentId)
      }, this.wakeDelayMs)
    )
  }

  private async wake(parentId: string): Promise<void> {
    // Working: its agent takes them at its next step (or they wake it once it ends).
    if (this.busy(parentId)) return
    const reports = this.takeJobReports(parentId)
    if (!reports.length) return
    let parent: ChatSession
    try {
      parent = this.get(parentId)
    } catch {
      return
    }
    if (parent.archivedAt) return
    await this.run(parentId, jobReportMessage(reports), '').catch((err) => {
      // It couldn't start (no model, say): the reports wait for the next message there.
      this.setJobReports(parentId, [...reports, ...this.jobReports(parentId)])
      this.ctx.log('chat', 'waking a chat with job reports failed', errorMessage(err))
    })
  }

  /**
   * Once: Auto became "never asks" and Manual took over what Auto did (asking only before risky
   * actions), so chats, project defaults and the default for new chats saved as Auto move to Manual
   * and keep behaving as before. Returns how many chats moved; later calls do nothing.
   */
  migrateAutoToManual(): number {
    if (this.ctx.kv.get<boolean>('permissions.autoToManual', false)) return 0
    this.ctx.kv.set('permissions.autoToManual', true)
    let moved = 0
    tx(this.ctx.db, () => {
      const setChat = this.ctx.db.prepare('UPDATE sessions SET config = ? WHERE id = ?')
      for (const r of this.ctx.db.prepare('SELECT id, config FROM sessions').all() as { id: string; config: string }[]) {
        const config = json<SessionInput>(r.config, {})
        if (config.permissions !== 'auto') continue
        setChat.run(JSON.stringify({ ...config, permissions: 'manual' }), r.id)
        moved++
      }
      const setProject = this.ctx.db.prepare('UPDATE projects SET defaults = ? WHERE id = ?')
      for (const r of this.ctx.db.prepare('SELECT id, defaults FROM projects').all() as { id: string; defaults: string }[]) {
        const defaults = json<{ permissions?: unknown }>(r.defaults, {})
        if (defaults.permissions === 'auto') setProject.run(JSON.stringify({ ...defaults, permissions: 'manual' }), r.id)
      }
    })
    if ((this.settings.stored().defaultPermissions as unknown) === 'auto') this.settings.update({ defaultPermissions: 'manual' })
    return moved
  }

  list(): ChatSession[] {
    const rows = this.ctx.db.prepare('SELECT id, title, config, preview, created_at, updated_at FROM sessions ORDER BY updated_at DESC').all() as unknown as SessionRow[]
    // Chats from before previews existed get theirs worked out once.
    const missing = rows.filter((r) => r.preview === null || r.preview === undefined)
    if (missing.length) {
      tx(this.ctx.db, () => {
        const fill = this.ctx.db.prepare('UPDATE sessions SET preview = ? WHERE id = ?')
        for (const r of missing) {
          r.preview = previewOf(this.rawMessages(r.id))
          fill.run(r.preview, r.id)
        }
      })
    }
    return rows.map(toSession)
  }

  get(id: string): ChatSession {
    return toSession(this.row(id))
  }

  /** The setup keys a project's defaults decide for its chats. */
  private projectKeys(projectId: string | null): Set<string> {
    const defaults = projectId ? this.projects?.find(projectId)?.defaults : undefined
    return new Set(Object.keys(defaults ?? {}).filter((k) => (defaults as Record<string, unknown>)[k] !== undefined))
  }

  create(config: SessionInput = {}, id = newId('ses_')): ChatSession {
    const now = Date.now()
    const s = this.settings.get()
    // A chat started in a project begins with the project's folder and settings.
    const fromProject: SessionInput = config.projectId && this.projects ? this.projects.chatConfig(config.projectId) : {}
    // New chats start from the shared setup; a project's defaults and anything asked for win over it.
    const shared = this.ctx.kv.get<SharedSetup>(SHARED_KV, {})
    const full: SessionConfig = { ...DEFAULT_CONFIG, model: s.defaultModel, subagents: s.subagents.enabledByDefault, ...shared, ...withoutCaps(fromProject), ...withoutCaps(config) }
    // No folder from the request or a project: the main working folder from setup, while it still exists.
    if (!('workspace' in config) && !config.projectId && !config.container && s.defaultWorkspace && existsSync(s.defaultWorkspace)) full.workspace = s.defaultWorkspace
    // Its permission mode: asked for, else the project's, else the default for new chats.
    full.permissions = resolvePermissions([config, fromProject], full, isPermissions(s.defaultPermissions) ? s.defaultPermissions : 'manual')
    full.access = full.permissions === 'plan' ? (full.access ?? 'manual') : full.permissions
    if (!full.model) full.model = s.defaultModel
    // Its effort: asked for, else the project's, else the one last picked for its model.
    if (config.thinking === undefined && fromProject.thinking === undefined && full.model) full.thinking = this.effortFor(full.model) ?? full.thinking
    this.ctx.db.prepare('INSERT INTO sessions (id, title, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, 'New chat', JSON.stringify(full), now, now)
    return this.get(id)
  }

  /** The effort last picked for a model, if any. */
  effortFor(model: ModelRef): SessionConfig['thinking'] | undefined {
    return this.ctx.kv.get<Record<string, SessionConfig['thinking']>>(EFFORT_KV, {})[modelKey(model)]
  }

  /**
   * What the user picks in a chat carries over to the chats they start next: the model becomes the default chat
   * model (Settings › Models › Chat), Auto or Manual the mode new chats start in, and the effort is kept for that
   * model. Plan mode doesn't carry over: it's for one task. A chat that moves to another model gets the effort last
   * used with it. Returns the patch to apply, with that effort filled in.
   */
  rememberPicks(id: string, patch: SessionInput): SessionInput {
    const s = this.settings.get()
    const cur = this.get(id)
    const out = { ...patch }
    if (patch.model) {
      if (modelKey(patch.model) !== (s.defaultModel ? modelKey(s.defaultModel) : '')) this.settings.update({ defaultModel: patch.model })
      if (patch.thinking === undefined) {
        const kept = this.effortFor(patch.model)
        if (kept && kept !== cur.thinking) out.thinking = kept
      }
    }
    const thinking = patch.thinking
    const model = patch.model ?? cur.model
    if (thinking && model) this.ctx.kv.set(EFFORT_KV, { ...this.ctx.kv.get<Record<string, unknown>>(EFFORT_KV, {}), [modelKey(model)]: thinking })
    // OpenSpec switches its chat to Auto by itself; that isn't a pick.
    const access = patch.openspec ? undefined : patch.permissions === 'auto' || patch.permissions === 'manual' ? patch.permissions : patch.access
    if ((access === 'auto' || access === 'manual') && access !== s.defaultPermissions) this.settings.update({ defaultPermissions: access })
    return out
  }

  /** Change a chat. With `share`, setup changes (tools, skills, servers, knowledge, context limit) also become every other chat's. */
  update(id: string, patch: SessionInput & { title?: string }, opts: { share?: boolean } = {}): ChatSession {
    const cur = this.get(id)
    const { title, fileAccess, shell, autoApprove, ...config } = patch
    const next: SessionConfig = {
      model: cur.model,
      systemPrompt: cur.systemPrompt,
      collectionIds: cur.collectionIds,
      knowledgeEnabled: cur.knowledgeEnabled,
      skillsEnabled: cur.skillsEnabled,
      webEnabled: cur.webEnabled,
      customTools: cur.customTools,
      workspace: cur.workspace,
      extraWorkspaces: cur.extraWorkspaces ?? [],
      permissions: cur.permissions,
      access: cur.access,
      subagents: cur.subagents,
      codeIntel: cur.codeIntel,
      imagesEnabled: cur.imagesEnabled,
      computerUse: cur.computerUse,
      computerConsent: cur.computerConsent,
      thinking: cur.thinking,
      titleSource: cur.titleSource,
      titleTurns: cur.titleTurns,
      projectId: cur.projectId,
      container: cur.container,
      worktree: cur.worktree ?? null,
      mcpServers: cur.mcpServers,
      disabledTools: cur.disabledTools,
      skillsOff: cur.skillsOff,
      skillsAlways: cur.skillsAlways,
      agentId: cur.agentId,
      autoTiers: cur.autoTiers,
      contextLimit: cur.contextLimit,
      origin: cur.origin,
      workflow: cur.workflow ?? null,
      archivedAt: cur.archivedAt ?? null,
      sortOrder: cur.sortOrder ?? null,
      openspec: cur.openspec ?? null,
      ...config
    }
    // Screens that still set the old switches: they become the matching permission mode.
    if (!isPermissions(config.permissions)) next.permissions = cur.permissions
    if (!isPermissions(config.permissions) && hasLegacyCaps({ fileAccess, shell, autoApprove })) {
      next.permissions = legacyPermissions({ fileAccess: fileAccess ?? cur.fileAccess, shell: shell ?? cur.shell, autoApprove: autoApprove ?? cur.autoApprove }, next)
    }
    // Outside Plan mode the access is the mode itself; Plan mode keeps the one to go back to.
    if (next.permissions !== 'plan') next.access = next.permissions
    else if (!next.access) next.access = cur.permissions === 'auto' ? 'auto' : 'manual'
    // Switching computer use off takes back the chat's consent: switched on again, it asks again.
    if (config.computerUse === false) next.computerConsent = false
    // A title set without saying where it came from was typed by the user: AI titles leave it alone.
    if (title !== undefined && config.titleSource === undefined) next.titleSource = 'user'
    // A change to the shared setup (in a chat not set up from an agent) applies to every such chat.
    this.ctx.db.prepare('UPDATE sessions SET title = ?, config = ?, updated_at = ? WHERE id = ?').run(title ?? cur.title, JSON.stringify(next), Date.now(), id)
    // A setup change in a chat not set up from an agent is the setup for every such chat (what a
    // project's defaults decide stays with the project's chats).
    const own = this.projectKeys(next.projectId)
    const sharedPatch = Object.fromEntries(Object.entries(pickShared(config)).filter(([k]) => !own.has(k))) as SharedSetup
    if (opts.share && !next.agentId && config.agentId === undefined && Object.keys(sharedPatch).length) this.shareSetup(id, sharedPatch)
    return this.get(id)
  }

  /** The shared setup's skill switches: what new chats, and every chat not set up from an agent, use. */
  sharedSkills(): SharedSkills {
    const s = { ...DEFAULT_CONFIG, ...this.ctx.kv.get<SharedSetup>(SHARED_KV, {}) }
    return { enabled: s.skillsEnabled, off: s.skillsOff ?? [], always: s.skillsAlways ?? [] }
  }

  /** Set skills Off, Auto or Always in the shared setup (so in every chat it applies to). Turning one on turns skills on. */
  setSharedSkills(names: string[], mode: SkillMode): SharedSkills {
    const cur = this.sharedSkills()
    const these = new Set(names)
    const off = cur.off.filter((n) => !these.has(n))
    const always = cur.always.filter((n) => !these.has(n))
    if (mode === 'off') off.push(...names)
    if (mode === 'always') always.push(...names)
    this.shareSetup('', { skillsOff: off, skillsAlways: always, ...(mode !== 'off' && !cur.enabled ? { skillsEnabled: true } : {}) })
    return this.sharedSkills()
  }

  /** Save this chat's setup settings as the shared default for all default (non-agent) chats. */
  saveAsDefault(id: string): ChatSession {
    const cur = this.get(id)
    const own = this.projectKeys(cur.projectId)
    const sharedPatch = Object.fromEntries(Object.entries(pickShared(cur)).filter(([k]) => !own.has(k))) as SharedSetup
    if (Object.keys(sharedPatch).length) this.shareSetup(id, sharedPatch)
    return this.get(id)
  }

  /** Active chat open on Desktop (for mobile companion session handoff). */
  private activeDesktopId: string | null = null
  private lastDailyGuardrailDay = ''

  setActiveDesktop(id: string | null): void {
    this.activeDesktopId = id
  }

  activeDesktop(): { id: string; title: string } | null {
    if (!this.activeDesktopId) return null
    try {
      const s = this.get(this.activeDesktopId)
      return { id: s.id, title: s.title }
    } catch {
      this.activeDesktopId = null
      return null
    }
  }

  /** Check optional per-run & daily spend guardrails after a turn completes; returns true if autonomous continuation should pause. */
  private checkSpendGuardrails(sessionId: string): boolean {
    const g = this.settings.get().spendGuardrails
    if (!g || (g.runLimitUsd == null && g.dailyLimitUsd == null)) return false
    let pause = false
    if (g.runLimitUsd != null && g.runLimitUsd > 0) {
      const r = this.ctx.db.prepare("SELECT COALESCE(SUM(cost), 0) AS c FROM usage_events WHERE source = 'chat' AND ref = ?").get(sessionId) as { c: number } | undefined
      const runCost = r?.c ?? 0
      if (runCost >= g.runLimitUsd) {
        pause = true
        this.ctx.emit('chat', {
          sessionId,
          type: 'report',
          title: 'Spend guardrail paused autonomous run',
          body: `This chat reached $${runCost.toFixed(2)} (limit $${g.runLimitUsd.toFixed(2)}). Auto-continue was paused.`
        } satisfies ChatEvent)
      }
    }
    if (g.dailyLimitUsd != null && g.dailyLimitUsd > 0) {
      const day = new Date().toISOString().slice(0, 10)
      if (this.lastDailyGuardrailDay !== day) {
        const startOfDay = new Date(`${day}T00:00:00.000Z`).getTime()
        const r = this.ctx.db.prepare('SELECT COALESCE(SUM(cost), 0) AS c FROM usage_events WHERE at >= ?').get(startOfDay) as { c: number } | undefined
        const dailyCost = r?.c ?? 0
        if (dailyCost >= g.dailyLimitUsd) {
          this.lastDailyGuardrailDay = day
          this.ctx.emit('chat', {
            sessionId,
            type: 'report',
            title: 'Daily spend warning',
            body: `Today's spend reached $${dailyCost.toFixed(2)} (warning threshold $${g.dailyLimitUsd.toFixed(2)}).`
          } satisfies ChatEvent)
        }
      }
    }
    return pause
  }

  /** Save setup keys as the shared setup and apply them to every other chat that isn't an agent's (without reordering the chat list). */
  private shareSetup(from: string, patch: SharedSetup): void {
    let changed = 0
    tx(this.ctx.db, () => {
      this.ctx.kv.set(SHARED_KV, { ...this.ctx.kv.get<SharedSetup>(SHARED_KV, {}), ...patch })
      const rows = this.ctx.db.prepare('SELECT id, config FROM sessions WHERE id != ?').all(from) as { id: string; config: string }[]
      const write = this.ctx.db.prepare('UPDATE sessions SET config = ? WHERE id = ?')
      for (const r of rows) {
        const stored = json<SessionInput>(r.config, {})
        if (stored.agentId) continue
        const own = this.projectKeys(stored.projectId ?? null)
        const apply = Object.entries(patch).filter(([k, v]) => !own.has(k) && JSON.stringify((stored as Record<string, unknown>)[k]) !== JSON.stringify(v))
        if (!apply.length) continue
        write.run(JSON.stringify({ ...stored, ...Object.fromEntries(apply) }), r.id)
        changed++
      }
    })
    if (changed) this.ctx.emit('chat', { sessionId: from, type: 'setup' } satisfies ChatEvent)
  }

  /** Sets the list order of chats by hand: `ids` in order get 0, 1, 2…, and `clear` goes back to newest first.
   *  Only the sort key changes: it isn't activity, so the chats' last-updated times stay. */
  reorder(ids: string[], clear: string[] = []): ChatSession[] {
    tx(this.ctx.db, () => {
      const read = this.ctx.db.prepare('SELECT config FROM sessions WHERE id = ?')
      const write = this.ctx.db.prepare('UPDATE sessions SET config = ? WHERE id = ?')
      const set = (id: string, order: number | null) => {
        const row = read.get(id) as { config: string } | undefined
        if (!row) return
        const config = JSON.parse(row.config) as SessionConfig
        if ((config.sortOrder ?? null) === order) return
        config.sortOrder = order
        write.run(JSON.stringify(config), id)
      }
      ids.forEach((id, i) => set(id, i))
      for (const id of clear) set(id, null)
    })
    return this.list()
  }

  remove(id: string): void {
    this.abort(id)
    void this.runtime.background?.stopSession(id, true)
    shellCwd.reset(id)
    this.held.delete(id)
    this.runtime.blackboard.clear(id)
    scultaManager.release(id)
    this.runtime.sessionSearch?.removeSession(id)
    this.ctx.db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
    void this.checkpoints?.removeSession(id)
    void this.containers?.remove(id).catch(() => undefined)
  }

  pendingApprovals(id: string): PendingApproval[] {
    return this.approvals?.list(id) ?? []
  }

  allAttention(): { approvals: PendingApproval[]; questions: PendingQuestion[] } {
    return { approvals: this.approvals?.listAll() ?? [], questions: this.approvals?.listAllQuestions() ?? [] }
  }

  resolveApproval(approvalId: string, decision: ApprovalDecision, reason?: string): void {
    if (!this.approvals) throw new Error('Approvals are not available')
    this.approvals.resolve(approvalId, decision, reason)
  }

  pendingQuestions(id: string): PendingQuestion[] {
    return this.approvals?.listQuestions(id) ?? []
  }

  answerQuestion(questionId: string, answer: string | null): void {
    if (!this.approvals) throw new Error('Questions are not available')
    this.approvals.answer(questionId, answer)
  }

  /** Restore the files one tool call changed, and mark its changes as undone in the history. */
  async undoChange(id: string, toolCallId: string, force = false): Promise<UiMessage[]> {
    if (!this.checkpoints) throw new Error('Checkpoints are not available')
    if (this.isRunning(id)) throw new Error('Wait for the agent to finish before undoing')
    await this.checkpoints.undo(id, toolCallId, force)
    const raw = this.rawMessages(id)
    for (const m of raw) {
      if (m.role !== 'toolResult' || m.toolCallId !== toolCallId) continue
      const details = (m.details ?? {}) as { changes?: FileChange[] }
      if (details.changes) details.changes = details.changes.map((c) => ({ ...c, undone: true }))
    }
    this.saveMessages(id, raw)
    return this.messages(id)
  }

  messages(id: string): UiMessage[] {
    const archived = toUiMessages(this.archive(id)).map((m) => ({ ...m, archived: true }))
    // A chat running now: read its live in-memory messages directly (avoids stale/expensive DB reads mid-turn).
    const active = this.active.get(id)
    const live = active ? active.state.messages : this.rawMessages(id)
    return [...archived, ...toUiMessages(live, active?.state.pendingToolCalls)]
  }

  /** How full the model's context is, and where auto-summarising kicks in. */
  async contextUsage(id: string): Promise<ContextUsage> {
    const session = this.get(id)
    // Keep the model's limit current in the background (throttled; offline providers keep what they had): the meter
    // answers now with what's known, and looks again if the limit changes.
    if (session.model) this.refreshLimits(id, session.model)
    const scope = this.scope(id)
    return this.estimateUsage(id, scope, await this.runtime.systemPrompt(scope, await this.instructions(session)))
  }

  /** Re-read a model's limits from its provider without waiting; a changed context size tells the chat's meter. */
  refreshLimits(id: string, model: ModelRef, force = false): void {
    const before = (() => {
      try {
        return this.runtime.providers.get(model.providerId).models.find((m) => m.id === model.modelId)?.contextWindow
      } catch {
        return undefined
      }
    })()
    void this.runtime.providers
      .refreshModel(model, { force })
      .then((m) => {
        if (m && m.contextWindow !== before) this.ctx.emit('chat', { sessionId: id, type: 'setup' } satisfies ChatEvent)
      })
      .catch(() => undefined)
  }

  /** The context estimate for a system prompt already built (no provider round trip: the model's known window). */
  private estimateUsage(id: string, scope: ToolScope, systemPrompt: string): ContextUsage {
    const session = this.get(id)
    const window = session.model ? this.contextWindow(session.model, session.contextLimit) : null
    const raw = this.rawMessages(id)
    const est = (s: string) => Math.ceil(s.length / 4)
    const parts: Record<ContextSliceKey, number> = { system: 0, tools: 0, skills: 0, summary: 0, user: 0, assistant: 0, toolResults: 0 }
    parts.system = est(systemPrompt)
    parts.tools = est(this.runtime.toolDefinitions(scope))
    for (const m of raw) {
      if (m.role === 'user') {
        for (const c of typeof m.content === 'string' ? [{ type: 'text' as const, text: m.content }] : m.content) {
          if (c.type !== 'text') parts.user += 1200 // images: rough per-image cost
          else if (c.text.startsWith(SUMMARY_OPEN)) parts.summary += est(c.text)
          else if (c.text.startsWith(SKILL_OPEN)) parts.skills += est(c.text)
          else parts.user += est(c.text)
        }
      } else if (m.role === 'assistant') {
        for (const c of m.content) {
          if (c.type === 'text') parts.assistant += est(c.text)
          else if (c.type === 'thinking') parts.assistant += est(c.thinking)
          else if (c.type === 'toolCall') parts.toolResults += est(JSON.stringify(c.arguments ?? {})) + 8
        }
      } else if (m.role === 'toolResult') {
        for (const c of m.content) parts.toolResults += c.type === 'text' ? est(c.text) : 1200
      }
    }
    const estimated = Object.values(parts).reduce((a, b) => a + b, 0)
    // Prefer the provider's reported count (pi keeps the system prompt in the history); scale the split to it.
    const reported = raw.some((m) => m.role !== 'system') ? estimateHistory(raw, this.ctx.kv.get<number>('compactedAt:' + id, 0)) : 0
    const tokens = Math.max(reported, 0) || estimated
    const scale = estimated ? tokens / estimated : 1
    const breakdown: ContextSlice[] = (Object.keys(SLICE_LABELS) as ContextSliceKey[])
      .map((key) => ({ key, label: SLICE_LABELS[key], tokens: Math.round(parts[key] * scale) }))
      .filter((s) => s.tokens > 0)
    return { tokens, window, estimated: session.model && !session.contextLimit ? this.contextEstimated(session.model) : false, threshold: window ? budget(window).threshold : null, breakdown, cost: this.usage?.costFor('chat', id) ?? 0 }
  }

  /**
   * Summarise older turns into a checkpoint carried by the first kept user message. The
   * summarised turns move to the archive (still shown in the UI, no longer sent to the model).
   * `splitTurns` (automatic summarising) may also cut between the steps of a long turn.
   */
  async compact(id: string, opts: { instructions?: string; signal?: AbortSignal; splitTurns?: boolean } = {}): Promise<UiMessage[]> {
    if (this.busy(id)) throw new Error('Wait for the agent to finish first')
    const session = this.get(id)
    if (!session.model) throw new Error('Pick a model for this chat first')
    this.compacting.add(id)
    try {
      await this.summariseHistory(id, session.model, this.rawMessages(id), opts)
      return this.messages(id)
    } finally {
      this.compacting.delete(id)
    }
  }

  /**
   * Replace every tool result's output in the history with a short note, freeing the context without summarising.
   * The chat still shows each result (kept beside the note); the model sees only that it was removed.
   */
  stripToolResults(id: string): { messages: UiMessage[]; count: number } {
    if (this.busy(id)) throw new Error('Wait for the agent to finish first')
    const { messages, count } = stripToolResults(this.rawMessages(id))
    if (count) {
      this.saveMessages(id, messages)
      // Token counts the provider reported before this describe the longer history.
      this.ctx.kv.set('compactedAt:' + id, Date.now())
    }
    return { messages: this.messages(id), count }
  }

  /**
   * Summarise `raw` (the chat's history, saved or in flight) up to the cut, archive what was
   * summarised and save the shortened history, which is returned. Emits compacting/compacted like
   * any summarising, with the error when it fails.
   */
  private async summariseHistory(id: string, model: ModelRef, raw: AgentMessage[], opts: { instructions?: string; signal?: AbortSignal; splitTurns?: boolean }): Promise<AgentMessage[]> {
    const window = this.contextWindow(model, this.get(id).contextLimit)
    const plan = planCompaction(raw, budget(window).keep, { steps: opts.splitTurns })
    if (!plan) throw new Error('Not enough conversation to summarise yet')
    this.ctx.emit('chat', { sessionId: id, type: 'compacting' })
    try {
      const run = () => summarize(this.runtime.providers, model, plan.older, { previous: plan.previous, instructions: opts.instructions, signal: opts.signal, contextWindow: window })
      const summary = await (this.usage ? this.usage.run({ source: 'chat', ref: id }, run) : run())
      const kept = compactedHistory(plan, summary)
      const archive = [...this.archive(id), ...plan.older]
      this.ctx.db.prepare('UPDATE sessions SET messages = ?, archive = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(kept), JSON.stringify(archive), Date.now(), id)
      this.ctx.kv.set('compactedAt:' + id, Date.now())
      this.ctx.emit('chat', { sessionId: id, type: 'compacted' })
      return kept
    } catch (err) {
      // Stopping the chat while it summarises isn't a failure worth a message.
      this.ctx.emit('chat', { sessionId: id, type: 'compacted', ...(opts.signal?.aborted ? {} : { error: errorMessage(err) }) })
      throw err
    }
  }

  /** The chat's tools and skills with what each adds to a request (servers that aren't running list no tools). */
  async setup(id: string): Promise<ChatSetup> {
    const session = this.get(id)
    const scope = this.scope(id)
    const mcp = this.runtime.mcpClients
    scope.mcpServers = mcp?.chatServers(session.mcpServers) ?? []
    return this.runtime.setup(scope, mcp?.chatServers(mcp.status().map((s) => s.id)) ?? [])
  }

  private contextEstimated(ref: ModelRef): boolean {
    try {
      const info = this.runtime.providers.get(ref.providerId).models.find((m) => m.id === ref.modelId)
      return !info || contextIsGuess(info)
    } catch {
      return true
    }
  }

  /** The model's context window, or the chat's own limit when it sets one. */
  private contextWindow(ref: ModelRef, limit?: number | null): number {
    if (limit && limit > 0) return limit
    try {
      const info = this.runtime.providers.get(ref.providerId).models.find((m) => m.id === ref.modelId)
      return info?.contextWindow || 32_768
    } catch {
      return 32_768
    }
  }

  private archive(id: string): AgentMessage[] {
    const row = this.ctx.db.prepare('SELECT archive FROM sessions WHERE id = ?').get(id) as { archive: string } | undefined
    return json<AgentMessage[]>(row?.archive, [])
  }

  isRunning(id: string): boolean {
    return this.active.has(id) || this.starting.has(id)
  }

  runningIds(): string[] {
    if (!this.active.size && !this.starting.size) return []
    const out = new Set<string>(this.active.keys())
    for (const id of this.starting.keys()) out.add(id)
    return [...out]
  }

  /** Running, getting ready to run, or summarising. */
  private busy(id: string): boolean {
    return this.active.has(id) || this.starting.has(id) || this.compacting.has(id)
  }

  /** Nudges written while a chat works, waiting for the end of the agent's current step. */
  private held = new Map<string, HeldNudge[]>()
  private nudgeSeq = 0

  nudges(id: string): PendingNudge[] {
    return (this.held.get(id) ?? []).map((n) => ({ id: n.id, text: n.input.text, attachments: n.input.attachments.length }))
  }

  private emitNudges(id: string, returned?: NudgeInput[]): void {
    this.ctx.emit('chat', { sessionId: id, type: 'nudges', pending: this.nudges(id), ...(returned?.length ? { returned } : {}) } satisfies ChatEvent)
  }

  /** Hold a message for the running agent: it reads it once its current step ends, and carries on from there. */
  async nudge(id: string, input: NudgeInput): Promise<PendingNudge> {
    if (!this.isRunning(id)) throw new Error("This chat isn't running")
    const delegates = this.runtime.delegates(this.get(id).agentId)
    const agents = [...new Set(input.agents.map((n) => n.toLowerCase()))].map((n) => delegates.find((a) => a.name.toLowerCase() === n)).filter((a): a is SavedAgent => !!a)
    const message = await this.userMessage(input.text, input.skills, input.attachments, agents)
    // The run may have ended while the message was being prepared.
    if (!this.isRunning(id)) throw new Error("This chat isn't running")
    const held: HeldNudge = { id: `n${++this.nudgeSeq}`, input, message }
    this.held.set(id, [...(this.held.get(id) ?? []), held])
    this.emitNudges(id)
    return { id: held.id, text: input.text, attachments: input.attachments.length }
  }

  unnudge(id: string, nudgeId: string): boolean {
    const list = this.held.get(id) ?? []
    if (!list.some((n) => n.id === nudgeId)) return false
    const rest = list.filter((n) => n.id !== nudgeId)
    if (rest.length) this.held.set(id, rest)
    else this.held.delete(id)
    this.emitNudges(id)
    return true
  }

  private returnNudges(id: string): void {
    const list = this.takeNudges(id)
    if (list.length) this.emitNudges(id, list.map((n) => n.input))
  }

  /** Take every held nudge (for the agent, or to hand back). */
  private takeNudges(id: string): HeldNudge[] {
    const list = this.held.get(id) ?? []
    this.held.delete(id)
    return list
  }

  abort(id: string): void {
    this.approvals?.cancel(id)
    this.starting.get(id)?.abort()
    this.active.get(id)?.abort()
    // Stopping a chat stops what it left running in the background too: its commands, and its background jobs (which then don't report back).
    void this.runtime.background?.stopSession(id)
    const t = this.wakeTimers.get(id)
    if (t) clearTimeout(t)
    this.wakeTimers.delete(id)
    for (const job of this.jobsOf(id)) {
      if (!this.isRunning(job.id)) continue
      this.stoppedWithParent.add(job.id)
      this.abort(job.id)
    }
  }


  /** Truncate history to before the given UI message (for edit & resend / regenerate). */
  rewind(id: string, uiMessageId: string): UiMessage[] {
    const raw = this.rawMessages(id)
    const idx = raw.findIndex((m) => 'timestamp' in m && `m${m.timestamp}` === uiMessageId)
    if (idx >= 0 && idx === raw.findIndex((m) => m.role === 'user')) {
      const { summary } = splitSummary(raw[idx] as UserMessage)
      if (summary) this.carry.set(id, summary)
    }
    if (idx >= 0) this.saveMessages(id, raw.slice(0, idx))
    return this.messages(id)
  }

  /** Branch a chat into a new session preserving config and history up to (and including) the given turn. */
  fork(id: string, upToUiMessageId?: string): ChatSession {
    const src = this.get(id)
    const raw = this.rawMessages(id)
    let cut = raw
    if (upToUiMessageId) {
      const idx = raw.findIndex((m) => 'timestamp' in m && `m${m.timestamp}` === upToUiMessageId)
      if (idx >= 0) {
        // Include everything in that turn up to the next user message.
        let end = idx + 1
        while (end < raw.length && raw[end].role !== 'user') end++
        cut = raw.slice(0, end)
      }
    }
    const { id: _id, createdAt: _c, updatedAt: _u, preview: _p, title, worktree: _wt, container: _ct, workflow: _wf, origin: _or, ...rest } = src
    const branch = this.create({ ...rest, titleSource: 'user' })
    this.update(branch.id, { title: `${title.replace(/\s*\(branch\)$/, '')} (branch)`, titleSource: 'user' })
    const archived = this.archive(id)
    if (archived.length) this.ctx.db.prepare('UPDATE sessions SET archive = ? WHERE id = ?').run(JSON.stringify(archived), branch.id)
    if (cut.length) this.saveMessages(branch.id, cut)
    return this.get(branch.id)
  }

  /** Build the user message; skills invoked with /name, agents tagged with @name and attached files ride along as tagged blocks. */
  private async userMessage(text: string, skillNames: string[], attachments: ChatAttachment[] = [], agents: SavedAgent[] = []): Promise<UserMessage> {
    const attached = await attachmentContent(attachments)
    if (!skillNames.length && !attached.length && !agents.length) return { role: 'user', content: text, timestamp: Date.now() }
    const blocks: (TextContent | ImageContent)[] = []
    for (const name of [...new Set(skillNames)]) {
      const skill = await this.skills.get(name)
      const extra = skill.files.filter((f) => f !== 'SKILL.md' && f !== 'evals.json')
      const lines = [
        `${SKILL_OPEN}${skill.name}">`,
        `The user invoked the "${skill.name}" skill (/${skill.name}) for this message — follow its instructions.`,
        '',
        `# ${skill.name}`,
        skill.description,
        '',
        this.skills.instructions(skill),
        ...(extra.length ? ['', `Bundled files (load with skill_use + file): ${extra.join(', ')}`] : []),
        SKILL_CLOSE
      ]
      blocks.push({ type: 'text', text: lines.join('\n') })
    }
    for (const agent of agents) {
      const lines = [
        `${AGENT_OPEN}${agent.name.replace(/"/g, '&quot;')}">`,
        `The user tagged @${agentSlug(agent.name)}. Hand this request to the ${agent.name} agent now with the task tool (agent: "${agent.name}"), giving it the user's request and the context it needs (files, folder, earlier findings). When it finishes, relay its findings; don't redo its work yourself.`,
        AGENT_CLOSE
      ]
      blocks.push({ type: 'text', text: lines.join('\n') })
    }
    blocks.push(...attached)
    // "/name" on its own (the skill named inline, nothing else) asks for the skill to be applied.
    const rest = skillNames.reduce((t, n) => t.replace(new RegExp(`(^|\\s)/${n}(?=\\s|$)`, 'gi'), ' '), text).trim()
    const prompt =
      (rest && text.trim()) ||
      (skillNames.length
        ? `Apply the ${skillNames.map((n) => `/${n}`).join(', ')} skill${skillNames.length > 1 ? 's' : ''}.`
        : `Have a look at the attached ${attached.length > 1 ? 'files' : attached[0].type === 'image' ? 'image' : 'file'}.`)
    return { role: 'user', content: [...blocks, { type: 'text', text: prompt }], timestamp: Date.now() }
  }

  /** The chat's own instructions, after its project's (instructions plus the folder's AGENTS.md) and its agent's. */
  private async instructions(session: ChatSession): Promise<string> {
    const project = (await this.projects?.instructions(session.projectId).catch(() => '')) ?? ''
    const agent = this.agents?.find(session.agentId)
    const role = agent ? [`You are working as the "${agent.name}" agent.${agent.purpose ? ` ${agent.purpose}` : ''}`, agent.instructions.trim()].filter(Boolean).join('\n\n') : ''
    return [project, role, session.systemPrompt.trim()].filter(Boolean).join('\n\n')
  }

  /**
   * Set the chat up from a saved agent: its capabilities, and its model and effort when it has its own.
   * Folder access stays the chat's when the chat has less. null goes back to the default assistant
   * (the chat keeps its current setup).
   */
  useAgent(id: string, agentId: string | null): ChatSession {
    if (!agentId) return this.update(id, { agentId: null })
    const agent = this.agents?.get(agentId)
    if (!agent) throw new Error('Agent not found')
    const cur = this.get(id)
    const patch: Partial<SessionConfig> = { agentId }
    for (const k of SETUP_KEYS) (patch as Record<string, unknown>)[k] = agent[k]
    // The agent's folder access as a mode; a chat that is only planning stays in Plan mode.
    patch.permissions = cur.workspace && cur.permissions === 'plan' ? 'plan' : legacyPermissions(agent, cur)
    if (agent.model) patch.model = agent.model
    if (agent.thinking) patch.thinking = agent.thinking
    return this.update(id, patch)
  }

  /** A new chat holding a finished run's conversation (an automation's result), to read and reply to. */
  fromTranscript(input: { id?: string; title: string; workspace: string | null; agentId: string | null; messages: AgentMessage[]; container?: ContainerSettings | null; projectId?: string | null; origin?: ChatOrigin }): ChatSession {
    // A run that worked in a container hands its copy over: the chat shows its changes to apply.
    const s = this.create(
      {
        workspace: input.workspace,
        // Read-only (Plan) on the real folder; a container copy's changes are reviewed before they apply.
        permissions: input.container ? 'auto' : legacyPermissions({ fileAccess: 'read' }, { workspace: input.workspace }),
        container: input.container ?? null,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(input.origin ? { origin: input.origin } : {})
      },
      input.id
    )
    if (input.agentId && this.agents?.find(input.agentId)) this.useAgent(s.id, input.agentId)
    this.saveMessages(s.id, input.messages)
    const chat = this.update(s.id, { title: input.title.slice(0, 80), titleSource: 'user' })
    // Open chat lists refresh on 'end'.
    this.ctx.emit('chat', { sessionId: s.id, type: 'end' } satisfies ChatEvent)
    return chat
  }

  /**
   * The chat an automation reports in, when it has one to reuse: still in the Automation project, not archived, not
   * busy, and working the same way (in a container or not). Each run of the automation adds to it instead of opening
   * another chat; a container run works in that chat's copy and container.
   */
  automationChat(workflowId: string, projectId: string, container: boolean): ChatSession | null {
    return this.list().find((c) => c.origin?.kind === 'automation' && c.origin.workflowId === workflowId && c.projectId === projectId && !c.archivedAt && !!c.container === container && !this.isRunning(c.id)) ?? null
  }

  /** An automation's chat by id, busy or not; null when it is gone or archived. */
  automationChatById(id: string): ChatSession | null {
    return this.list().find((c) => c.id === id && c.origin?.kind === 'automation' && !c.archivedAt) ?? null
  }

  /** Adds a run's transcript to the end of an existing chat (and updates its container settings, when given). */
  appendTranscript(id: string, messages: AgentMessage[], container?: ContainerSettings | null): ChatSession {
    this.saveMessages(id, [...this.rawMessages(id), ...messages])
    const chat = this.update(id, container ? { container } : {})
    this.ctx.emit('chat', { sessionId: id, type: 'end' } satisfies ChatEvent)
    return chat
  }

  /** An agent's tools and skills with their cost, as if it worked in a folder with full access. */
  async agentSetup(agentId: string): Promise<ChatSetup> {
    const agent = this.agents?.get(agentId)
    if (!agent) throw new Error('Agent not found')
    const base: ToolScope = { collectionIds: [], skillsEnabled: true, workspace: this.ctx.dataDir, fileAccess: 'write', shell: true, sessionId: 'agent-setup', depth: 0, subagents: agent.subagents }
    const scope = agentScope({ ...agent, fileAccess: 'write', shell: true }, base)
    scope.subagents = agent.subagents
    const mcp = this.runtime.mcpClients
    scope.mcpServers = mcp?.chatServers(agent.mcpServers) ?? []
    return this.runtime.setup(scope, mcp?.chatServers(mcp.status().map((s) => s.id)) ?? [])
  }

  /**
   * The scope a run uses: in container mode the workspace is the chat's private copy (made on first
   * use) and commands run in its Linux container.
   */
  private async runScope(id: string): Promise<ToolScope> {
    const scope = this.scope(id)
    const session = this.get(id)
    if (!session.container || !this.containers) return scope
    const settings = session.container
    const containers = this.containers
    const docker = await containers.status()
    if (!docker.available) throw new Error(docker.error ?? 'Docker is not available')
    scope.workspace = await containers.prepare(id, session.workspace)
    scope.container = { image: settings.image, folder: session.workspace, exec: (command, cwd, options) => containers.exec(id, settings, command, cwd, options) }
    return scope
  }

  private scope(id: string): ToolScope {
    const session = this.get(id)
    const caps = permissionCaps(session.permissions)
    // A background job's chat never does more than the job was given (a Reader reads, a Writer doesn't run commands).
    const job = session.origin?.kind === 'job' ? session.origin.access : null
    if (job === 'reader') caps.fileAccess = 'read'
    if (job && job !== 'operator') caps.shell = false
    return {
      collectionIds: session.collectionIds,
      knowledgeEnabled: session.knowledgeEnabled,
      skillsEnabled: session.skillsEnabled,
      webEnabled: session.webEnabled,
      customTools: session.customTools,
      workspace: session.workspace,
      extraWorkspaces: session.extraWorkspaces,
      fileAccess: caps.fileAccess,
      shell: caps.shell,
      sessionId: id,
      projectId: session.projectId,
      // Spec → Ship works through agents (scouts map the code, workers build), whatever the chat's own setting.
      subagents: session.subagents || (!!session.workflow && session.workflow.stage !== 'done') || (!!session.openspec && session.openspec.step !== 'done'),
      codeIntel: session.codeIntel,
      images: session.imagesEnabled,
      computerUse: session.computerUse,
      computer: {
        granted: () => !!this.get(id).computerConsent,
        grant: () => void this.update(id, { computerConsent: true }),
        stop: () => this.abort(id)
      },
      disabledTools: session.disabledTools,
      skillsOff: session.skillsOff,
      skillsAlways: session.skillsAlways,
      agentId: session.agentId,
      autoTiers: session.autoTiers,
      todos: () => latestTodos(this.active.get(id)?.state.messages ?? this.rawMessages(id)),
      depth: 0,
      permissions: () => this.get(id).permissions,
      workflow: () => this.get(id).workflow ?? null,
      setWorkflowSlug: (slug: string) => {
        const w = this.get(id).workflow
        if (w && w.slug !== slug) this.update(id, { workflow: { ...w, slug } })
      },
      stageFinished: (gate) => void this.finished.set(id, gate),
      openspec: () => this.get(id).openspec ?? null,
      setOpenSpec: (patch) => {
        const r = this.get(id).openspec
        if (!r) return
        this.update(id, { openspec: { ...r, ...patch } })
        this.ctx.emit('chat', { sessionId: id, type: 'setup' } satisfies ChatEvent)
      },
      autoApprove: () => permissionCaps(this.get(id).permissions).autoApprove,
      // "Switch to Auto" on an approval card: the chat switches to Auto (and stops asking).
      onAlways: () => {
        if (this.get(id).permissions === 'manual') this.update(id, { permissions: 'auto' })
      }
    }
  }

  /**
   * The user approved the plan the agent presented in Plan mode: switch the chat to `mode` and
   * carry on, as if they had replied "Approved the plan". Returns the chat with its new mode.
   */
  async approvePlan(id: string, mode: 'auto' | 'manual'): Promise<ChatSession> {
    if (mode !== 'auto' && mode !== 'manual') throw new Error('A plan is approved in Auto or Manual mode')
    if (this.busy(id)) throw new Error('This chat is already running')
    const session = this.update(id, { permissions: mode })
    const how =
      mode === 'auto'
        ? 'This chat is now in Auto mode: changes, commands and risky actions run without asking.'
        : "This chat is now in Manual mode: changes and commands run without asking, but risky actions wait for the user's OK, so batch them and explain why each is needed."
    const note = [`${PLAN_OPEN}${mode}">`, `Plan approved. Carry it out. ${how} Work through the plan step by step (keep the todo list current), then report what you did.`, PLAN_CLOSE].join('\n')
    await this.run(id, { role: 'user', content: [{ type: 'text', text: note }, { type: 'text', text: PLAN_APPROVED_TEXT }], timestamp: Date.now() }, '')
    return session
  }

  /**
   * Start Spec → Ship in this chat: it grills first, then writes the spec and tickets (documents only), builds and
   * reviews, waiting for the person's OK between stages. `idea` (optional) is what to build, sent as the first message.
   */
  async startWorkflow(id: string, idea?: string, squadId?: string | null): Promise<ChatSession> {
    if (this.busy(id)) throw new Error('This chat is already running')
    const cur = this.get(id)
    if (!cur.workspace) throw new Error('Spec → Ship needs a folder: choose one for this chat first')
    // A chat that already finished a feature starts the next one fresh: a note on the earlier one (its documents carry
    // the rest) and what the person said since, instead of that whole conversation.
    const prev = cur.workflow
    if (prev?.stage === 'done') this.handOver(id, nextFeatureNote(prev.slug, this.saidSinceDone(id)))
    // Plan mode is read-only, and the documents need writing: back to the chat's access (Manual if it has none).
    const squad = squadId ?? prev?.squadId ?? null
    const workflow: SpecWorkflow = { kind: 'spec-ship', stage: 'grill', slug: null, ...(prev?.autoContinue === false ? { autoContinue: false } : {}), ...(squad ? { squadId: squad } : {}) }
    const model = squad && this.agents ? squadModel(this.ctx.kv, this.agents, squad, 'grill') : null
    const session = this.update(id, { workflow, ...(cur.permissions === 'plan' ? { permissions: cur.access ?? 'manual' } : {}), ...(model ? { model } : {}) })
    const text = idea?.trim()
    await this.run(id, { role: 'user', content: [{ type: 'text', text: stageNote('grill', null) }, { type: 'text', text: text || stageText('grill') }], timestamp: Date.now() }, text ? text.slice(0, 60) : '')
    return session
  }

  /** The person approved the current stage: move to the next one and start it. */
  async advanceWorkflow(id: string): Promise<ChatSession> {
    if (this.busy(id)) throw new Error('This chat is already running')
    const w = this.get(id).workflow
    if (!w || w.stage === 'done') throw new Error('This chat is not running Spec → Ship')
    const stage = nextStage(w.stage)
    const workspace = this.get(id).workspace
    // Build remembers where it started, so the review can diff exactly this change.
    const root = workspace && (stage === 'build' || stage === 'review') ? await repoRoot(workspace).catch(() => null) : null
    const base = stage === 'build' && root ? (await git(root, ['rev-parse', '--short', 'HEAD'])).stdout.trim() || undefined : w.base
    const names = async (args: string[]) => (root ? (await git(root, args)).stdout.split('\n').map((f) => f.trim()).filter(Boolean) : [])
    // New files nobody has committed yet don't show in `git diff`: they are listed too, marked as new.
    const changed = stage === 'review' && base ? [...(await names(['diff', '--name-only', base])), ...(await names(['ls-files', '--others', '--exclude-standard'])).map((f) => `${f} (new, uncommitted)`)] : undefined
    // The next stage starts from a handover instead of the whole conversation so far (still shown in the chat).
    const gates = this.workflowGates(id)
    const verifyGuide = workspace && (stage === 'build' || stage === 'review') ? existsSync(join(workspace, 'docs', 'verify', 'README.md')) : undefined
    if (stage !== 'grill') this.handOver(id, handoverText({ slug: w.slug, gates, said: this.workflowSaid(id), ...(stage === 'review' && base ? { base, changed } : {}), ...(verifyGuide !== undefined ? { verifyGuide } : {}) }))
    if (stage === 'done' && workspace && w.slug) {
      await this.indexSpec(workspace, w.slug).catch((err) => this.ctx.log('chat', 'spec index failed', errorMessage(err)))
      const findings = gates.find((g) => g.stage === 'review')?.findings ?? []
      await this.logFindings(workspace, w.slug, findings).catch((err) => this.ctx.log('chat', 'findings log failed', errorMessage(err)))
    }
    // A squad's stage runs on its leading role's model, when that role has one.
    const model = w.squadId && this.agents ? squadModel(this.ctx.kv, this.agents, w.squadId, stage) : null
    const session = this.update(id, { workflow: { ...w, stage, ...(base ? { base } : {}) }, ...(model ? { model } : {}) })
    if (stage === 'done') this.wrapping.add(id)
    await this.run(id, { role: 'user', content: [{ type: 'text', text: stageNote(stage, w.slug) }, { type: 'text', text: stageText(stage) }], timestamp: Date.now() }, '')
    return session
  }

  /** Move the whole conversation to the archive (the chat still shows it) and start the next run from `handover`. */
  private handOver(id: string, handover: string): void {
    const raw = this.rawMessages(id)
    if (!raw.some((m) => m.role === 'user' || m.role === 'assistant')) return
    this.ctx.db.prepare('UPDATE sessions SET messages = ?, archive = ?, updated_at = ? WHERE id = ?').run('[]', JSON.stringify([...this.archive(id), ...raw]), Date.now(), id)
    this.ctx.kv.set('compactedAt:' + id, Date.now())
    this.carry.set(id, handover)
  }

  /** Each Spec → Ship stage's latest gate since the workflow started, in stage order. */
  private workflowGates(id: string): StageGate[] {
    const ui = this.messages(id)
    const start = Math.max(0, ui.findLastIndex((m) => m.workflowStage === 'grill'))
    const latest = new Map<string, StageGate>()
    for (const m of ui.slice(start)) for (const b of m.blocks) if (b.type === 'tool' && b.trace.stageGate && b.trace.status !== 'error') latest.set(b.trace.stageGate.stage, b.trace.stageGate)
    return [...latest.values()]
  }

  /** What the person wrote since the workflow started: their request, answers and change requests (not the stage approvals). */
  private workflowSaid(id: string): string[] {
    const ui = this.messages(id)
    const start = Math.max(0, ui.findLastIndex((m) => m.workflowStage === 'grill'))
    const text = (m: UiMessage) => m.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n').trim()
    return ui
      .slice(start)
      .filter((m) => m.role === 'user' && !m.planApproval && (!m.workflowStage || (m.workflowStage === 'grill' && text(m) !== stageText('grill'))))
      .map(text)
      .filter(Boolean)
  }

  /** What the person wrote after the chat's last workflow reached Done. */
  private saidSinceDone(id: string): string[] {
    const ui = this.messages(id)
    const done = ui.findLastIndex((m) => m.workflowStage === 'done')
    return ui
      .slice(done + 1)
      .filter((m) => m.role === 'user' && !m.workflowStage && !m.planApproval)
      .map((m) => m.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n').trim())
      .filter(Boolean)
  }

  /** List the feature in docs/specs/README.md once its workflow is done (the wrap-up no longer has to). */
  private async indexSpec(workspace: string, slug: string): Promise<void> {
    const dir = join(workspace, 'docs', 'specs')
    const readme = await readFile(join(dir, 'README.md'), 'utf8').catch(() => null)
    const line = specIndexLine(readme ?? '', slug, await readFile(join(dir, slug, 'spec.md'), 'utf8').catch(() => ''))
    if (!line) return
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'README.md'), readme === null ? `# Specs\n\n${line}\n` : `${readme.replace(/\s*$/, '')}\n${line}\n`)
  }

  /** Add a finished review's findings to docs/specs/FINDINGS.md, where repeats across specs show up. */
  private async logFindings(workspace: string, slug: string, findings: ReviewFinding[]): Promise<void> {
    const lines = findingsLogLines(slug, new Date().toISOString().slice(0, 10), findings)
    if (!lines.length) return
    const dir = join(workspace, 'docs', 'specs')
    const file = join(dir, 'FINDINGS.md')
    const cur = await readFile(file, 'utf8').catch(() => null)
    await mkdir(dir, { recursive: true })
    await writeFile(file, `${(cur ?? FINDINGS_HEAD).replace(/\s*$/, '')}\n${lines.join('\n')}\n`)
  }

  /** Whether a finished Build goes straight on to the Review (on unless switched off). */
  setWorkflowAutoContinue(id: string, on: boolean): ChatSession {
    const w = this.get(id).workflow
    if (!w) throw new Error('This chat is not running Spec → Ship')
    return this.update(id, { workflow: { ...w, autoContinue: on } })
  }

  /** Leave Spec → Ship: the chat carries on as a normal chat (the documents stay). */
  stopWorkflow(id: string): ChatSession {
    return this.update(id, { workflow: null })
  }

  async send(id: string, text: string, skillNames: string[] = [], attachments: ChatAttachment[] = [], agentNames: string[] = []): Promise<void> {
    // Writing in an archived chat brings it back to its project.
    if (this.get(id).archivedAt) this.update(id, { archivedAt: null })
    // An OpenSpec run paused for the person to read the proposal: their reply lets Apply start.
    const paused = this.get(id).openspec
    if (paused?.awaitingReview) this.update(id, { openspec: { ...paused, awaitingReview: false, proposalApproved: true } })
    if (this.busy(id)) throw new Error('This chat is already running')
    // Tagged agents that are gone (or can't take work from this chat) are dropped; the text stays as written.
    const delegates = this.runtime.delegates(this.get(id).agentId)
    const agents = [...new Set(agentNames.map((n) => n.toLowerCase()))].map((n) => delegates.find((a) => a.name.toLowerCase() === n)).filter((a): a is SavedAgent => !!a)
    const message = await this.userMessage(text, skillNames, attachments, agents)
    const names = attachments.map((a) => a.name).join(', ')
    const title = (text.trim() ? text : skillNames.length ? skillNames.map((n) => `/${n}`).join(' ') : agents.length ? agents.map((a) => `@${agentSlug(a.name)}`).join(' ') : names).replace(/\s+/g, ' ').trim().slice(0, 60)
    await this.run(id, message, title)
    for (const name of new Set(skillNames)) this.usage?.skill(name, 'slash')
  }

  /** Send a user message again: drop it and everything after it, then run the same content. */
  async resend(id: string, uiMessageId: string): Promise<void> {
    if (this.busy(id)) throw new Error('This chat is already running')
    const original = this.rawMessages(id).find((m) => m.role === 'user' && `m${m.timestamp}` === uiMessageId) as UserMessage | undefined
    if (!original) throw new Error('That message is no longer in this chat')
    this.rewind(id, uiMessageId)
    // rewind() carries a summary forward and run() re-attaches it; don't send the old copy twice.
    await this.run(id, { ...splitSummary(original).message, timestamp: Date.now() }, '')
  }

  private async run(id: string, prepared: UserMessage, title: string): Promise<void> {
    const session = this.get(id)
    if (!session.model) throw new Error('Pick a model for this chat first (Providers → add one, then choose it in the chat header)')
    const emit = (e: ChatEvent) => this.ctx.emit('chat', e)
    // The message shows in the chat straight away; getting ready (tools, servers, the system prompt) happens after.
    let message = prepared
    const carried = this.carry.get(id)
    if (carried && !this.rawMessages(id).some((m) => m.role === 'user')) message = withSummary(message, carried)
    this.carry.delete(id)
    if (session.title === 'New chat' && title) {
      this.update(id, { title, titleSource: 'first-message' })
      emit({ sessionId: id, type: 'title', title })
    }
    const ready = new AbortController()
    this.starting.set(id, ready)
    emit({ sessionId: id, type: 'start' })
    const userMsg = toUiMessages([message])[0]
    emit({ sessionId: id, type: 'message', message: userMsg })
    let scope: ToolScope
    let systemPrompt: string
    try {
      await this.beforeRun?.(id)
      scope = await this.runScope(id)
      // A message tagging an agent hands it the work with `task`, even in a chat that doesn't use subagents otherwise.
      if (typeof prepared.content !== 'string' && prepared.content.some((c) => c.type === 'text' && c.text.startsWith(AGENT_OPEN))) scope.subagents = true
      // External MCP servers this chat uses: start them with a bounded warm-up so slow servers never block
      // chat start; any server finishing later hot-reloads its tools automatically on the next turn.
      const mcp = this.runtime.mcpClients
      if (mcp) {
        scope.mcpServers = mcp.chatServers(session.mcpServers)
        let loaded = this.loadedMcpServers.get(id)
        if (!loaded) {
          loaded = new Set<string>()
          this.loadedMcpServers.set(id, loaded)
        }
        scope.mcpLoaded = loaded
      }
      const [instructions] = await Promise.all([this.instructions(session), mcp && scope.mcpServers?.length ? mcp.ensureBounded(scope.mcpServers, 1500) : undefined])
      systemPrompt = await this.runtime.systemPrompt(scope, instructions)
      // Summarise older turns first if the conversation is about to outgrow the model's context.
      if (this.settings.get().autoCompact && !ready.signal.aborted) {
        const usage = this.estimateUsage(id, scope, systemPrompt)
        const incoming = Math.ceil(contentChars(message) / 4) + 2000
        if (usage.threshold && usage.tokens + incoming > usage.threshold) {
          this.starting.delete(id)
          await this.compact(id, { splitTurns: true }).catch((err) => this.ctx.log('chat', 'auto-compaction failed', errorMessage(err)))
          this.starting.set(id, ready)
          // The chat reloads its messages after summarising: show this one again.
          emit({ sessionId: id, type: 'message', message: userMsg })
        }
      }
    } catch (err) {
      this.starting.delete(id)
      this.returnNudges(id)
      emit({ sessionId: id, type: 'end' })
      throw err
    }
    // Stopped while getting ready: the model was never called, but the message stays, as it does when stopped later.
    if (ready.signal.aborted) {
      this.saveMessages(id, [...this.rawMessages(id), message])
      this.starting.delete(id)
      this.returnNudges(id)
      emit({ sessionId: id, type: 'end' })
      return
    }
    const history = this.rawMessages(id)
    // Set before the agent is made: its tools get a copy of the scope, so a hook added later never reaches
    // mcp_discover or tool_create, and tools they load would only arrive on the next message.
    let toolsDirty = false
    scope.onToolsChanged = () => {
      toolsDirty = true
    }
    const agent = this.runtime.createAgent({ model: session.model, scope, thinking: session.thinking, history, systemPrompt })
    // Tell the agent the chat's permission mode when it is new or changed since the last run.
    const mode = permissionSection(session.permissions, { workspace: session.workspace, container: session.container })
    const told = getCurrentSystemMessage(agent.state.messages)?.sections?.[PERMISSIONS_SECTION] ?? null
    if (mode !== told) {
      const update: SystemMessage = { role: 'system', content: '', sections: { [PERMISSIONS_SECTION]: mode }, timestamp: Date.now() }
      agent.state.messages = [...agent.state.messages, update]
    }
    // And the Spec → Ship stage, the same way: a section replaced whenever the stage moves on.
    const squad = session.workflow?.squadId && this.agents ? squadPrompt(this.ctx.kv, this.agents, session.workflow.squadId, session.workflow.stage) : null
    const stage = [workflowSection(session.workflow), squad].filter(Boolean).join('\n\n') || null
    const toldStage = getCurrentSystemMessage(agent.state.messages)?.sections?.[WORKFLOW_SECTION] ?? null
    if (stage !== toldStage) {
      const update: SystemMessage = { role: 'system', content: '', sections: { [WORKFLOW_SECTION]: stage }, timestamp: Date.now() }
      agent.state.messages = [...agent.state.messages, update]
    }
    // And OpenSpec mode's step, the same way.
    const spec = openspecSection(session.openspec, session.workspace)
    const toldSpec = getCurrentSystemMessage(agent.state.messages)?.sections?.[OPENSPEC_SECTION] ?? null
    if (spec !== toldSpec) {
      const update: SystemMessage = { role: 'system', content: '', sections: { [OPENSPEC_SECTION]: spec }, timestamp: Date.now() }
      agent.state.messages = [...agent.state.messages, update]
    }
    // And the chat's worktree, the same way.
    const tree = session.worktree
    const wt = tree ? `This chat works in its own git worktree: a separate checkout on branch \`${tree.branch}\` (started from \`${tree.base}\`), so its changes stay apart from ${tree.origin} until the user merges them back or opens a pull request from the chat's branch menu. Work and commit here as usual; don't switch branches, and don't merge into ${tree.base} yourself.` : null
    const toldWt = getCurrentSystemMessage(agent.state.messages)?.sections?.worktree ?? null
    if (wt !== toldWt) {
      const update: SystemMessage = { role: 'system', content: '', sections: { worktree: wt }, timestamp: Date.now() }
      agent.state.messages = [...agent.state.messages, update]
    }
    this.active.set(id, agent)
    this.starting.delete(id)

    let startIndex = history.length

    // Tool results pile up between the model calls of one turn: summarise before a call that would
    // outgrow the context too. The first call is covered by the check above.
    const model = session.model
    // Mid-turn tool hot-reload: when tool_create, mcp_discover, or a late-starting MCP server changes the
    // available tools, rebuild the toolset before the next LLM call so pi-agent-core announces the diff.
    const offMcpTools = this.runtime.mcpClients?.onToolsChanged((serverId) => {
      if (scope.mcpServers?.includes(serverId)) toolsDirty = true
    })
    agent.prepareNextTurnWithContext = (turn) => {
      if (!toolsDirty) return undefined
      toolsDirty = false
      const nextTools = this.runtime.toolset({ model, scope, thinking: session.thinking }, true)
      agent.state.tools = nextTools
      return { context: { ...turn.context, tools: nextTools } }
    }
    let retryAbove = 0
    // A reply cut off by the output limit OR ending with stopReason "stop" after tool calls without any visible text
    // (thinking-only / empty stop) gets automatic continuation retries so the user is never left with a silent blank turn.
    let emptyRetries = 0
    agent.finishTurn = ({ message }) => {
      const isCutOff = cutOffEmpty(message)
      const isSilent = !isCutOff && silentEmptyReply(message)
      if (!isCutOff && !isSilent) return
      const limit = isCutOff ? 1 : 2
      if (emptyRetries >= limit) return
      emptyRetries += 1
      this.ctx.log('chat', `empty assistant stop (${message.stopReason}); continuing (${emptyRetries}/${limit})`, id)
      if (isSilent && emptyRetries >= 2) {
        const wrapMsg: UserMessage = {
          role: 'user',
          content: [{ type: 'text', text: 'Your previous step ended without a visible reply. Summarize concisely what you completed and what (if anything) remains, or finish the remaining step.' }],
          timestamp: Date.now()
        }
        agent.steer(wrapMsg)
      }
      return { action: 'continue' }
    }
    agent.prepareRequest = async ({ context }, signal) => {
      let messages = context.messages
      let changed = false
      if (silentEmptyReply(messages.at(-1))) {
        messages = messages.slice(0, -1)
        agent.state.messages = messages.slice()
        changed = true
      }
      const window = this.contextWindow(model, this.get(id).contextLimit)
      const { threshold } = budget(window)
      const since = () => this.ctx.kv.get<number>('compactedAt:' + id, 0)
      // Last resort, after summarising: the latest step's results are trimmed for the request (the chat keeps them whole)
      // when they alone would leave the model no room to answer. Summarising keeps that step whole, so it can't help.
      const send = (ms: AgentMessage[]) => {
        const total = estimateHistory(ms, since())
        const latest = latestResults(ms).reduce((n, m) => n + estimateTokens(m), 0)
        let fitted = total > threshold && latest ? fitToolResults(ms, Math.max(Math.round(window / 10), threshold - (total - latest))) : ms
        if (fitted !== ms) this.ctx.log('chat', `tool results trimmed to fit the context window (${total} tokens, limit ${threshold})`, id)
        // A summary is dated when it was made, so the reply's output limit isn't sized from usage reported before it.
        fitted = datedSummaries(fitted, since())
        return changed || fitted !== ms ? { context: { ...context, messages: fitted === ms ? ms.slice() : fitted } } : undefined
      }
      if (!this.settings.get().autoCompact || messages.findLast((m) => m.role !== 'system')?.role !== 'toolResult') return send(messages)
      let tokens = estimateHistory(messages, since())
      if (tokens <= Math.max(threshold, retryAbove)) return send(messages)
      // Free, zero-latency observation masking first: mask stale large tool outputs before paying for LLM compaction.
      const obs = maskStaleObservations(messages, { keepRecentTools: 6, minChars: 1200, maskStale: true })
      if (obs.masked || obs.deduped) {
        messages = obs.messages
        agent.state.messages = messages.slice()
        changed = true
        tokens = estimateHistory(messages, since())
        this.ctx.log('chat', `masked ${obs.masked} stale & ${obs.deduped} duplicate tool results (${tokens} tokens remaining)`, id)
        if (tokens <= Math.max(threshold, retryAbove)) return send(messages)
      }
      try {
        // The latest step (its tool calls and their results) always stays whole.
        const kept = await this.summariseHistory(id, model, messages, { signal, splitTurns: true })
        agent.state.messages = kept
        startIndex = Math.max(0, kept.findLastIndex((m) => m.role === 'user'))
        // Still over the line (the request is trimmed to fit): don't summarise again until it has grown by another tenth.
        const after = estimateHistory(kept, since())
        retryAbove = after > threshold ? after + Math.round(window / 10) : 0
        changed = true
        return send(kept)
      } catch (err) {
        // The turn carries on with the full history; the error was shown like any failed summarising.
        this.ctx.log('chat', 'mid-turn compaction failed', errorMessage(err))
        retryAbove = tokens + Math.round(window / 10)
        return send(messages)
      }
    }
    const partials = new Map<string, ToolDetails>()
    let timer: NodeJS.Timeout | null = null
    const pushTurn = () => {
      timer = null
      const msgs: AgentMessage[] = [...agent.state.messages.slice(startIndex)]
      const streaming = agent.state.streamingMessage
      if (streaming && !msgs.includes(streaming)) msgs.push(streaming)
      const ui = toUiMessages(msgs, agent.state.pendingToolCalls, partials, streaming)
      const turn = ui.filter((m) => m.role === 'assistant').at(-1)
      if (turn) emit({ sessionId: id, type: 'message', message: turn })
    }
    const schedule = () => {
      if (!timer) timer = setTimeout(pushTurn, 40)
    }

    // Nudges go to the agent when a step ends: it reads them before its next call, and carries on.
    const nudged = new Set<number>()
    agent.steeringMode = 'all'
    const deliver = () => {
      // Background jobs that reported since: their reports are read along with any nudges.
      const reports = this.takeJobReports(id)
      if (reports.length) {
        const m = jobReportMessage(reports, Date.now() + nudged.size)
        nudged.add(m.timestamp)
        agent.steer(m)
      }
      const list = this.takeNudges(id)
      if (!list.length) return
      for (const n of list) {
        const m = { ...n.message, timestamp: Date.now() + nudged.size }
        nudged.add(m.timestamp)
        agent.steer(m)
      }
      this.emitNudges(id)
    }
    // Written while the run was getting ready: read along with the message that started it.
    deliver()

    // When the model began writing this step's output: its speed is output tokens over the time it spent writing.
    let firstOutputAt: number | null = null
    let saveTimer: ReturnType<typeof setTimeout> | null = null
    const scheduleSave = () => {
      if (saveTimer) return
      saveTimer = setTimeout(() => {
        saveTimer = null
        this.saveMessages(id, agent.state.messages)
      }, 750)
    }
    const flushSave = () => {
      if (saveTimer) {
        clearTimeout(saveTimer)
        saveTimer = null
      }
      this.saveMessages(id, agent.state.messages)
    }

    agent.subscribe((e) => {
      switch (e.type) {
        case 'message_start':
          if (e.message.role === 'assistant') firstOutputAt = null
          break
        case 'turn_end':
          // A stopped or failed step ends the run: its nudges go back to the queue instead.
          if (e.message.role === 'assistant' && (e.message.stopReason === 'aborted' || e.message.stopReason === 'error')) break
          deliver()
          break
        case 'tool_execution_update':
          if (e.partialResult?.details) partials.set(e.toolCallId, e.partialResult.details as ToolDetails)
          schedule()
          break
        case 'message_update': {
          const kind = e.assistantMessageEvent.type
          if (firstOutputAt === null && (kind === 'text_delta' || kind === 'thinking_delta' || kind === 'toolcall_delta')) firstOutputAt = Date.now()
          schedule()
          break
        }
        case 'tool_execution_start':
          schedule()
          break
        case 'message_end':
          // Saved with the message (providers ignore fields they don't know), for the reply's tok/s.
          if (e.message.role === 'assistant' && firstOutputAt !== null) (e.message as AssistantMessage & { genMs?: number }).genMs = Date.now() - firstOutputAt
          firstOutputAt = null
          // A nudge the agent just read shows in the chat where it landed.
          if (e.message.role === 'user' && nudged.has(e.message.timestamp)) {
            const ui = toUiMessages([e.message])[0]
            if (ui) emit({ sessionId: id, type: 'message', message: ui })
          }
          pushTurn()
          scheduleSave()
          break
        case 'tool_execution_end':
          pushTurn()
          scheduleSave()
          break
      }
    })


    const attributed = <T>(fn: () => T): T => (this.usage ? this.usage.run({ source: 'chat', ref: id }, fn) : fn())
    void attributed(async () => {
      let error: string | undefined
      try {
        await agent.prompt(message)
        // Automatic recovery for context overflow (compact + continue once) and transient provider errors (429/5xx backoff).
        let overflowRecovered = false
        for (let attempt = 1; attempt <= 2; attempt++) {
          if (agent.signal?.aborted) break
          const lastAssistant = agent.state.messages.findLast((m): m is AssistantMessage => m.role === 'assistant')
          if (!lastAssistant) break
          const win = this.contextWindow(model, this.get(id).contextLimit)
          const overflow = isContextOverflow(lastAssistant, win) || isRecoverableLength(lastAssistant, agent.state.model.maxTokens || 8192)
          if (overflow && !overflowRecovered && this.settings.get().autoCompact) {
            overflowRecovered = true
            this.ctx.log('chat', `context overflow detected; compacting and retrying`, id)
            try {
              const withoutFailed = agent.state.messages.slice(0, -1)
              const kept = await this.summariseHistory(id, model, withoutFailed, { splitTurns: true })
              agent.state.messages = kept
              startIndex = Math.max(0, kept.findLastIndex((m) => m.role === 'user'))
              await agent.continue()
              continue
            } catch (compactErr) {
              this.ctx.log('chat', 'overflow recovery compaction failed', errorMessage(compactErr))
              break
            }
          }
          if (lastAssistant.stopReason === 'error' && isRetryableAssistantError(lastAssistant)) {
            const delay = retryDelayMs({ baseDelayMs: 1000, maxAgentDelayMs: 20_000 }, attempt)
            this.ctx.log('chat', `transient provider error (${lastAssistant.errorMessage ?? 'error'}); retrying in ${delay}ms (${attempt}/2)`, id)
            await new Promise((r) => setTimeout(r, delay))
            if (agent.signal?.aborted) break
            agent.state.messages = agent.state.messages.slice(0, -1)
            await agent.continue()
            continue
          }
          break
        }
        error = agent.state.errorMessage
      } catch (err) {
        error = errorMessage(err)
      } finally {
        offMcpTools?.()
        if (timer) clearTimeout(timer)
        pushTurn()
        flushSave()
        this.active.delete(id)
        this.runtime.releaseComputer(id)
        // Local servers (LM Studio) load a model on first use: its real context size is known now.
        const ref = this.get(id).model
        if (ref && this.runtime.providers.list().find((p) => p.id === ref.providerId)?.kind === 'openai-compatible') {
          await this.runtime.providers.refreshModel(ref, { force: true, timeoutMs: 3000 }).catch(() => undefined)
        }
        // Written too late for this run (or it was stopped): back to the queue, which sends them once it ends.
        this.returnNudges(id)
        emit({ sessionId: id, type: 'end', error })
        const stopped = agent.state.messages.findLast((m) => m.role === 'assistant')?.stopReason === 'aborted'
        // A background job's run ended: its report goes back to the chat that started it.
        this.jobEnded(id, error, stopped)
        // Jobs that reported after this run's last step wake it again (not when the person stopped it: they wait for their next message).
        if (!stopped && this.jobReports(id).length) this.wakeSoon(id)
      }
      const finished = this.finished.get(id)
      this.finished.delete(id)
      // Spec → Ship goes on by itself when nothing needs the person (unless they turned that off): the spec and tickets
      // go straight into Build (unless the person wants to approve them), a finished build starts the review, and a
      // review that leaves nothing to fix (it fixes what it proves itself) finishes the workflow.
      const flow = this.get(id).workflow
      const spendPaused = this.checkSpendGuardrails(id)
      if (spendPaused && flow?.autoContinue !== false) {
        this.setWorkflowAutoContinue(id, false)
        this.ctx.emit('chat', { sessionId: id, type: 'setup' } satisfies ChatEvent)
      }
      const onward = !spendPaused && autoAdvances(finished, flow)
      if (!error && finished && onward && flow?.stage === finished.stage && flow.autoContinue !== false) {
        await this.advanceWorkflow(id)
          .then(() => this.ctx.emit('chat', { sessionId: id, type: 'setup' } satisfies ChatEvent))
          .catch((err) => this.ctx.log('chat', 'auto-continue failed', errorMessage(err)))
      }
      // Spec → Ship reached Done: the wrap-up's edits and anything else the chat changed itself are committed too.
      // Checked against the stage this run ran in first: a clean review that just started the wrap-up above must leave
      // the mark for the wrap-up's own run.
      const wrapped = flow?.stage === 'done' && this.wrapping.delete(id)
      if (wrapped && this.get(id).workspace) {
        // Clean up first: checkouts and worker branches the feature left behind go, and branches deleted with unmerged
        // work are noted in its decision log, which the final commit below includes.
        const cleanup = await cleanupWorkflow(this.get(id).workspace!, flow.slug).catch((err) => {
          this.ctx.log('chat', 'workflow clean-up failed', errorMessage(err))
          return null
        })
        const note = cleanup && cleanupLogLine(cleanup)
        if (note) await appendFeatureLog(this.get(id).workspace!, flow.slug, note).catch(() => undefined)
        if (cleanup?.left.length) this.ctx.log('chat', `workflow clean-up: ${cleanup.left.length} folder(s) still in use, retried later`, cleanup.left.join(', '))
        await commitWorkflowFinish(this.get(id).workspace!, flow.slug, this.workflowFiles(id))
          .then((hash) => hash && this.ctx.emit('chat', { sessionId: id, type: 'setup' } satisfies ChatEvent))
          .catch((err) => this.ctx.log('chat', 'final workflow commit failed', errorMessage(err)))
      }
      // Spec → Ship runs on its own: tell the person when it finishes, stops for them, or fails.
      const report = workflowReport({ error, finished, onward, wrapped: !!wrapped, slug: flow?.slug ?? null, reply: this.lastReply(id) })
      if (report) this.ctx.emit('chat', { sessionId: id, type: 'report', ...report } satisfies ChatEvent)
      if (!error) {
        const s = this.get(id)
        const target: MemoryScopeRef = s.workspace ? { scope: 'repo', scopeId: s.workspace } : s.projectId ? { scope: 'project', scopeId: s.projectId } : { scope: 'global', scopeId: 'global' }
        this.runtime.memories?.distillFromMessages(id, agent.state.messages, target)
        await this.retitle(id).catch((err) => this.ctx.log('chat', 'title failed', errorMessage(err)))
      }
    })
  }

  /** Chats whose message is shown but whose run is still getting ready (stopping one cancels it). */
  private starting = new Map<string, AbortController>()

  /** Chats whose Spec → Ship wrap-up is running: committed once it ends. */
  private wrapping = new Set<string>()

  /** Files the chat and its agents changed since its Spec → Ship workflow started (workspace-relative, undone ones left out). */
  private workflowFiles(id: string): string[] {
    const ui = this.messages(id)
    const start = Math.max(0, ui.findLastIndex((m) => m.workflowStage === 'grill'))
    const out = new Set<string>()
    const walk = (blocks: UiBlock[]) => {
      for (const b of blocks) {
        if (b.type !== 'tool') continue
        for (const c of b.trace.changes ?? []) if (!c.undone) out.add(c.path)
        if (b.trace.subagent) walk(b.trace.subagent.blocks)
      }
    }
    for (const m of ui.slice(start)) walk(m.blocks)
    return [...out]
  }

  /** The text of the chat's latest assistant message ('' when there is none). */
  private lastReply(id: string): string {
    const m = this.rawMessages(id).findLast((x) => x.role === 'assistant') as AssistantMessage | undefined
    return (m?.content ?? []).flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n')
  }

  private titling = new Set<string>()
  /** The workflow stage each running chat finished this turn, if any. */
  private finished = new Map<string, StageGate>()

  /**
   * Give the chat an AI-written title: after the first reply, and once more when the conversation
   * has grown (its subject is clearer by then). Titles the user typed are never replaced.
   */
  async retitle(id: string, opts: { force?: boolean } = {}): Promise<string | null> {
    const cfg = this.settings.get()
    const session = this.get(id)
    if ((!cfg.aiTitles && !opts.force) || (session.titleSource === 'user' && !opts.force) || this.titling.has(id)) return null
    const raw = this.rawMessages(id)
    const said = (m: AgentMessage) => {
      const c = (m as { content?: unknown }).content
      const parts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b) => b?.type === 'text' && !hidden(String(b.text))).map((b) => String(b.text)) : []
      return parts.join('\n').replace(/\s+/g, ' ').trim()
    }
    const users = raw.filter((m) => m.role === 'user').map(said).filter(Boolean)
    const done = session.titleTurns ?? 0
    const due = opts.force || (done === 0 ? users.length >= 1 : done < 4 && users.length >= 4)
    const model = cfg.titleModel ?? session.model
    if (!due || !model || !users.length) return null
    const reply = raw.filter((m) => m.role === 'assistant').map(said).find(Boolean) ?? ''
    const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)
    const excerpt = [
      ...users.slice(0, 2).map((u) => `User: ${clip(u, 700)}`),
      reply ? `Assistant: ${clip(reply, 700)}` : '',
      ...(users.length > 2 ? users.slice(-2).map((u) => `User (later): ${clip(u, 400)}`) : [])
    ]
      .filter(Boolean)
      .join('\n\n')
    this.titling.add(id)
    try {
      const { text } = await this.runtime.providers.complete(model, { system: TITLE_SYSTEM, prompt: `Conversation:\n\n${excerpt}\n\nTitle:`, maxTokens: 400, temperature: 0.3, thinking: 'off' })
      const title = cleanTitle(text)
      if (!title) {
        this.ctx.log('chat', `title: ${model.modelId} replied without a usable title`, JSON.stringify(text.slice(0, 200)))
        return null
      }
      // The user may have renamed the chat while the model was writing.
      if (this.get(id).titleSource === 'user' && !opts.force) return null
      this.update(id, { title, titleSource: 'ai', titleTurns: users.length })
      this.ctx.emit('chat', { sessionId: id, type: 'title', title } satisfies ChatEvent)
      return title
    } finally {
      this.titling.delete(id)
    }
  }

  /** Answer a quick tangential question using the session's model & recent messages without modifying history. */
  async sideAsk(id: string, question: string, history: { role: 'user' | 'assistant'; text: string }[] = []): Promise<string> {
    const q = question.trim()
    if (!q) throw new Error('Enter a question first')
    const session = this.get(id)
    const cfg = this.settings.get()
    const model = session.model ?? cfg.defaultModel
    if (!model) throw new Error('Pick a model in the composer or Settings first')
    const raw = this.rawMessages(id)
    const said = (m: AgentMessage) => {
      const c = (m as { content?: unknown }).content
      const parts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b) => b?.type === 'text' && !hidden(String(b.text))).map((b) => String(b.text)) : []
      return parts.join('\n').trim()
    }
    const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)
    const recent = raw
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-8)
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${clip(said(m), 900)}`)
      .filter((line) => !line.endsWith(': '))
    const prior = history.slice(-6).map((h) => `${h.role === 'user' ? 'Side question' : 'Side answer'}: ${clip(h.text, 600)}`)
    const context = [
      session.workspace ? `Workspace: ${session.workspace}` : '',
      recent.length ? `Recent thread excerpt:\n${recent.join('\n\n')}` : '',
      prior.length ? `Earlier side chat:\n${prior.join('\n')}` : ''
    ]
      .filter(Boolean)
      .join('\n\n')
    const { text } = await this.runtime.providers.complete(model, {
      system: 'You are answering a quick tangential side question alongside an active coding thread. Be concise, direct, and accurate. Do not claim to have edited files.',
      prompt: context ? `${context}\n\nQuestion: ${q}` : q,
      maxTokens: 900,
      temperature: 0.2,
      thinking: 'off'
    })
    return text.trim() || '(No response)'
  }

  private rawMessages(id: string): AgentMessage[] {
    const row = this.ctx.db.prepare('SELECT messages FROM sessions WHERE id = ?').get(id) as { messages: string } | undefined
    return json<AgentMessage[]>(row?.messages, [])
  }

  private saveMessages(id: string, messages: AgentMessage[]): void {
    // Screenshots beyond the latest few never go to the model again: don't keep them either.
    const pruned = pruneScreenshots(messages)
    this.ctx.db.prepare('UPDATE sessions SET messages = ?, preview = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(pruned), previewOf(messages), Date.now(), id)
    if (this.runtime.sessionSearch) {
      const title = (this.ctx.db.prepare('SELECT title FROM sessions WHERE id = ?').get(id) as { title?: string } | undefined)?.title ?? ''
      this.runtime.sessionSearch.indexSession(id, title, pruned)
    }
  }

  private row(id: string): SessionRow {
    const row = this.ctx.db.prepare('SELECT id, title, config, preview, created_at, updated_at FROM sessions WHERE id = ?').get(id) as SessionRow | undefined
    if (!row) throw new Error(`Unknown chat ${id}`)
    return row
  }
}

function toSession(row: SessionRow): ChatSession {
  const stored = json<SessionInput>(row.config, {})
  const config: SessionConfig = { ...DEFAULT_CONFIG, ...withoutCaps(stored) }
  // Efforts saved before the four levels ('off', 'minimal') read as Light.
  config.thinking = normalizeEffort(config.thinking)
  // Chats saved before permission modes carry the old switches: they map to a mode (and keep it once saved).
  if (!isPermissions(stored.permissions)) config.permissions = legacyPermissions(stored, config)
  return { id: row.id, title: row.title, ...config, ...permissionCaps(config.permissions), ...(row.preview ? { preview: row.preview } : {}), createdAt: row.created_at, updatedAt: row.updated_at }
}

/** One line from the latest turn: the reply's opening, or what was asked when there's no reply yet. */
export function previewOf(messages: AgentMessage[]): string {
  const text = (m: AgentMessage): string => {
    const c = (m as { content?: unknown }).content
    if (typeof c === 'string') return c
    if (!Array.isArray(c)) return ''
    return c
      .filter((b) => b?.type === 'text' && !hidden(String(b.text)) && !String(b.text).startsWith(SUMMARY_OPEN))
      .map((b) => String(b.text))
      .join(' ')
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'assistant' && m.role !== 'user') continue
    const line = text(m)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[#*_`>|[\]]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (line) return line.slice(0, 140)
  }
  return ''
}

/** A hand-off (`task`) as an agent run before it has reported anything: what its arguments say it is. */
export function pendingRun(args: unknown): SubagentRun {
  const a = (args ?? {}) as { description?: unknown; agent?: unknown; access?: unknown; kind?: unknown }
  const access = a.access === 'writer' || a.access === 'operator' ? a.access : 'reader'
  return {
    role: a.kind === 'check' ? 'verifier' : access === 'reader' ? 'scout' : 'worker',
    access: a.kind === 'check' ? 'operator' : access,
    ...(typeof a.agent === 'string' && a.agent ? { agent: a.agent } : {}),
    description: typeof a.description === 'string' && a.description ? a.description : 'Subagent',
    blocks: [],
    running: true
  }
}

/**
 * Collapse pi agent messages into UI turns: each user message becomes one bubble, and every
 * assistant/toolResult message until the next user message is folded into a single assistant
 * turn with interleaved thinking, text and tool traces.
 */
export function toUiMessages(messages: AgentMessage[], pending?: ReadonlySet<string>, partials?: ReadonlyMap<string, ToolDetails>, streaming?: AgentMessage): UiMessage[] {
  const out: UiMessage[] = []
  const results = new Map<string, ToolResultMessage<ToolDetails>>()
  for (const m of messages) if (m.role === 'toolResult') results.set(m.toolCallId, m as ToolResultMessage<ToolDetails>)

  let turn: UiMessage | null = null
  for (const m of messages) {
    if (m.role === 'user') {
      turn = null
      // Skill blocks from /name invocations and agent blocks from @name tags are listed; only the user's own text is shown.
      const skills: string[] = []
      const agents: string[] = []
      const parts: string[] = []
      const attachments: UiAttachment[] = []
      let summary: string | undefined
      let planApproval: UiMessage['planApproval']
      let workflowStage: UiMessage['workflowStage']
      let jobReports: UiMessage['jobReports']
      let jobFrom: string | undefined
      for (const c of typeof m.content === 'string' ? [{ type: 'text' as const, text: m.content }] : m.content) {
        if (c.type === 'image') attachments.push({ kind: 'image', mimeType: c.mimeType, data: c.data })
        else if (c.text.startsWith(JOBS_OPEN)) jobReports = parseJobReports(c.text)
        else if (c.text.startsWith(JOB_BRIEF_OPEN)) jobFrom = c.text.slice(JOB_BRIEF_OPEN.length, c.text.indexOf('"', JOB_BRIEF_OPEN.length))
        else if (c.text.startsWith(STAGE_OPEN)) workflowStage = c.text.slice(STAGE_OPEN.length, c.text.indexOf('"', STAGE_OPEN.length)) as WorkflowStage
        else if (c.text.startsWith(PLAN_OPEN)) planApproval = c.text.startsWith(`${PLAN_OPEN}manual"`) ? 'manual' : 'auto'
        else if (c.text.startsWith(FILE_OPEN)) attachments.push(parseFileBlock(c.text)!)
        else if (c.text.startsWith(SUMMARY_OPEN)) summary = splitSummary({ role: 'user', content: [c], timestamp: 0 }).summary ?? ''
        else if (c.text.startsWith(SKILL_OPEN)) skills.push(c.text.slice(SKILL_OPEN.length, c.text.indexOf('"', SKILL_OPEN.length)))
        else if (c.text.startsWith(AGENT_OPEN)) agents.push(c.text.slice(AGENT_OPEN.length, c.text.indexOf('"', AGENT_OPEN.length)).replace(/&quot;/g, '"'))
        else parts.push(c.text)
      }
      out.push({ id: `m${m.timestamp}`, role: 'user', blocks: [{ type: 'text', text: parts.join('\n') }], createdAt: m.timestamp, ...(skills.length ? { skills } : {}), ...(agents.length ? { agents } : {}), ...(attachments.length ? { attachments } : {}), ...(summary !== undefined ? { summary } : {}), ...(planApproval ? { planApproval } : {}), ...(workflowStage ? { workflowStage } : {}), ...(jobReports ? { jobReports } : {}), ...(jobFrom ? { jobFrom } : {}) })
      continue
    }
    if (m.role !== 'assistant') continue
    const a = m as AssistantMessage
    if (!turn) {
      turn = { id: `m${a.timestamp}`, role: 'assistant', blocks: [], createdAt: a.timestamp, model: a.model, usage: { input: 0, output: 0, cached: 0, cost: 0 } }
      out.push(turn)
    }
    for (const block of a.content) {
      if (block.type === 'text') {
        if (block.text) pushText(turn.blocks, 'text', block.text)
      } else if (block.type === 'thinking') {
        if (block.thinking && !block.redacted) pushText(turn.blocks, 'thinking', block.thinking)
      } else if (block.type === 'toolCall') {
        const r = results.get(block.id)
        // A call in the reply still streaming in: the model is writing it, so it's under way, not failed.
        const writing = !r && m === streaming && !pending?.has(block.id)
        const trace: ToolTrace = {
          id: block.id,
          name: block.name,
          args: block.arguments,
          status: r ? (r.isError ? 'error' : 'ok') : writing || pending?.has(block.id) || a.stopReason === 'toolUse' ? 'running' : 'error',
          ...(writing ? { writing: true } : {}),
          ...(a.timestamp ? { startedAt: a.timestamp } : {}),
          ...(r?.timestamp ? { endedAt: r.timestamp } : {}),
          // A stripped result shows its original output; only the model sees the note.
          result: r ? ((r as StrippedResult).stripped ?? r.content).map((c) => (c.type === 'text' ? c.text : '[image]')).join('\n') : '',
          durationMs: r?.details?.durationMs ?? null,
          references: r?.details?.references ?? [],
          ...(r?.details?.changes?.length ? { changes: r.details.changes } : {}),
          ...((r?.details?.subagent ?? partials?.get(block.id)?.subagent)
            ? { subagent: (r?.details?.subagent ?? partials?.get(block.id)?.subagent) as unknown as SubagentRun }
            : block.name === 'task' && !r && (writing || pending?.has(block.id))
              ? // A hand-off still running with nothing reported yet (it just started, or the window reloaded): an agent run from its own arguments.
                { subagent: pendingRun(block.arguments) }
              : {}),
          ...(block.name === 'generate_image' ? { image: imageTrace(block.arguments, r, partials?.get(block.id)) } : {}),
          ...((block.name === 'publish_swatch' || block.name === 'publish_mockup') && r?.details?.swatch ? { swatch: r.details.swatch as unknown as SwatchTrace } : {}),
          ...(block.name === 'computer' && (r?.details as { action?: unknown } | undefined)?.action ? { computer: r!.details as unknown as ComputerTrace } : {}),
          ...(block.name === 'present_plan' && r?.details?.plan ? { plan: r.details.plan as unknown as PlanProposal } : {}),
          ...(block.name === 'ask_questions' && r?.details?.questions ? { questions: r.details.questions as unknown as QuestionRound } : {}),
          ...(block.name === 'finish_stage' && r?.details?.stageGate ? { stageGate: r.details.stageGate as unknown as StageGate } : {}),
          ...(block.name === 'openspec_step' && r?.details?.openspecStep ? { openspecStep: r.details.openspecStep as unknown as OpenSpecStepReport } : {}),
          ...(block.name === 'merge_confidence' && Array.isArray((r?.details as { signals?: unknown } | undefined)?.signals) ? { merge: r!.details as unknown as MergeConfidence } : {})
        }
        if (!r && a.stopReason !== 'toolUse' && !pending?.has(block.id)) trace.result = 'Interrupted before the tool ran'
        turn.blocks.push({ type: 'tool', trace })
      }
    }
    if (a.usage) {
      turn.usage!.input += a.usage.input
      turn.usage!.output += a.usage.output
      turn.usage!.cached = (turn.usage!.cached ?? 0) + (a.usage.cacheRead ?? 0)
      turn.usage!.cost += a.usage.cost?.total ?? 0
      // Only steps that were timed and streamed for a while count toward the speed (a reply sent in one piece has no rate).
      const genMs = (a as AssistantMessage & { genMs?: number }).genMs
      if (genMs && genMs >= 250 && a.usage.output > 0) {
        turn.usage!.genMs = (turn.usage!.genMs ?? 0) + genMs
        turn.usage!.genOutput = (turn.usage!.genOutput ?? 0) + a.usage.output
      }
    }
    if (a.stopReason === 'error') turn.error = a.errorMessage || 'The model returned an error'
    if (a.stopReason === 'aborted') turn.error = 'Stopped'
  }
  return out
}

/** The image card's state: final details, live progress, or an error built from the call. */
function imageTrace(args: unknown, r: ToolResultMessage<ToolDetails> | undefined, partial: ToolDetails | undefined): GeneratedImage {
  const a = (args ?? {}) as { prompt?: string; size?: string }
  const done = r?.details?.image as unknown as GeneratedImage | undefined
  if (done) return done
  if (r?.isError) return { status: 'error', prompt: a.prompt ?? '', size: a.size ?? 'auto', error: r.content.map((c) => (c.type === 'text' ? c.text : '')).join(' ') }
  return (partial?.image as unknown as GeneratedImage | undefined) ?? { status: 'queued', prompt: a.prompt ?? '', size: a.size ?? 'auto' }
}

function contentChars(m: UserMessage): number {
  if (typeof m.content === 'string') return m.content.length
  return m.content.reduce((n, c) => n + (c.type === 'text' ? c.text.length : 4800), 0)
}

function pushText(blocks: UiBlock[], type: 'text' | 'thinking', text: string): void {
  const last = blocks.at(-1)
  if (last && last.type === type) last.text += `\n\n${text}`
  else blocks.push({ type, text })
}
