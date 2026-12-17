import { savePlan } from './plans'
import type { AutoApprove, FileAccess, FileChange, Permissions, PlanFileChange, PlanProposal, QuestionRound, SpecWorkflow, StageGate, TodoItem, ReviewFinding } from '@shared/types'
import type { SettingsService } from '../core/settings'
import type { LspManager } from './lsp'
import { asksBeforeRisky } from '@shared/permissions'
import { buildWorkspaceTools, confine, describeWorkspaceTools, WORKSPACE_TOOL_NAMES, type ApprovalService, type CheckpointStore, type WorkspaceOptions } from './workspace'
import { terminalReadTool, type BackgroundShells, type ChatTerminals } from './shell'
import type { JsonValue } from '@earendil-works/pi-ai'
import type { UsageService } from '../core/usage'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { runInNewContext } from 'node:vm'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { searchCodeIndex } from './repomap'
import type { McpClientService } from '../mcp/client'
import type { SwarmBlackboard } from './blackboard'
import type { MemoryScopeKind, MemoryScopeRef } from '@shared/memory'
import type { MemoryStore, SessionSearchIndex } from './memory-store'
import { SCULTA_TOPICS, SCULTA_TX_ACTIONS, SCULTA_UNITS, SCULTA_VIEWS, scultaManager, type ScultaIoOpts } from './sculta'

const execFileAsync = promisify(execFile)
let rgBin: string | null | undefined

async function resolveRg(): Promise<string | null> {
  if (rgBin !== undefined) return rgBin
  const candidate = process.env.CLOTH_RG_PATH || 'rg'
  try {
    await execFileAsync(candidate, ['--version'], { timeout: 2000, windowsHide: true })
    rgBin = candidate
  } catch {
    rgBin = null
  }
  return rgBin
}
import { Type, type Static, type TSchema } from 'typebox'
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import type { BuiltinToolInfo, RagHit, RagMode, ToolWhere, WebResult } from '@shared/types'
import { formatHitsForModel, type RagService } from '../rag/rag'
import type { SkillService } from '../skills/skills'
import type { WebService } from '../web/web'
import type { CustomToolService } from '../tools/custom'
import { createSkill, createTool, indexKnowledge, RAG_INDEX_DESCRIPTION, SKILL_CREATE_DESCRIPTION, TOOL_CREATE_DESCRIPTION } from './hub'
import { docsOnly, openTickets } from './workflow'
import { git, repoRoot } from '../panel/git'
import type { HubAdmin } from './admin'
import { pausesBeforeApply, runOpenSpec } from './openspec'
import { memoryForPrompt, memoryLine } from '@shared/memory'
import { OPENSPEC_STEP_LABEL, type OpenSpecRun, type OpenSpecStepReport } from '@shared/types'

export interface ToolDetails {
  durationMs?: number
  references?: RagHit[]
  changes?: FileChange[]
  subagent?: JsonValue
  image?: JsonValue
  [key: string]: JsonValue | RagHit[] | FileChange[] | undefined
}

export interface ToolDeps {
  rag: RagService
  skills: SkillService
  web: WebService
  custom: CustomToolService
  usage?: UsageService
  approvals?: ApprovalService
  checkpoints?: CheckpointStore
  lsp?: LspManager
  /** The global coding rules folder (rules.ts). */
  rulesDir?: string
  /** Where present_plan saves plans (plans.ts). */
  plansDir?: string
  /** Where Cloth installs formatters and linters (formatter-install.ts). */
  formattersDir?: string
  /** For the formatting and linting settings. */
  settings?: SettingsService
  /** Commands chats run with run_in_background (shell.ts). */
  background?: BackgroundShells
  /** The chats' terminals (the Terminal panel), for terminal_read. */
  terminals?: ChatTerminals
  /** Cloth itself: other chats, and setting up agents, automations, MCP servers and providers (admin.ts). */
  hub?: HubAdmin
  /** Saved agents: the memory of the one this is (`remember`). */
  agents?: { find(id: string | null | undefined): { memory: boolean } | null; readMemory(id: string): string; writeMemory(id: string, text: string): string }
  /** Connected external MCP servers (discovery, resources, prompts). */
  mcp?: McpClientService
  /** Session-scoped swarm blackboard for multi-agent coordination. */
  blackboard?: SwarmBlackboard
  /** Scoped durable memory store (global / project / repo / agent). */
  memories?: MemoryStore
  /** FTS5 cross-chat search index across past sessions. */
  sessionSearch?: SessionSearchIndex
}

export interface ToolScope {
  collectionIds: string[]
  knowledgeEnabled?: boolean
  skillsEnabled: boolean
  webEnabled?: boolean
  customTools?: boolean
  workspace: string | null
  /** Secondary read-only workspace roots for cross-repo inspection (multi-root workspaces). */
  extraWorkspaces?: string[]
  /** Default read-only. Write access needs a session to ask for approvals. */
  fileAccess?: FileAccess
  shell?: boolean
  sessionId?: string
  /** Chat project id, used for project-scoped semantic memories. */
  projectId?: string | null
  autoApprove?: () => AutoApprove
  onAlways?: (scope: 'edits' | 'all') => void
  /**
   * The chat's permission mode, live (none outside chats: flows and automations count as manual).
   * fileAccess / shell / autoApprove above are derived from it (permissionCaps).
   */
  permissions?: () => Permissions
  /** Offer the `task` tool (top-level chat agents only). */
  subagents?: boolean
  /** 0 for the chat agent, 1 inside a subagent. */
  depth?: number
  /** Language-server tools and post-edit type checks (default on). */
  codeIntel?: boolean
  /** Offer generate_image (chat agents, when an image model is configured). */
  images?: boolean
  /** Offer the computer tool (top-level agents on a model that sees images). */
  computerUse?: boolean
  /** Whether the active model accepts image blocks in tool results (e.g. inline 3D PNG renders). */
  vision?: boolean
  /** The chat behind computer use: its consent, and stopping its run. Without it the tool refuses to start. */
  computer?: { granted(): boolean; grant(): void; stop(): void }
  /** Who holds the computer during this run (defaults to the chat). */
  computerOwner?: string
  /** Only these custom tools (by name); null/undefined = every enabled one. */
  toolNames?: string[] | null
  /** Only these skills (by name); null/undefined = all. */
  skillNames?: string[] | null
  /** Skills left out of the list and skill_use (a chat's Off skills). */
  skillsOff?: string[]
  /** Skills whose instructions are in the system prompt (a chat's Always skills). */
  skillsAlways?: string[]
  /** Tools switched off by name. */
  disabledTools?: string[]
  /** Commands may run without asking, but only these (an automation's allowlist; anything else is refused). */
  commandAllow?: string[] | null
  /** Only these tools, by name (an automation's exact list); null/undefined = no such limit. */
  onlyTools?: string[] | null
  /** The saved agent this agent is (it doesn't delegate to itself). */
  agentId?: string | null
  /** A file was written in the workspace by a custom tool (absolute path). */
  onFile?: (abs: string) => void
  /** External MCP servers (by id) whose tools this agent gets. */
  mcpServers?: string[]
  /** External MCP servers whose full tool schemas have been explicitly loaded into this chat via `mcp_discover`. */
  mcpLoaded?: Set<string>
  /** Signals the active agent loop to hot-reload its toolset on the next turn (after `tool_create` or `mcp_discover`). */
  onToolsChanged?: () => void
  /** The workspace is a container copy: commands run there with bash. */
  container?: { image: string; folder: string | null; exec: NonNullable<WorkspaceOptions['shellExec']> }
  /** The agent picks a tier for each job it hands to `task` (a chat's autoTiers). */
  autoTiers?: boolean
  /** The chat's current todo list (from its latest todo_write), for `task`'s step. */
  todos?: () => TodoItem[]
  /** The chat's Spec → Ship workflow, live (none outside such chats). */
  workflow?: () => SpecWorkflow | null
  /** Record the feature's docs folder name once the spec stage picks it. */
  setWorkflowSlug?: (slug: string) => void
  /** A stage of the workflow was just finished with `finish_stage` (the chat may move on by itself). */
  stageFinished?: (gate: StageGate) => void
  /** The chat's OpenSpec run, live (none outside OpenSpec mode). */
  openspec?: () => OpenSpecRun | null
  /** Record where the OpenSpec run is. */
  setOpenSpec?: (patch: Partial<OpenSpecRun>) => void
}

/** The chat is in OpenSpec mode and isn't finished. */
export function inOpenSpec(scope: ToolScope): boolean {
  const r = scope.openspec?.()
  return !!r && r.step !== 'done'
}

/** The chat is running Spec → Ship and isn't finished. */
export function inWorkflow(scope: ToolScope): boolean {
  const w = scope.workflow?.()
  return !!w && w.stage !== 'done'
}

/** The agent is in Plan mode now: read-only until the user approves a plan. */
export function inPlanMode(scope: ToolScope): boolean {
  return scope.permissions?.() === 'plan'
}

/** Skills an agent with this scope may see and load. */
export function allowedSkill(scope: ToolScope, name: string): boolean {
  return (!scope.skillNames || scope.skillNames.includes(name)) && !scope.skillsOff?.includes(name)
}

interface Ctx {
  deps: ToolDeps
  scope: ToolScope
}

/** Declarative built-in tool: listed read-only on the Tools page, instantiated per chat by scope. */
interface BuiltinSpec<P extends TSchema = TSchema> {
  name: string
  label: string
  group: BuiltinToolInfo['group']
  availability: string
  parameters: P
  description(ctx: Ctx | null): string
  when(ctx: Ctx): boolean
  run(params: Static<P>, ctx: Ctx, signal: AbortSignal | undefined, toolCallId: string): Promise<{ text: string; images?: { data: string; mimeType: string }[]; details?: ToolDetails; terminate?: boolean }>
}

const spec = <P extends TSchema>(s: BuiltinSpec<P>): BuiltinSpec => s as unknown as BuiltinSpec

function scopedCollections(ctx: Ctx) {
  if (ctx.scope.knowledgeEnabled === false) return []
  const all = ctx.deps.rag.listCollections()
  return ctx.scope.collectionIds.length ? all.filter((c) => ctx.scope.collectionIds.includes(c.id)) : all
}

export function webToHits(results: WebResult[]): RagHit[] {
  return results.map((r, i) => ({
    chunkId: r.url,
    docId: r.url,
    collectionId: 'web',
    title: r.title,
    source: r.url,
    sourceType: 'url',
    headingPath: r.engine ? `web · ${r.engine}` : 'web',
    text: r.snippet,
    score: 1 - i / Math.max(results.length, 1),
    bm25Rank: null,
    vectorRank: null
  }))
}

/**
 * A change to Cloth's own setup (an agent, an automation, a server, a provider) runs at once in Auto and
 * after the user's OK otherwise; declined, the tool fails with that reason.
 */
async function confirmHub(ctx: Ctx, signal: AbortSignal | undefined, toolCallId: string, what: string, detail: string): Promise<void> {
  if (ctx.scope.permissions?.() === 'auto' || !ctx.deps.approvals || !ctx.scope.sessionId) return
  const decision = await ctx.deps.approvals.request({ sessionId: ctx.scope.sessionId, toolCallId, kind: 'tool', tool: { server: 'Cloth', name: what }, command: detail.length > 4000 ? `${detail.slice(0, 4000)}…` : detail, risk: "Changes Cloth's setup for every chat" }, signal)
  if (decision === 'deny') throw new Error(`The user declined: ${what}`)
}

export const BUILTINS: BuiltinSpec[] = [
  spec({
    name: 'todo_write',
    label: 'Todo list',
    group: 'planning',
    availability: 'Chats (not headless flow agents)',
    parameters: Type.Object({
      todos: Type.Array(
        Type.Object({
          content: Type.String({ description: 'The task, as a short imperative sentence' }),
          status: Type.Union([Type.Literal('pending'), Type.Literal('in_progress'), Type.Literal('completed')])
        }),
        { description: 'The complete, updated list — it replaces the previous one' }
      )
    }),
    description: () =>
      'Plan and track multi-step work with a todo list the user can see. Write the full list each time (it replaces the previous one). Mark exactly one item in_progress while working on it and mark items completed as soon as they are done. Use for tasks with 3 or more steps; skip for simple questions.',
    when: (ctx) => !!ctx.scope.sessionId && !ctx.scope.depth,
    async run(p) {
      const todos = (p.todos ?? []).filter((t) => t && typeof t.content === 'string' && t.content.trim())
      const done = todos.filter((t) => t.status === 'completed').length
      const current = todos.find((t) => t.status === 'in_progress')
      return {
        text: todos.length ? `Todo list updated: ${done}/${todos.length} completed.${current ? ` In progress: ${current.content}` : ''}` : 'Todo list cleared.',
        details: { todos: todos.map((t) => ({ content: t.content.trim(), status: t.status })) }
      }
    }
  }),
  spec({
    name: 'present_plan',
    label: 'Present plan',
    group: 'planning',
    availability: 'Chats in Plan mode',
    parameters: Type.Object({
      title: Type.String({ description: 'What the plan does, in a few words' }),
      goal: Type.Optional(Type.String({ description: 'What the change achieves for the user, in one or two plain sentences' })),
      steps: Type.Array(Type.String(), { description: 'The concrete steps, in order: files to change and how, commands to run, checks to do' }),
      files: Type.Optional(
        Type.Array(
          Type.Object({
            path: Type.String({ description: "Relative to the chat's folder" }),
            change: Type.Union([Type.Literal('add'), Type.Literal('change'), Type.Literal('remove')])
          }),
          { description: 'The files the plan will add, change or remove, tests included' }
        )
      ),
      notes: Type.Optional(Type.String({ description: 'Risks, open questions or assumptions the user should know before approving' })),
      diagram: Type.Optional(
        Type.String({
          description:
            'Only when the change adds or changes states (a status field, a workflow, a lifecycle, a UI flow, a protocol): a Mermaid stateDiagram-v2 of them as they will be after the change, without the ```mermaid fence. Name states in plain words the user uses, label each arrow with the event or action that moves it, put conditions in [brackets], keep it to 20 arrows or fewer, and mark the start with [*].'
        })
      )
    }),
    description: () =>
      'Present your plan to the user for approval, then stop. Call it once you have explored enough to know what to change: a short title, the goal in a sentence, concrete ordered steps, the files it will add, change or remove (tests included), and notes for risks or open questions. The user approves it — the chat then leaves Plan mode and you carry it out — or asks for changes, and you revise and present it again.',
    when: (ctx) => !!ctx.scope.sessionId && !ctx.scope.depth && inPlanMode(ctx.scope),
    async run(p, ctx) {
      const steps = (p.steps ?? []).map((x) => String(x).trim()).filter(Boolean)
      if (!steps.length) throw new Error('A plan needs at least one step')
      const diagram = String(p.diagram ?? '')
        .trim()
        .replace(/^```(?:mermaid)?\s*\n?|\n?```\s*$/g, '')
        .trim()
      const goal = String(p.goal ?? '').trim()
      const seen = new Set<string>()
      const files: PlanFileChange[] = []
      for (const f of p.files ?? []) {
        const path = String(f?.path ?? '')
          .trim()
          .replace(/\\/g, '/')
          .replace(/^\.\//, '')
        if (!path || seen.has(path) || !['add', 'change', 'remove'].includes(f.change)) continue
        seen.add(path)
        files.push({ path, change: f.change })
      }
      const plan: PlanProposal = {
        title: String(p.title ?? '').trim() || 'Plan',
        ...(goal ? { goal } : {}),
        steps,
        ...(files.length ? { files: files.slice(0, 100) } : {}),
        ...(p.notes?.trim() ? { notes: p.notes.trim() } : {}),
        ...(diagram ? { diagram } : {})
      }
      // Kept as a Markdown file beside settings; a plan that can't be saved is still shown.
      if (ctx.deps.plansDir) {
        try {
          plan.file = savePlan(ctx.deps.plansDir, plan, { chatId: ctx.scope.sessionId ?? null })
        } catch {
          /* the folder isn't writable: the plan still shows in the chat */
        }
      }
      return {
        text: `Plan presented to the user (${steps.length} step${steps.length === 1 ? '' : 's'}). Stop here: the user will approve it or ask for changes.`,
        details: { plan: plan as unknown as ToolDetails[string] },
        terminate: true
      }
    }
  }),
  spec({
    name: 'ask_questions',
    label: 'Ask questions',
    group: 'planning',
    availability: 'Chats grilling in Spec → Ship',
    parameters: Type.Object({
      round: Type.Integer({ description: 'Which round this is, from 1' }),
      questions: Type.Array(
        Type.Object({
          title: Type.String({ description: 'The decision, as a short question' }),
          context: Type.Optional(Type.String({ description: 'What the person needs to know to decide: the options, what the code does today' })),
          recommendation: Type.String({ description: 'Your recommended answer, worded so that "yes" accepts it' })
        }),
        { description: 'Every decision that can be settled now (its prerequisites are answered)' }
      ),
      recorded: Type.Optional(Type.String({ description: 'What you wrote down this round, e.g. "Glossary +2 terms · 1 decision record"' }))
    }),
    description: () =>
      'Ask the person this round of grilling questions and stop. Each question gets your recommended answer. They answer each one (or accept all your recommendations) and the next round starts from their answers.',
    when: (ctx) => !!ctx.scope.sessionId && !ctx.scope.depth && ctx.scope.workflow?.()?.stage === 'grill',
    async run(p, ctx) {
      const questions = (p.questions ?? [])
        .map((q) => ({ title: String(q.title ?? '').trim(), ...(q.context?.trim() ? { context: q.context.trim() } : {}), recommendation: String(q.recommendation ?? '').trim() }))
        .filter((q) => q.title && q.recommendation)
      if (!questions.length) throw new Error('A round needs at least one question with a recommendation')
      const round: QuestionRound = { round: Math.max(1, Math.round(Number(p.round) || 1)), questions, ...(p.recorded?.trim() ? { recorded: p.recorded.trim() } : {}) }
      return {
        text: `Round ${round.round} sent (${questions.length} question${questions.length === 1 ? '' : 's'}). Stop here and wait for the answers.`,
        details: { questions: round as unknown as ToolDetails[string] },
        terminate: true
      }
    }
  }),
  spec({
    name: 'finish_stage',
    label: 'Finish stage',
    group: 'planning',
    availability: 'Chats running Spec → Ship',
    parameters: Type.Object({
      summary: Type.Array(Type.String(), { description: 'What this stage produced, one short line each' }),
      files: Type.Optional(Type.Array(Type.String(), { description: 'Files this stage wrote, relative to the workspace' })),
      slug: Type.Optional(Type.String({ description: 'Grill: the feature folder name under docs/specs/ the spec was written to' })),
      unfinished: Type.Optional(Type.Array(Type.String(), { description: 'Build only: numbers of the tickets left partly done, with criteria still unticked' })),
      findings: Type.Optional(
        Type.Array(
          Type.Object({
            axis: Type.Union([Type.Literal('spec'), Type.Literal('break'), Type.Literal('safety'), Type.Literal('standards')], { description: 'spec: a criterion missing or wrong; break: the break check broke it, or found something else it breaks; standards: your own review of the diff' }),
            fix: Type.Boolean({ description: 'true: must be fixed before this ships; false: optional' }),
            title: Type.String({ description: 'What is wrong, in one or two sentences' }),
            where: Type.Optional(Type.String({ description: 'File and line, or the criterion' })),
            proof: Type.Optional(
              Type.Object({ command: Type.String(), observed: Type.String(), expected: Type.Optional(Type.String()) }, { description: 'How a check proved it: the command, what it printed, and what was required' })
            ),
            status: Type.Optional(Type.Union([Type.Literal('open'), Type.Literal('fixed')], { description: 'fixed: you fixed it and its command now passes' }))
          }),
          { description: 'Review only: every finding' }
        )
      ),
      rounds: Type.Optional(Type.Integer({ description: 'Review only: how many rounds of fixes you made' })),
      attention: Type.Optional(Type.Array(Type.String(), { description: 'Review only: weak evidence or gaps a reader should know, one line each' }))
    }),
    description: () =>
      "Finish the workflow's current stage: show the person what it produced and stop. Cloth starts the next stage by itself when nothing needs the person, and otherwise waits for their OK; if they ask for changes, make them and call this again.",
    when: (ctx) => !!ctx.scope.sessionId && !ctx.scope.depth && inWorkflow(ctx.scope),
    async run(p, ctx) {
      const w = ctx.scope.workflow?.()
      if (!w || w.stage === 'done') throw new Error('This chat is not running a workflow stage')
      const summary = (p.summary ?? []).map((x) => String(x).trim()).filter(Boolean)
      if (!summary.length) throw new Error('Say what the stage produced')
      const slug = p.slug?.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
      // A finished spec is listed in docs/specs/README.md: a new feature never takes its folder, or it would overwrite it.
      if (slug && slug !== w.slug && ctx.scope.workspace && (await earlierSpec(ctx.scope.workspace, slug)))
        throw new Error(`docs/specs/${slug} is an earlier, finished spec. Give this feature its own new slug; if it changes that feature, name the earlier spec and its criteria under "Changes to earlier specs".`)
      if (slug) ctx.scope.setWorkflowSlug?.(slug)
      if ((w.stage === 'grill' || w.stage === 'spec' || w.stage === 'tickets') && !(slug || w.slug)) throw new Error('Grill ends with the spec written: give its slug (the folder under docs/specs/)')
      // A built ticket is ticked off in its file, which is what the board shows; one left partly done is named.
      if (w.stage === 'build' && w.slug && ctx.scope.workspace) {
        const unfinished = new Set((p.unfinished ?? []).map((n) => String(n).replace(/\D/g, '').padStart(2, '0')))
        const open = (await openTickets(join(ctx.scope.workspace, 'docs', 'specs', w.slug, 'tickets'))).filter((n) => !unfinished.has(n))
        if (open.length)
          throw new Error(
            `${open.length === 1 ? 'Ticket' : 'Tickets'} ${open.join(', ')} still ${open.length === 1 ? 'has' : 'have'} unticked criteria. Tick each criterion that is met in its ticket file (- [x]); list a ticket left partly done in \`unfinished\` and say what is left in the summary.`
          )
      }
      const files = [...new Set((p.files ?? []).map((f) => String(f).trim().replace(/\\/g, '/')).filter(Boolean))]
      const axes: ReviewFinding['axis'][] = ['spec', 'break', 'safety', 'standards']
      const findings: ReviewFinding[] =
        w.stage === 'review'
          ? (p.findings ?? [])
              .map((f): ReviewFinding => {
                const proof = f.proof && String(f.proof.command ?? '').trim() && String(f.proof.observed ?? '').trim() ? f.proof : null
                return {
                  axis: axes.includes(f.axis) ? f.axis : 'spec',
                  fix: !!f.fix,
                  title: String(f.title ?? '').trim(),
                  ...(f.where?.trim() ? { where: f.where.trim() } : {}),
                  ...(proof ? { proof: { command: proof.command.trim(), observed: proof.observed.trim(), ...(proof.expected?.trim() ? { expected: proof.expected.trim() } : {}) } } : {}),
                  ...(f.status === 'fixed' ? { status: 'fixed' as const } : f.fix ? { status: 'open' as const } : {})
                }
              })
              .filter((f) => f.title)
          : []
      const attention = w.stage === 'review' ? (p.attention ?? []).map((a) => String(a).trim()).filter((a) => a && !/^(none|nothing)\.?$/i.test(a)) : []
      const rounds = w.stage === 'review' && typeof p.rounds === 'number' && p.rounds > 0 ? Math.floor(p.rounds) : 0
      const gate: StageGate = {
        stage: w.stage,
        summary,
        ...(files.length ? { files } : {}),
        ...(findings.length ? { findings } : {}),
        ...(rounds ? { rounds } : {}),
        ...(attention.length ? { attention } : {})
      }
      ctx.scope.stageFinished?.(gate)
      return {
        text: 'Shown to the person. Stop here: they approve it (the next stage starts) or ask for changes.',
        details: { stageGate: gate as unknown as ToolDetails[string] },
        terminate: true
      }
    }
  }),
  spec({
    name: 'ask_user',
    label: 'Ask the user',
    group: 'planning',
    availability: 'Chats (not flows or subagents)',
    parameters: Type.Object({
      question: Type.String({ description: 'The question, self-contained and specific' }),
      options: Type.Optional(Type.Array(Type.String(), { description: 'Suggested answers to pick from (2-6 short options). Leave out for a free-text answer.' })),
      multiple: Type.Optional(Type.Boolean({ description: 'Allow picking several options (default false)' })),
      allowOther: Type.Optional(Type.Boolean({ description: 'Also accept a typed answer besides the options (default true)' }))
    }),
    description: () =>
      'Ask the user a question and wait for the answer. Use it when you need a decision, a preference or missing information that you cannot find out yourself, instead of guessing — e.g. choosing between approaches or confirming scope. Offer options when the likely answers are known. Ask one focused question at a time; do not ask for things you can look up.',
    when: (ctx) => !!ctx.scope.sessionId && !ctx.scope.depth && !!ctx.deps.approvals,
    async run(p, ctx, signal, toolCallId) {
      const options = [...new Set((p.options ?? []).map((o) => String(o).trim()).filter(Boolean))].slice(0, 8)
      const answer = await ctx.deps.approvals!.ask(
        { sessionId: ctx.scope.sessionId!, toolCallId, question: p.question.trim(), options, multiple: !!p.multiple && options.length > 1, allowOther: p.allowOther !== false || !options.length },
        signal
      )
      return answer === null
        ? { text: 'The user skipped this question. Continue with your best judgement and say which assumption you made.', details: { answer: null } }
        : { text: `The user answered: ${answer}`, details: { answer } }
    }
  }),
  spec({
    name: 'rag_search',
    label: 'Knowledge search',
    group: 'knowledge',
    availability: 'Chats whose knowledge scope includes at least one collection',
    parameters: Type.Object({
      query: Type.String({ description: 'Focused search query' }),
      collections: Type.Optional(Type.Array(Type.String(), { description: 'Collection names to restrict to' })),
      k: Type.Optional(Type.Number({ description: 'Number of results (default 6)' })),
      mode: Type.Optional(Type.Union([Type.Literal('hybrid'), Type.Literal('keyword'), Type.Literal('vector')]))
    }),
    description: (ctx) =>
      `Search the local knowledge base (hybrid BM25 + vector).${ctx ? ` Collections: ${scopedCollections(ctx).map((c) => c.name).join(', ')}.` : ''} Call it several times with different phrasings when the first results are thin. Cite results as [n].`,
    when: (ctx) => scopedCollections(ctx).length > 0,
    async run(p, ctx) {
      const allowed = scopedCollections(ctx).map((c) => c.id)
      const requested = p.collections?.length ? p.collections.map((n) => ctx.deps.rag.findCollection(n)?.id).filter((id): id is string => !!id && allowed.includes(id)) : allowed
      const res = await ctx.deps.rag.search({ query: p.query, collectionIds: requested.length ? requested : allowed, k: p.k ?? 6, mode: (p.mode ?? 'hybrid') as RagMode })
      const notes = res.notes.length ? `\n\nNotes: ${res.notes.join('; ')}` : ''
      return { text: formatHitsForModel(res.hits) + notes, details: { references: res.hits } }
    }
  }),
  spec({
    name: 'rag_index',
    label: 'Index knowledge',
    group: 'knowledge',
    availability: 'Chats with knowledge on (not flows or subagents; local paths only inside the workspace)',
    parameters: Type.Object({
      collection: Type.String({ description: 'Collection name, as the user gave it' }),
      create: Type.Optional(Type.Boolean({ description: 'Create the collection if it does not exist (default true)' })),
      description: Type.Optional(Type.String({ description: 'Description for a new collection' })),
      title: Type.Optional(Type.String({ description: 'Title for text' })),
      text: Type.Optional(Type.String({ description: 'Markdown or plain text to index' })),
      urls: Type.Optional(Type.Array(Type.String(), { description: 'Web pages to fetch and index' })),
      crawl: Type.Optional(Type.Boolean({ description: 'Follow links on the same site from each URL' })),
      maxPages: Type.Optional(Type.Number({ description: 'Page limit when crawling (default 25)' })),
      paths: Type.Optional(Type.Array(Type.String(), { description: 'Workspace files or folders to index' }))
    }),
    description: () => RAG_INDEX_DESCRIPTION,
    when: (ctx) => ctx.scope.knowledgeEnabled !== false && !!ctx.scope.sessionId && !ctx.scope.depth,
    async run(p, ctx) {
      const root = ctx.scope.workspace
      const text = await indexKnowledge(ctx.deps.rag, p, { resolvePath: root ? (x) => confine(root, x) : undefined })
      return { text, details: { collection: p.collection } }
    }
  }),
  spec({
    name: 'web_search',
    label: 'Web search',
    group: 'web',
    availability: 'Chats with web access on; engine chosen in Settings (SearXNG or Obscura)',
    parameters: Type.Object({
      query: Type.String({ description: 'Search query' }),
      k: Type.Optional(Type.Number({ description: 'Number of results (default from Settings)' }))
    }),
    description: () => 'Search the public web. Returns titles, URLs and snippets; follow up with web_fetch to read a page. Cite results as [n].',
    when: (ctx) => !!ctx.scope.webEnabled,
    async run(p, ctx, signal) {
      const res = await ctx.deps.web.search(p.query, { k: p.k, signal })
      const text = res.results.length
        ? res.results.map((r, i) => `[${i + 1}] ${r.title}\nurl: ${r.url}\n${r.snippet}`).join('\n\n')
        : 'No results.'
      return { text: `${text}\n\n(engine: ${res.engine}, ${res.tookMs}ms)`, details: { references: webToHits(res.results), engine: res.engine } }
    }
  }),
  spec({
    name: 'web_fetch',
    label: 'Fetch web page',
    group: 'web',
    availability: 'Chats with web access on',
    parameters: Type.Object({ url: Type.String({ description: 'http(s) URL to read' }) }),
    description: () => 'Fetch a web page and return its main content as Markdown.',
    when: (ctx) => !!ctx.scope.webEnabled,
    async run(p, ctx, signal) {
      const page = await ctx.deps.web.fetchPage(p.url, signal)
      return { text: `# ${page.title}\nsource: ${p.url}\n\n${page.markdown}`, details: { url: p.url, via: page.via } }
    }
  }),
  spec({
    name: 'skill_list',
    label: 'List skills',
    group: 'skills',
    availability: 'Chats with skills on',
    parameters: Type.Object({}),
    description: () => 'List the skills available in the Cloth skill hub.',
    when: (ctx) => ctx.scope.skillsEnabled,
    async run(_p, ctx) {
      const skills = (await ctx.deps.skills.list()).filter((s) => allowedSkill(ctx.scope, s.name))
      return { text: skills.map((s) => `- ${s.name}: ${s.description}`).join('\n') || 'No skills installed.' }
    }
  }),
  spec({
    name: 'skill_use',
    label: 'Load skill',
    group: 'skills',
    availability: 'Chats with skills on',
    parameters: Type.Object({
      name: Type.String(),
      file: Type.Optional(Type.String({ description: 'Relative path of a bundled file to read instead of SKILL.md' }))
    }),
    description: () => 'Load the full instructions of a skill by name (and optionally one of its bundled files). Load a skill before doing a task it covers.',
    when: (ctx) => ctx.scope.skillsEnabled,
    async run(p, ctx) {
      if (!allowedSkill(ctx.scope, p.name)) throw new Error(`The skill "${p.name}" is not available here`)
      if (p.file) return { text: await ctx.deps.skills.readFile(p.name, p.file), details: { skill: p.name, file: p.file } }
      try {
        const s = await ctx.deps.skills.get(p.name)
        const extra = s.files.filter((f) => f !== 'SKILL.md' && f !== 'evals.json')
        return {
          text: `# Skill: ${s.name}\n${s.description}\n\n${ctx.deps.skills.instructions(s)}${extra.length ? `\n\nBundled files (read with skill_use + file): ${extra.join(', ')}` : ''}`,
          details: { skill: s.name }
        }
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code
        if (code === 'ENOENT') {
          const available = (await ctx.deps.skills.list().catch(() => []))
            .filter((s) => allowedSkill(ctx.scope, s.name))
            .map((s) => s.name)
          const q = p.name.toLowerCase()
          const terms = q.split(/[-_\s]+/).filter((t) => t.length >= 2)
          const close = available
            .map((name) => ({ name, score: terms.filter((t) => name.includes(t)).length }))
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, 6)
            .map((x) => x.name)
          const hint = close.length
            ? ` Closest installed skills: ${close.join(', ')}.`
            : available.length
              ? ` Installed skills include: ${available.slice(0, 12).join(', ')}.`
              : ''
          return {
            text: `Skill "${p.name}" is not installed — do not retry it.${hint} Only load skills listed in the system prompt.`,
            details: { skill: p.name }
          }
        }
        throw err
      }
    }
  }),
  spec({
    name: 'skill_create',
    label: 'Create skill',
    group: 'skills',
    availability: 'Chats with skills on (not flows or subagents)',
    parameters: Type.Object({
      name: Type.String({ description: 'kebab-case name' }),
      description: Type.String({ description: 'What the skill does and when to use it' }),
      instructions: Type.String({ description: 'The SKILL.md body in Markdown' }),
      files: Type.Optional(Type.Array(Type.Object({ path: Type.String(), content: Type.String() }), { description: 'Supporting files by relative path' }))
    }),
    description: () => SKILL_CREATE_DESCRIPTION,
    when: (ctx) => ctx.scope.skillsEnabled && !!ctx.scope.sessionId && !ctx.scope.depth,
    async run(p, ctx) {
      return { text: await createSkill(ctx.deps.skills, p), details: { skill: p.name } }
    }
  }),
  spec({
    name: 'tool_create',
    label: 'Create tool',
    group: 'tools',
    availability: 'Chats with custom tools on (not flows or subagents)',
    parameters: Type.Object({
      name: Type.String({ description: 'snake_case tool name' }),
      description: Type.String({ description: 'What the tool does and when to call it' }),
      kind: Type.Union([Type.Literal('http'), Type.Literal('javascript'), Type.Literal('command'), Type.Literal('prompt')]),
      params: Type.Optional(
        Type.Array(
          Type.Object({
            name: Type.String(),
            type: Type.Optional(Type.Union([Type.Literal('string'), Type.Literal('number'), Type.Literal('boolean'), Type.Literal('json')])),
            description: Type.Optional(Type.String()),
            required: Type.Optional(Type.Boolean())
          })
        )
      ),
      config: Type.Record(Type.String(), Type.Any(), { description: 'Kind-specific settings (see the tool description)' }),
      replace: Type.Optional(Type.Boolean({ description: 'Update a tool you created earlier with this name' }))
    }),
    description: () => TOOL_CREATE_DESCRIPTION,
    when: (ctx) => ctx.scope.customTools !== false && !!ctx.scope.sessionId && !ctx.scope.depth,
    async run(p, ctx) {
      // On as soon as it's made, in this chat and every other.
      const made = createTool(ctx.deps.custom, p, 'chat')
      ctx.scope.onToolsChanged?.()
      return { text: `${made.text.replace(/\.$/, '')}, in this chat and any other. It is ready to call on your next step.`, details: { toolId: made.tool.id, enabled: true } }
    }
  }),
  spec({
    name: 'openspec',
    label: 'OpenSpec',
    group: 'planning',
    availability: 'Chats in OpenSpec mode with a folder on this PC',
    parameters: Type.Object({
      args: Type.Array(Type.String(), { description: 'The CLI arguments, e.g. ["validate", "add-rate-limit", "--strict", "--json"]' })
    }),
    description: () => 'Run the openspec CLI (@fission-ai/openspec) in the chat’s folder and return its output and exit code. Use --json where the command supports it.',
    when: (ctx) => inOpenSpec(ctx.scope) && !!ctx.scope.workspace && !ctx.scope.container,
    async run(p, ctx, signal) {
      if (!p.args.length) throw new Error('Pass the command, e.g. ["list", "--json"]')
      const out = await runOpenSpec(ctx.scope.workspace!, p.args, signal)
      const text = [`$ openspec ${p.args.join(' ')}`, `exit ${out.code}`, out.stdout.trim(), out.stderr.trim() ? `[stderr]\n${out.stderr.trim()}` : ''].filter(Boolean).join('\n')
      return { text, details: { exitCode: out.code } }
    }
  }),
  spec({
    name: 'openspec_step',
    label: 'OpenSpec step',
    group: 'planning',
    availability: 'Chats in OpenSpec mode',
    parameters: Type.Object({
      step: Type.Union(['setup', 'propose', 'validate', 'apply', 'verify', 'archive', 'ship', 'done'].map((s) => Type.Literal(s)), { description: 'The step you are starting (done at the very end)' }),
      summary: Type.String({ description: 'One or two plain sentences: what this step did or will do, with the commands that matter' }),
      change: Type.Optional(Type.String({ description: 'The change name, once chosen' })),
      tasks: Type.Optional(Type.Object({ done: Type.Integer(), total: Type.Integer() }, { description: 'tasks.md progress' })),
      pr: Type.Optional(Type.String({ description: 'The pull request URL, once opened' }))
    }),
    description: () => 'Report where the OpenSpec run is: the step you are starting, with a short summary. The person sees each report as a card and a progress strip.',
    when: (ctx) => inOpenSpec(ctx.scope) && !!ctx.scope.sessionId && !ctx.scope.depth,
    async run(p, ctx) {
      const run = ctx.scope.openspec!()!
      const change = p.change?.trim() || run.change
      const report: OpenSpecStepReport = { step: p.step as OpenSpecStepReport['step'], change, summary: p.summary, ...(p.tasks ? { tasks: p.tasks } : {}), ...(p.pr ? { pr: p.pr } : {}) }
      if (p.step === 'apply' && pausesBeforeApply(run)) {
        ctx.scope.setOpenSpec?.({ step: 'validate', change, awaitingReview: true })
        return {
          text: 'Paused before Apply: the person reads the proposal first. End your reply now with a short summary of the proposal and where its files are. Carry on with Apply when they answer.',
          details: { openspecStep: { ...report, step: 'validate', summary: p.summary } as unknown as ToolDetails[string] },
          terminate: true
        }
      }
      ctx.scope.setOpenSpec?.({ step: report.step, change, ...(p.tasks ? { tasks: p.tasks } : {}), ...(p.pr ? { pr: p.pr } : {}) })
      return { text: `${OPENSPEC_STEP_LABEL[report.step]} recorded.`, details: { openspecStep: report as unknown as ToolDetails[string] } }
    }
  }),
  spec({
    name: 'session_list',
    label: 'List chats',
    group: 'hub',
    availability: 'Chats and their subagents',
    parameters: Type.Object({
      query: Type.Optional(Type.String({ description: 'Words to match in the title, the last line or the project name; empty lists every chat' })),
      limit: Type.Optional(Type.Number({ description: 'At most this many, newest first (default 30)' }))
    }),
    description: () => "List the user's other Cloth chats (id, title, project, last activity, last line), newest first. Use it when the user refers to another conversation, or earlier work may already be in one; then read it with session_read.",
    when: (ctx) => !!ctx.deps.hub && !!ctx.scope.sessionId,
    async run(p, ctx) {
      // The chat's own agent already has this chat in context, so it is left out; a subagent, which can't see the
      // conversation, still gets it, marked "(this chat)".
      return { text: ctx.deps.hub!.listChats(p.query ?? '', p.limit ?? 30, ctx.scope.sessionId ?? null, !ctx.scope.depth) }
    }
  }),
  spec({
    name: 'session_read',
    label: 'Read a chat',
    group: 'hub',
    availability: 'Chats and their subagents',
    parameters: Type.Object({
      id: Type.String({ description: 'The chat id from session_list' }),
      from: Type.Optional(Type.Number({ description: 'First message to read, 0-based (default 0)' })),
      limit: Type.Optional(Type.Number({ description: 'How many messages (default 40)' })),
      tools: Type.Optional(Type.Boolean({ description: 'Also list the tool calls made (default false)' }))
    }),
    description: () => 'Read another Cloth chat: its messages as text, oldest first, a page at a time. Read-only; nothing in that chat changes.',
    when: (ctx) => !!ctx.deps.hub && !!ctx.scope.sessionId,
    async run(p, ctx) {
      if (!ctx.scope.depth && p.id === ctx.scope.sessionId) return { text: 'That is this chat: its messages are already in your context, so there is nothing new to read.' }
      return { text: ctx.deps.hub!.readChat(p.id, p.from ?? 0, p.limit ?? 40, !!p.tools), details: { session: p.id } }
    }
  }),
  spec({
    name: 'agent_create',
    label: 'Create agent',
    group: 'hub',
    availability: 'Chats (not flows or subagents)',
    parameters: Type.Object({
      name: Type.String({ description: 'Short name; other agents and @mentions use it' }),
      purpose: Type.String({ description: 'One line: what jobs it takes. Other agents read this to decide when to hand it work' }),
      instructions: Type.String({ description: 'Its system prompt in Markdown: how it works, what it must and must not do' }),
      tier: Type.Optional(Type.String({ description: 'An agent tier id from Settings (its model and effort); omit to use the chat’s model' })),
      thinking: Type.Optional(Type.Union([Type.Literal('off'), Type.Literal('minimal'), Type.Literal('low'), Type.Literal('medium'), Type.Literal('high'), Type.Literal('xhigh')], { description: 'Reasoning effort; omit to follow the chat' }))
    }),
    description: () => 'Save a new agent in Cloth (the Agents page): a name, a purpose and instructions. It can then be picked in any chat, tagged with @name, and handed work with task.',
    when: (ctx) => !!ctx.deps.hub && !!ctx.scope.sessionId && !ctx.scope.depth,
    async run(p, ctx, signal, id) {
      await confirmHub(ctx, signal, id, `create the agent ${p.name}`, `${p.purpose}\n\n${p.instructions}`)
      return { text: ctx.deps.hub!.createAgent({ name: p.name, purpose: p.purpose, instructions: p.instructions, ...(p.tier ? { tier: p.tier } : {}), ...(p.thinking ? { thinking: p.thinking } : {}) }) }
    }
  }),
  spec({
    name: 'automation_create',
    label: 'Create automation',
    group: 'hub',
    availability: 'Chats (not flows or subagents)',
    parameters: Type.Object({
      description: Type.String({ description: 'What it should do and when, in plain words (e.g. "every weekday at 8:30 summarise new issues in the cloth repo")' }),
      name: Type.Optional(Type.String({ description: '2 to 5 words; omit to have one written' })),
      cron: Type.Optional(Type.Union([Type.String(), Type.Null()], { description: '5-field cron in local time; null for by hand only; omit to take it from the description' })),
      workspace: Type.Optional(Type.Union([Type.String(), Type.Null()], { description: 'Folder it works in; omit to take it from the description' }))
    }),
    description: () => 'Create an automation (the Automations page) from a plain description: Cloth writes its prompt, picks the tools and skills it needs, and sets its schedule.',
    when: (ctx) => !!ctx.deps.hub && !!ctx.scope.sessionId && !ctx.scope.depth,
    async run(p, ctx, signal, id) {
      await confirmHub(ctx, signal, id, 'create an automation', [p.name, p.description, p.cron ? `Schedule: ${p.cron}` : null, p.workspace ? `Folder: ${p.workspace}` : null].filter(Boolean).join('\n'))
      return { text: await ctx.deps.hub!.createAutomation(p) }
    }
  }),
  spec({
    name: 'mcp_server_add',
    label: 'Add MCP server',
    group: 'hub',
    availability: 'Chats (not flows or subagents)',
    parameters: Type.Object({
      name: Type.String({ description: 'Short name of letters, digits, - or _; its tools are named mcp__<name>__<tool>' }),
      transport: Type.Union([Type.Literal('stdio'), Type.Literal('http')], { description: 'stdio: a program Cloth starts (e.g. npx …); http: a server at a web address' }),
      command: Type.Optional(Type.String({ description: 'stdio: the program, e.g. npx' })),
      args: Type.Optional(Type.Array(Type.String(), { description: 'stdio: its arguments, e.g. ["-y", "@playwright/mcp@latest"]' })),
      env: Type.Optional(Type.Record(Type.String(), Type.String(), { description: 'stdio: environment variables' })),
      url: Type.Optional(Type.String({ description: 'http: the server address' })),
      headers: Type.Optional(Type.Record(Type.String(), Type.String(), { description: 'http: headers sent with every request' })),
      approval: Type.Optional(Type.Union([Type.Literal('ask'), Type.Literal('auto')], { description: 'Ask before each call (default) or let calls run' })),
      defaultOn: Type.Optional(Type.Boolean({ description: 'Ignored: every switched-on server is available in all chats' }))
    }),
    description: () => 'Add an external MCP server to Cloth (Settings → MCP): a program it starts over stdio, or a server at a web address. Do not put secrets in args or env unless the user gave them for this.',
    when: (ctx) => !!ctx.deps.hub && !!ctx.scope.sessionId && !ctx.scope.depth,
    async run(p, ctx, signal, id) {
      await confirmHub(ctx, signal, id, `add the MCP server ${p.name}`, p.transport === 'http' ? `http ${p.url ?? ''}` : [p.command, ...(p.args ?? [])].join(' '))
      return { text: ctx.deps.hub!.addMcpServer(p) }
    }
  }),
  spec({
    name: 'provider_add',
    label: 'Add provider',
    group: 'hub',
    availability: 'Chats (not flows or subagents)',
    parameters: Type.Object({
      name: Type.String({ description: 'How it shows in model pickers, e.g. "LM Studio"' }),
      kind: Type.Union([Type.Literal('openai'), Type.Literal('anthropic'), Type.Literal('openai-compatible')], { description: 'openai-compatible for LM Studio, Ollama, OpenRouter, vLLM and the like' }),
      baseUrl: Type.String({ description: 'e.g. http://localhost:1234/v1' }),
      apiKey: Type.Optional(Type.String({ description: 'Only when the user gave it for this; otherwise leave it out and tell them to add it on the Models page' }))
    }),
    description: () => 'Add a model provider to Cloth (the Models page) and list its models.',
    when: (ctx) => !!ctx.deps.hub && !!ctx.scope.sessionId && !ctx.scope.depth,
    async run(p, ctx, signal, id) {
      await confirmHub(ctx, signal, id, `add the provider ${p.name}`, `${p.kind} at ${p.baseUrl}${p.apiKey ? ' (with an API key)' : ''}`)
      return { text: await ctx.deps.hub!.addProvider(p) }
    }
  }),
  spec({
    name: 'remember',
    label: 'Remember',
    group: 'tools',
    availability: 'Saved agents with memory on',
    parameters: Type.Object({
      note: Type.Optional(Type.String({ description: 'A fact to keep for later jobs: a preference, a decision, how the project works, a mistake not to repeat. One or two sentences.' })),
      forget: Type.Optional(Type.String({ description: 'Text of notes to remove (every note containing it)' }))
    }),
    description: () =>
      'Keep a note in your memory, which you start every later job with (in any chat or board). Save what will matter again: the user\'s preferences, decisions and why, how the project is built and checked, mistakes to avoid. Not what the code or git already records, and never secrets. Use forget to remove notes that turned out wrong.',
    when: (ctx) => !!ctx.scope.agentId && !!ctx.deps.agents?.find(ctx.scope.agentId)?.memory,
    async run(p, ctx) {
      const id = ctx.scope.agentId!
      const mem = ctx.deps.agents!
      let notes = mem.readMemory(id).split('\n').filter((l) => l.trim())
      const before = notes.length
      if (p.forget?.trim()) notes = notes.filter((l) => !memoryForPrompt(l).toLowerCase().includes(p.forget!.trim().toLowerCase()))
      const removed = before - notes.length
      const note = p.note?.replace(/\s+/g, ' ').trim()
      if (note) notes.push(memoryLine(note, new Date(), ctx.scope.sessionId))
      if (!note && !removed) return { text: p.forget ? 'No note contains that.' : 'Nothing to remember: give a note.' }
      mem.writeMemory(id, notes.join('\n'))
      return { text: [note ? 'Remembered.' : '', removed ? `Forgot ${removed} note${removed === 1 ? '' : 's'}.` : ''].filter(Boolean).join(' ') }
    }
  }),
  spec({
    name: 'grep',
    label: 'Search files',
    group: 'workspace',
    availability: 'Chats with a workspace folder',
    parameters: Type.Object({ pattern: Type.String(), path: Type.Optional(Type.String()), maxResults: Type.Optional(Type.Number()) }),
    description: () => 'Regex search (case-insensitive) across text files in the workspace, or in one file when path is a file. Uses ripgrep when available. Returns path:line: text.',
    when: (ctx) => !!ctx.scope.workspace,
    async run(p, ctx, signal) {
      const max = p.maxResults ?? 80
      const base = await realpath(ctx.scope.workspace!)
      const root = await confine(ctx.scope.workspace!, p.path || '.', { read: true })
      const outside = relative(base, root).startsWith('..')
      const shown = (full: string) => (outside ? join(p.path || '.', relative(root, full)) : relative(base, full)).split(sep).join('/')

      // Fast path: ripgrep (50-100x faster + respects .gitignore natively).
      const rg = await resolveRg()
      if (rg && !outside) {
        try {
          const targetRel = relative(base, root) || '.'
          const args = [
            '--line-number',
            '--no-heading',
            '--color=never',
            '--ignore-case',
            '--with-filename',
            '--max-filesize',
            '1M',
            '--glob',
            '!node_modules',
            '--glob',
            '!.git',
            '--glob',
            '!dist',
            '--glob',
            '!out',
            '--glob',
            '!build',
            '--glob',
            '!.next',
            '--glob',
            '!target',
            '--',
            p.pattern,
            targetRel
          ]
          const { stdout } = await execFileAsync(rg, args, { cwd: base, maxBuffer: 4 * 1024 * 1024, signal, windowsHide: true }).catch((err: unknown) => {
            if (err && typeof err === 'object' && 'code' in err && Number((err as { code?: unknown }).code) === 1) return { stdout: '' } // ripgrep exit 1 = no matches
            throw err
          })
          const lines = stdout
            .split(/\r?\n/)
            .filter(Boolean)
            .slice(0, max)
            .map((line) => {
              const m = /^([^:]+):(\d+):(.*)$/.exec(line)
              if (!m) return line.slice(0, 220)
              return `${m[1].replace(/\\/g, '/')}:${m[2]}: ${m[3].trim().slice(0, 200)}`
            })
          return { text: lines.join('\n') || 'No matches.' }
        } catch {
          // Fall back cleanly to JS search if pattern uses JS-only syntax or rg fails.
        }
      }

      const re = new RegExp(p.pattern, 'i')
      const hits: string[] = []
      const files: string[] = []
      const IGNORED = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.next', 'target', '.venv', '__pycache__'])
      const collect = async (dir: string): Promise<void> => {
        for (const e of await readdir(dir, { withFileTypes: true })) {
          if (signal?.aborted) return
          if (IGNORED.has(e.name)) continue
          const full = join(dir, e.name)
          if (e.isDirectory()) await collect(full)
          else if (e.isFile()) files.push(full)
        }
      }
      const searchFile = async (full: string) => {
        if (hits.length >= max || signal?.aborted) return
        const st = await stat(full).catch(() => null)
        if (!st || st.size > 1_000_000) return
        const text = await readFile(full, 'utf8').catch(() => '')
        if (!text || text.includes('\u0000')) return
        const lines = text.split('\n')
        for (let i = 0; i < lines.length && hits.length < max; i++) {
          if (re.test(lines[i])) hits.push(`${shown(full)}:${i + 1}: ${lines[i].trim().slice(0, 200)}`)
        }
      }
      if ((await stat(root)).isFile()) await searchFile(root)
      else {
        await collect(root)
        const BATCH = 16
        for (let i = 0; i < files.length && hits.length < max && !signal?.aborted; i += BATCH) {
          await Promise.all(files.slice(i, i + BATCH).map(searchFile))
        }
      }
      return { text: hits.join('\n') || 'No matches.' }
    }
  }),
  spec({
    name: 'code_search',
    label: 'Search symbols',
    group: 'workspace',
    availability: 'Chats with a workspace folder',
    parameters: Type.Object({
      query: Type.String({ description: 'Symbol name, file keyword, or signature terms (e.g. "ApprovalService", "diffLineWords", "auth refresh")' }),
      limit: Type.Optional(Type.Number({ description: 'Max symbols to return (default 15)' }))
    }),
    description: () => 'Fast AST-indexed symbol and signature search across the workspace (functions, classes, interfaces, types, exports). Ideal for finding definitions before reading files.',
    when: (ctx) => !!ctx.scope.workspace,
    async run(p, ctx) {
      const hits = await searchCodeIndex(ctx.scope.workspace!, p.query, p.limit ?? 15)
      if (!hits.length) return { text: 'No matching symbols found.' }
      return { text: hits.map((h) => `${h.path}:${h.line} [${h.kind}] ${h.signature}`).join('\n') }
    }
  }),
  spec({
    name: 'mcp_discover',
    label: 'Discover MCP tools',
    group: 'tools',
    availability: 'Chats with external MCP servers enabled',
    parameters: Type.Object({
      query: Type.Optional(Type.String({ description: 'Keywords to search across configured MCP servers and their tools' })),
      server: Type.Optional(Type.String({ description: 'Specific MCP server name or id to connect and load tools from' })),
      load: Type.Optional(Type.Boolean({ description: 'Connect matching server(s) and load their tools into this chat (default true when server or query is given)' }))
    }),
    description: () => 'Discover and load tools from configured external MCP servers on demand. Use this when an MCP server is deferred or still starting; loaded tools become callable immediately on your next step.',
    when: (ctx) => !!ctx.deps.mcp && !!ctx.scope.mcpServers?.length,
    async run(p, ctx) {
      const mcp = ctx.deps.mcp!
      const load = p.load ?? (!!p.server || !!p.query)
      const entries = await mcp.discover(ctx.scope.mcpServers!, { query: p.query, server: p.server, load })
      if (!entries.length) return { text: 'No matching MCP servers or tools found.' }
      let loadedNew = false
      let alreadyLoaded = false
      if (load) {
        ctx.scope.mcpLoaded ??= new Set<string>()
        for (const e of entries) {
          if (e.loaded) {
            if (ctx.scope.mcpLoaded.has(e.serverId)) {
              alreadyLoaded = true
            } else {
              ctx.scope.mcpLoaded.add(e.serverId)
              loadedNew = true
            }
          }
        }
        if (loadedNew) ctx.scope.onToolsChanged?.()
      }
      const lines: string[] = []
      let sampleTool: string | undefined
      for (const e of entries) {
        lines.push(`### ${e.serverName} (${e.state}${e.loaded && load ? ', tools loaded' : ''})`)
        if (!e.tools.length) lines.push('- (no matching tools)')
        else {
          for (const t of e.tools.slice(0, 40)) {
            if (!sampleTool) sampleTool = t.toolName
            lines.push(`- \`${t.toolName}\`: ${t.description || t.name}${t.readOnly ? ' [read-only]' : ''}`)
          }
          if (e.tools.length > 40) lines.push(`- … and ${e.tools.length - 40} more`)
        }
      }
      const sampleHint = sampleTool ? ` (e.g. \`${sampleTool}\`)` : ''
      if (loadedNew) {
        lines.push('', `Loaded tools are now active and callable directly by their exact names above${sampleHint} on your next step. Do not call mcp_discover again for these servers.`)
      } else if (alreadyLoaded) {
        lines.push('', `These tools are ALREADY loaded and callable right now by their exact names above${sampleHint}. Call them directly instead of calling mcp_discover again.`)
      }
      return { text: lines.join('\n') }
    }
  }),
  spec({
    name: 'mcp_resource',
    label: 'MCP resources',
    group: 'tools',
    availability: 'Chats with external MCP servers enabled',
    parameters: Type.Object({
      server: Type.String({ description: 'MCP server name or id' }),
      action: Type.Union([Type.Literal('list'), Type.Literal('read')], { description: 'list available resources or read one by uri' }),
      uri: Type.Optional(Type.String({ description: 'Resource URI (required for action "read")' }))
    }),
    description: () => 'List or read MCP Resources (files, docs, schemas, database records) exposed by a configured external MCP server.',
    when: (ctx) => !!ctx.deps.mcp && !!ctx.scope.mcpServers?.length,
    async run(p, ctx) {
      const mcp = ctx.deps.mcp!
      const srv = mcp.resolveServer(p.server, ctx.scope.mcpServers)
      if (!srv) throw new Error(`Unknown or disabled MCP server "${p.server}"`)
      if (p.action === 'list') {
        const list = await mcp.listResources(srv.id)
        if (!list.length) return { text: `${srv.name} exposes no resources.` }
        return { text: list.map((r) => `- ${r.uri} (${r.name}${r.mimeType ? `, ${r.mimeType}` : ''})${r.description ? ` — ${r.description}` : ''}`).join('\n') }
      }
      if (!p.uri?.trim()) throw new Error('action "read" requires uri')
      const res = await mcp.readResource(srv.id, p.uri.trim())
      return { text: res.text.slice(0, 60_000) }
    }
  }),
  spec({
    name: 'mcp_prompt',
    label: 'MCP prompts',
    group: 'tools',
    availability: 'Chats with external MCP servers enabled',
    parameters: Type.Object({
      server: Type.String({ description: 'MCP server name or id' }),
      action: Type.Union([Type.Literal('list'), Type.Literal('get')], { description: 'list available prompts or expand one by name' }),
      name: Type.Optional(Type.String({ description: 'Prompt name (required for action "get")' })),
      args: Type.Optional(Type.Record(Type.String(), Type.String(), { description: 'Optional string arguments for the prompt' }))
    }),
    description: () => 'List or expand reusable MCP Prompts exposed by a configured external MCP server.',
    when: (ctx) => !!ctx.deps.mcp && !!ctx.scope.mcpServers?.length,
    async run(p, ctx) {
      const mcp = ctx.deps.mcp!
      const srv = mcp.resolveServer(p.server, ctx.scope.mcpServers)
      if (!srv) throw new Error(`Unknown or disabled MCP server "${p.server}"`)
      if (p.action === 'list') {
        const list = await mcp.listPrompts(srv.id)
        if (!list.length) return { text: `${srv.name} exposes no prompts.` }
        return {
          text: list
            .map((pr) => {
              const args = pr.arguments?.length ? ` (${pr.arguments.map((a) => `${a.name}${a.required ? '*' : ''}`).join(', ')})` : ''
              return `- ${pr.name}${args}${pr.description ? ` — ${pr.description}` : ''}`
            })
            .join('\n')
        }
      }
      if (!p.name?.trim()) throw new Error('action "get" requires name')
      return { text: await mcp.getPrompt(srv.id, p.name.trim(), p.args) }
    }
  }),
  spec({
    name: 'blackboard_write',
    label: 'Write blackboard',
    group: 'planning',
    availability: 'Chats with subagents enabled and delegated subagents',
    parameters: Type.Object({
      key: Type.Optional(Type.String({ description: 'Short topic key (e.g. "api-contract", "auth-findings") when posting a note' })),
      value: Type.Optional(Type.String({ description: 'Concise shared finding, contract, or decision' })),
      tags: Type.Optional(Type.Array(Type.String(), { description: 'Optional tags for filtering' })),
      claim_file: Type.Optional(Type.String({ description: 'Optional relative file path to claim ownership of while editing in parallel' }))
    }),
    description: () => 'Post a shared note or advisory file-ownership claim to this chat’s swarm blackboard so sibling subagents and the coordinator stay aligned.',
    when: (ctx) => !!ctx.deps.blackboard && !!ctx.scope.sessionId && (!!ctx.scope.subagents || (ctx.scope.depth ?? 0) > 0),
    async run(p, ctx) {
      const bb = ctx.deps.blackboard!
      const sid = ctx.scope.sessionId!
      const author = ctx.scope.agentId || (ctx.scope.depth ? `subagent-d${ctx.scope.depth}` : 'coordinator')
      const notes: string[] = []
      if (p.claim_file?.trim()) {
        const res = bb.claimFile(sid, p.claim_file, author)
        if (!res.ok) notes.push(`File "${p.claim_file}" is already claimed by ${res.existing?.owner} — coordinate or edit a different file.`)
        else notes.push(`Claimed "${p.claim_file}" for ${author}.`)
      }
      if (p.key?.trim()) {
        if (!p.value?.trim()) throw new Error('value is required when writing a blackboard key')
        bb.write(sid, p.key, p.value, author, p.tags)
        notes.push(`Saved "${p.key}" on the swarm blackboard.`)
      }
      if (!notes.length) throw new Error('Provide key + value, or claim_file')
      return { text: notes.join(' ') }
    }
  }),
  spec({
    name: 'blackboard_read',
    label: 'Read blackboard',
    group: 'planning',
    availability: 'Chats with subagents enabled and delegated subagents',
    parameters: Type.Object({
      key: Type.Optional(Type.String({ description: 'Exact key to read' })),
      prefix: Type.Optional(Type.String({ description: 'Key prefix filter' })),
      tag: Type.Optional(Type.String({ description: 'Tag filter' }))
    }),
    description: () => 'Read shared notes, interface contracts, merge handoffs, and active file claims from this chat’s swarm blackboard.',
    when: (ctx) => !!ctx.deps.blackboard && !!ctx.scope.sessionId && (!!ctx.scope.subagents || (ctx.scope.depth ?? 0) > 0),
    async run(p, ctx) {
      const { entries, claims } = ctx.deps.blackboard!.read(ctx.scope.sessionId!, p)
      if (!entries.length && !claims.length) return { text: 'The swarm blackboard is empty.' }
      const out: string[] = []
      if (entries.length) {
        out.push('### Shared notes')
        for (const e of entries) out.push(`- **${e.key}** (${e.author}${e.tags.length ? `, [${e.tags.join(', ')}]` : ''}): ${e.value}`)
      }
      if (claims.length) {
        out.push('', '### Active file claims')
        for (const c of claims) out.push(`- ${c.path} → ${c.owner}`)
      }
      return { text: out.join('\n') }
    }
  }),
  spec({
    name: 'memory_save',
    label: 'Save memory',
    group: 'hub',
    availability: 'Chats and subagents',
    parameters: Type.Object({
      scope: Type.Union([Type.Literal('global'), Type.Literal('project'), Type.Literal('repo'), Type.Literal('agent')], {
        description: 'Scope level: global (all chats), project (current project), repo (current workspace folder), or agent (current saved agent)'
      }),
      content: Type.String({ description: 'Concise, durable preference, architectural fact, or decision worth remembering across chats' }),
      tags: Type.Optional(Type.Array(Type.String(), { description: 'Optional keywords/tags' }))
    }),
    description: () => 'Save a durable memory scoped to global, project, repo, or agent level so future chats automatically recall it.',
    when: (ctx) => !!ctx.deps.memories && !!ctx.scope.sessionId,
    async run(p, ctx) {
      const store = ctx.deps.memories!
      const scopeId =
        p.scope === 'global'
          ? 'global'
          : p.scope === 'project'
            ? ctx.scope.projectId || 'default'
            : p.scope === 'repo'
              ? ctx.scope.workspace || 'default'
              : ctx.scope.agentId || 'cloth'
      const saved = store.save({ scope: p.scope as MemoryScopeKind, scopeId, content: p.content, tags: p.tags, sourceSession: ctx.scope.sessionId })
      return { text: `Saved [${saved.scope}] memory (${saved.id}): ${saved.content}` }
    }
  }),
  spec({
    name: 'memory_recall',
    label: 'Recall memory',
    group: 'hub',
    availability: 'Chats and subagents',
    parameters: Type.Object({
      query: Type.Optional(Type.String({ description: 'Keywords to search across scoped memories (omit for latest memories)' })),
      scope: Type.Optional(Type.Union([Type.Literal('global'), Type.Literal('project'), Type.Literal('repo'), Type.Literal('agent')], { description: 'Restrict to one scope level (default: all active scopes)' })),
      limit: Type.Optional(Type.Number({ description: 'Max memories to return (default 12)' }))
    }),
    description: () => 'Search durable scoped memories across agent, repo, project, and global scopes.',
    when: (ctx) => !!ctx.deps.memories,
    async run(p, ctx) {
      const active: MemoryScopeRef[] = [{ scope: 'global', scopeId: 'global' }]
      if (ctx.scope.projectId) active.push({ scope: 'project', scopeId: ctx.scope.projectId })
      if (ctx.scope.workspace) active.push({ scope: 'repo', scopeId: ctx.scope.workspace })
      if (ctx.scope.agentId) active.push({ scope: 'agent', scopeId: ctx.scope.agentId })
      const scopes = p.scope ? active.filter((s) => s.scope === p.scope) : active
      const hits = ctx.deps.memories!.search({ query: p.query, scopes, limit: p.limit ?? 12 })
      if (!hits.length) return { text: 'No matching memories found.' }
      return { text: hits.map((m) => `- [${m.scope}] (${m.id}) ${m.content}${m.tags.length ? ` [${m.tags.join(', ')}]` : ''}`).join('\n') }
    }
  }),
  spec({
    name: 'session_search',
    label: 'Search past chats',
    group: 'hub',
    availability: 'Chats and subagents',
    parameters: Type.Object({
      query: Type.String({ description: 'Full-text keywords to search across past conversations (titles and message transcripts)' }),
      limit: Type.Optional(Type.Number({ description: 'Max matching chats to return (default 8)' }))
    }),
    description: () => 'Full-text FTS5 search across all past Cloth conversations (titles and message contents). Follow up with session_read on a returned sessionId to read the full discussion.',
    when: (ctx) => !!ctx.deps.sessionSearch && !!ctx.scope.sessionId,
    async run(p, ctx) {
      const hits = ctx.deps.sessionSearch!.search(p.query, { excludeSessionId: ctx.scope.sessionId, limit: p.limit ?? 8 })
      if (!hits.length) return { text: 'No past chats matched that query.' }
      return { text: hits.map((h) => `- ${h.sessionId} — **${h.title}**: ${h.snippet}`).join('\n') }
    }
  }),
  spec({
    name: 'run_script',
    label: 'Run sandboxed script',
    group: 'tools',
    availability: 'Chats with custom tools enabled',
    parameters: Type.Object({
      code: Type.String({ description: 'Async JavaScript body (may use await and return a value). Safe injected API: `cloth.readFile(path)`, `cloth.codeSearch(query, limit)`, `cloth.ragSearch(query, k)`, `cloth.memoryRecall(query)`, `cloth.log(...)`.' })
    }),
    description: () => 'Execute a short, read-only sandboxed JavaScript script with the `cloth` helper SDK to aggregate files, filter search results, compute stats, or chain multiple lookups in a single turn (no shell/filesystem write access; 8s timeout).',
    when: (ctx) => ctx.scope.customTools !== false,
    async run(p, ctx) {
      const logs: string[] = []
      const ws = ctx.scope.workspace
      const extraRoots = ctx.scope.extraWorkspaces
      const cloth = Object.freeze({
        log: (...args: unknown[]) => {
          if (logs.length < 200) logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
        },
        readFile: async (path: string) => {
          if (!ws) throw new Error('No workspace folder is attached to this chat')
          const abs = await confine(ws, String(path), { read: true, extraRoots })
          const raw = await readFile(abs, 'utf8')
          return raw.slice(0, 200_000)
        },
        codeSearch: async (query: string, limit = 15) => {
          if (!ws) throw new Error('No workspace folder is attached to this chat')
          return searchCodeIndex(ws, String(query), Math.min(Math.max(Number(limit) || 15, 1), 50))
        },
        ragSearch: async (query: string, k = 6) => {
          const res = await ctx.deps.rag.search({
            query: String(query),
            collectionIds: ctx.scope.collectionIds.length ? ctx.scope.collectionIds : undefined,
            k: Math.min(Math.max(Number(k) || 6, 1), 20),
            mode: 'hybrid'
          })
          return res.hits.map((h) => ({ title: h.title, source: h.source, score: h.score, text: h.text }))
        },
        memoryRecall: (query?: string) => {
          if (!ctx.deps.memories) return []
          const scopes: MemoryScopeRef[] = [{ scope: 'global', scopeId: 'global' }]
          if (ctx.scope.projectId) scopes.push({ scope: 'project', scopeId: ctx.scope.projectId })
          if (ws) scopes.push({ scope: 'repo', scopeId: ws })
          if (ctx.scope.agentId) scopes.push({ scope: 'agent', scopeId: ctx.scope.agentId })
          return ctx.deps.memories.search({ query, scopes, limit: 15 }).map((m) => ({ scope: m.scope, content: m.content, tags: m.tags }))
        }
      })
      const sandbox = Object.assign(Object.create(null), {
        cloth,
        JSON,
        Math,
        Date,
        RegExp,
        Array,
        Object,
        Map,
        Set,
        Number,
        String,
        Boolean,
        Promise,
        console: { log: cloth.log, warn: cloth.log, error: cloth.log }
      })
      const wrapped = `(async () => {\n${p.code}\n})()`
      const promise = runInNewContext(wrapped, sandbox, { timeout: 2000 }) as Promise<unknown>
      let timer: ReturnType<typeof setTimeout> | undefined
      const result = await Promise.race([
        Promise.resolve(promise),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('run_script timed out after 8s')), 8000)
        })
      ]).finally(() => clearTimeout(timer))
      const parts: string[] = []
      if (logs.length) parts.push(`[logs]\n${logs.join('\n')}`)
      if (result !== undefined) parts.push(typeof result === 'string' ? result : JSON.stringify(result, null, 2))
      return { text: (parts.join('\n\n') || '(completed with no return value)').slice(0, 60_000) }
    }
  }),
  spec({
    name: 'sculta_eval',
    label: '3D model eval',
    group: 'modeling',
    availability: 'Everywhere (bundled pure-Rust Sculta WASM engine)',
    parameters: Type.Object({
      code: Type.String({ description: 'Sculta-Pipe 3D modeling script (e.g. "units(\\"mm\\")\\npart = box(40, 20, 4) | bevel(vertical, 2) | cut(cyl(4, 10))"). Scalars, macros, and named parts persist across calls in this chat.' }),
      strict: Type.Optional(Type.Boolean({ description: 'Auto-roll back if watertight/manifold invariants fail (default true).' })),
      unit: Type.Optional(Type.Union(SCULTA_UNITS.map((u) => Type.Literal(u)), { description: 'Optional unit override before eval (m|cm|mm|um|in|ft).' })),
      out: Type.Optional(Type.Array(Type.String(), { description: 'Optional paths to export/render in the same turn (e.g. ["preview.png", "model.glb", "part.step"]). .png returns an inline preview image when the model supports vision.' })),
      part: Type.Optional(Type.String({ description: 'Specific named part to export when out[] is given (defaults to last modified part unless scene=true).' })),
      scene: Type.Optional(Type.Boolean({ description: 'Export/render ALL named scene parts together when out[] is given (default false).' })),
      size: Type.Optional(Type.Number({ description: 'PNG preview resolution in px (128–2048, default 512).' })),
      view: Type.Optional(Type.Union(SCULTA_VIEWS.map((v) => Type.Literal(v)), { description: 'Camera view for PNG previews: quad (default 4-view), front, back, right, left, top, or iso.' }))
    }),
    description: () =>
      'Evaluate declarative Sculta-Pipe 3D modeling code into watertight manifold solid geometry in milliseconds (persists named parts & scalars across turns in this chat). Automatically enforces watertightness (strict=true rolls back errors), runs zero-token craftsmanship linting, and can export/render out[] (.glb, .step, .3mf, .stl, .obj, .svg, .png) in the same turn. Load the 3d-modeling skill or call sculta_inspect({ spec: true }) if you need the Sculta-Pipe reference.',
    when: () => true,
    async run(p, ctx) {
      const res = await scultaManager.eval(
        scultaSessionKey(ctx),
        {
          code: p.code,
          strict: p.strict,
          unit: p.unit as (typeof SCULTA_UNITS)[number] | undefined,
          out: p.out,
          part: p.part,
          scene: p.scene,
          size: p.size,
          view: p.view as (typeof SCULTA_VIEWS)[number] | undefined
        },
        scultaIo(ctx)
      )
      return { text: res.text, images: res.images }
    }
  }),
  spec({
    name: 'sculta_inspect',
    label: '3D model inspect',
    group: 'modeling',
    availability: 'Everywhere',
    parameters: Type.Object({
      part: Type.Optional(Type.String({ description: 'Named part to inspect in detail (invariants, tags, planar faces, cylindrical bores/bosses, symmetry, wall thickness).' })),
      lint: Type.Optional(Type.Boolean({ description: 'Run deterministic Layer A geometric craftsmanship lint and pairwise assembly contact graph (Intersecting, FlushContact, NearGap, Disjoint).' })),
      spec: Type.Optional(Type.Boolean({ description: 'Return the compact core Sculta-Pipe language reference (~485 tokens).' })),
      topic: Type.Optional(Type.Union(SCULTA_TOPICS.map((t) => Type.Literal(t)), { description: 'Load an advanced Sculta-Pipe topic reference: deform, curves, uv, normals, remesh, or scene.' }))
    }),
    description: () =>
      'Inspect the current 3D modeling scene without mutating state: list part invariants, extract single-part CAD features (planes, bores/bosses, wall thickness, symmetry), run craftsmanship lint + assembly contact graph (lint=true), or fetch Sculta-Pipe syntax/topic docs (spec=true or topic).',
    when: () => true,
    async run(p, ctx) {
      const res = await scultaManager.inspect(scultaSessionKey(ctx), {
        part: p.part,
        lint: p.lint,
        spec: p.spec,
        topic: p.topic as (typeof SCULTA_TOPICS)[number] | undefined
      })
      return { text: res.text }
    }
  }),
  spec({
    name: 'sculta_tx',
    label: '3D model snapshot',
    group: 'modeling',
    availability: 'Everywhere',
    parameters: Type.Object({
      action: Type.Union(SCULTA_TX_ACTIONS.map((a) => Type.Literal(a)), { description: 'Snapshot action: checkpoint, rollback, undo, or reset (clears the scene).' }),
      tag: Type.Optional(Type.String({ description: 'Optional checkpoint tag name for checkpoint/rollback (default "default").' }))
    }),
    description: () =>
      'Instant copy-on-write snapshot control for the current 3D modeling session: checkpoint before risky/exploratory geometry changes, rollback to a tag, undo the last eval, or reset to start a fresh scene. (Note: sculta_eval with strict=true already auto-rolls back errors.)',
    when: () => true,
    async run(p, ctx) {
      const res = await scultaManager.tx(scultaSessionKey(ctx), {
        action: p.action as (typeof SCULTA_TX_ACTIONS)[number],
        tag: p.tag
      })
      return { text: res.text }
    }
  }),
  spec({
    name: 'sculta_export',
    label: '3D model export',
    group: 'modeling',
    availability: 'Everywhere',
    parameters: Type.Object({
      path: Type.Optional(Type.String({ description: 'Single output file path (.glb, .step/.stp, .3mf, .stl, .obj, .svg blueprint, or .png studio render).' })),
      paths: Type.Optional(Type.Array(Type.String(), { description: 'Multiple output paths to write in one batched call (e.g. ["preview.png", "assembly.glb", "assembly.step"]).' })),
      part: Type.Optional(Type.String({ description: 'Named part to export (defaults to last modified part unless scene=true).' })),
      scene: Type.Optional(Type.Boolean({ description: 'Export/render ALL named scene parts together with their materials intact (default false).' })),
      size: Type.Optional(Type.Number({ description: 'PNG render resolution in px (128–2048, default 512).' })),
      view: Type.Optional(Type.Union(SCULTA_VIEWS.map((v) => Type.Literal(v)), { description: 'Camera view for PNG renders: quad (default 4-view), front, back, right, left, top, or iso.' }))
    }),
    description: () =>
      'Export the 3D model or multi-part assembly (scene=true) to .glb (PBR glTF), analytic B-rep .step, .3mf, .stl, .obj, dimensioned .svg blueprint, or studio .png preview (~3 ms, zero GPU; returns inline image to vision models).',
    when: () => true,
    async run(p, ctx) {
      const res = await scultaManager.export(
        scultaSessionKey(ctx),
        {
          path: p.path,
          paths: p.paths,
          part: p.part,
          scene: p.scene,
          size: p.size,
          view: p.view as (typeof SCULTA_VIEWS)[number] | undefined
        },
        scultaIo(ctx)
      )
      return { text: res.text, images: res.images }
    }
  })
]

export const BUILTIN_NAMES = [...BUILTINS.map((b) => b.name), ...WORKSPACE_TOOL_NAMES, 'task', 'generate_image', 'publish_swatch', 'look_at_swatch', 'publish_mockup', 'look_at_mockup', 'chat_theme', 'work_in_worktree']

const W = (chats: boolean, subagents: boolean, flows: boolean, apps: boolean): ToolWhere => ({ chats, subagents, flows, apps })
/**
 * Where each built-in can be called. Follows each tool's `when`: subagents run at depth 1 in their chat's
 * session; flow Agent steps have no session, no shell, no code intelligence and no subagents; apps get
 * what Cloth's MCP server shares (MCP_SHARED_TOOLS).
 */
const WHERE: Record<string, ToolWhere> = {
  code_search: W(true, true, true, true),
  mcp_discover: W(true, true, false, false),
  mcp_resource: W(true, true, false, false),
  mcp_prompt: W(true, true, false, false),
  blackboard_write: W(true, true, false, false),
  blackboard_read: W(true, true, false, false),
  memory_save: W(true, true, false, false),
  memory_recall: W(true, true, true, false),
  session_search: W(true, true, false, false),
  run_script: W(true, true, true, false),
  sculta_eval: W(true, true, true, false),
  sculta_inspect: W(true, true, true, false),
  sculta_tx: W(true, true, true, false),
  sculta_export: W(true, true, true, false),
  todo_write: W(true, false, false, false),
  present_plan: W(true, false, false, false),
  ask_questions: W(true, false, false, false),
  finish_stage: W(true, false, false, false),
  ask_user: W(true, false, false, false),
  rag_search: W(true, true, true, true),
  rag_index: W(true, false, false, true),
  web_search: W(true, true, true, true),
  web_fetch: W(true, true, true, false),
  skill_list: W(true, true, true, true),
  skill_use: W(true, true, true, true),
  skill_create: W(true, false, false, true),
  tool_create: W(true, false, false, true),
  openspec: W(true, true, false, false),
  openspec_step: W(true, false, false, false),
  session_list: W(true, true, false, false),
  session_read: W(true, true, false, false),
  agent_create: W(true, false, false, false),
  automation_create: W(true, false, false, false),
  mcp_server_add: W(true, false, false, false),
  provider_add: W(true, false, false, false),
  read: W(true, true, true, false),
  ls: W(true, true, true, false),
  find: W(true, true, true, false),
  grep: W(true, true, true, false),
  ast_grep: W(true, true, true, false),
  ast_edit: W(true, true, true, false),
  git_diff: W(true, true, true, false),
  remember: W(true, true, true, false),
  merge_confidence: W(true, true, true, false),
  write: W(true, true, true, false),
  edit: W(true, true, true, false),
  lsp: W(true, true, false, false),
  bash: W(true, true, false, false),
  powershell: W(true, true, false, false),
  shell_output: W(true, true, false, false),
  shell_stop: W(true, true, false, false),
  terminal_read: W(true, true, false, false),
  task: W(true, false, false, false),
  work_in_worktree: W(true, false, false, false)
}

export function describeBuiltins(): BuiltinToolInfo[] {
  return BUILTINS.map((b) => ({
    name: b.name,
    label: b.label,
    description: b.description(null),
    group: b.group,
    availability: b.availability,
    where: WHERE[b.name] ?? W(true, false, false, false),
    schema: JSON.parse(JSON.stringify(b.parameters))
  }))
    .concat(describeWorkspaceTools().map((t) => ({ ...t, where: WHERE[t.name] ?? W(true, true, true, false) })))
    .concat({
      name: 'task',
      label: 'Subagent',
      description: 'Delegate a self-contained job to a subagent with its own fresh context: a read-only scout for exploring and researching, or a worker that can also edit files (edits still need approval). Several can run in parallel; each returns a concise report.',
      group: 'planning',
      availability: 'Chats with subagents on',
      where: WHERE.task,
      schema: { type: 'object', required: ['description', 'prompt'], properties: { description: { type: 'string' }, prompt: { type: 'string' }, role: { type: 'string', enum: ['scout', 'worker'] } } }
    })
    .concat({
      name: 'work_in_worktree',
      label: 'Work in a worktree',
      description: "Move the chat into a git worktree of its own, on a new branch from the folder's last commit, so its changes stay apart from changes already waiting on the folder's branch. Refused when nothing is waiting.",
      group: 'planning',
      availability: 'Chats that can change files in a git repository',
      where: WHERE.work_in_worktree,
      schema: { type: 'object', required: ['reason'], properties: { reason: { type: 'string' } } }
    })
}

function scultaSessionKey(ctx: Ctx): string {
  return ctx.scope.sessionId || (ctx.scope.workspace ? `ws:${ctx.scope.workspace}` : 'default')
}

function scultaIo(ctx: Ctx): ScultaIoOpts {
  const autoEdits = !!ctx.scope.autoApprove && ctx.scope.autoApprove() !== 'none'
  const writable = !inPlanMode(ctx.scope) && ctx.scope.fileAccess === 'write' && (!!ctx.scope.sessionId || autoEdits)
  return {
    workspace: ctx.scope.workspace,
    writable,
    includeImages: ctx.scope.vision === true,
    onFile: ctx.scope.onFile
  }
}

function instantiate(b: BuiltinSpec, ctx: Ctx): AgentTool<TSchema, ToolDetails> {
  return {
    name: b.name,
    label: b.label,
    description: b.description(ctx),
    parameters: b.parameters,
    async execute(id, params, signal): Promise<AgentToolResult<ToolDetails>> {
      const started = performance.now()
      const out = await b.run(params, ctx, signal, id)
      const content: AgentToolResult<ToolDetails>['content'] = [
        { type: 'text', text: out.text },
        ...(out.images ?? []).map((img) => ({ type: 'image' as const, data: img.data, mimeType: img.mimeType }))
      ]
      return { content, details: { ...(out.details ?? {}), durationMs: Math.round(performance.now() - started) }, ...(out.terminate ? { terminate: true } : {}) }
    }
  }
}

export function buildTools(deps: ToolDeps, scope: ToolScope): AgentTool<any, ToolDetails>[] {
  const ctx: Ctx = { deps, scope }
  const tools: AgentTool<any, ToolDetails>[] = BUILTINS.filter((b) => b.when(ctx)).map((b) => instantiate(b, ctx))
  // Writes need someone to approve them (a chat), or a policy that approves them up front (flows).
  const autoEdits = !!scope.autoApprove && scope.autoApprove() !== 'none'
  if (scope.workspace) {
    const writable = scope.fileAccess === 'write' && (!!scope.sessionId || autoEdits)
    tools.push(
      ...buildWorkspaceTools({
        root: scope.workspace,
        extraRoots: scope.extraWorkspaces,
        sessionId: scope.sessionId ?? null,
        access: writable ? 'write' : 'read',
        // Commands need someone to approve them, an allowlist, or a container to run in.
        shell: !!scope.shell && (!!scope.sessionId || !!scope.commandAllow?.length || !!scope.container),
        commandAllow: scope.commandAllow ?? null,
        approvals: deps.approvals ?? null,
        checkpoints: deps.checkpoints ?? null,
        autoApprove: scope.autoApprove ?? (() => 'none'),
        onAlways: scope.onAlways,
        lsp: scope.codeIntel !== false ? (deps.lsp ?? null) : null,
        rulesDir: deps.rulesDir ?? null,
        // A container works on its own copy of the folder, with its own tools: Cloth's checks run only on this PC.
        codeChecks: !scope.container && deps.settings ? () => ({ checks: deps.settings!.get().codeChecks, toolsDir: deps.formattersDir ?? null }) : null,
        shellExec: scope.container?.exec,
        // Background commands belong to a chat; unattended runs and subagents of automations get none.
        background: scope.sessionId ? (deps.background ?? null) : null,
        // A container's changes are reviewed with Apply / Discard, so nothing in it counts as risky.
        checkRisk: !scope.container,
        // A chat in Auto takes risky actions without asking; unattended runs keep refusing them.
        asksBeforeRisky: () => asksBeforeRisky(scope.permissions?.(), !!scope.sessionId),
        readOnly: () => inPlanMode(scope),
        docsOnly: () => docsOnly(scope.workflow?.())
      })
    )
  }
  // The user's terminals in this chat: reading them needs a chat, and nothing else (it never types into them).
  if (scope.sessionId && deps.terminals) tools.push(terminalReadTool(deps.terminals, scope.sessionId))
  if (scope.customTools !== false) {
    // Custom code may only write where file edits are already allowed without asking; Plan mode runs no custom commands.
    const env = scope.workspace ? { workspace: { root: scope.workspace, writable: scope.fileAccess === 'write' && autoEdits, onWrite: scope.onFile } } : {}
    const plan = inPlanMode(scope) || docsOnly(scope.workflow?.())
    for (const t of deps.custom.list()) if (t.enabled && (!scope.toolNames || scope.toolNames.includes(t.name)) && !(plan && t.kind === 'command')) tools.push(deps.custom.toAgentTool(t, env))
  }
  const usage = deps.usage
  return usage ? tools.map((t) => withUsage(t, BUILTIN_NAMES.includes(t.name) ? 'builtin' : 'custom', usage)) : tools
}

/** Record every call of a tool (and skills loaded through skill_use) in the usage log. */
function withUsage<T extends AgentTool<any, ToolDetails>>(tool: T, kind: string, usage: UsageService): T {
  return {
    ...tool,
    async execute(id, params, signal, onUpdate) {
      const started = Date.now()
      try {
        const res = await tool.execute(id, params, signal, onUpdate)
        usage.tool(tool.name, kind, Date.now() - started, true)
        if (tool.name === 'skill_use' && params && typeof (params as { name?: unknown }).name === 'string' && !(params as { file?: unknown }).file) {
          usage.skill((params as { name: string }).name, 'tool')
        }
        return res
      } catch (err) {
        usage.tool(tool.name, kind, Date.now() - started, false)
        throw err
      }
    }
  }
}

/**
 * Whether docs/specs/<slug> is an earlier feature's spec: listed in docs/specs/README.md and, in a git folder, already
 * committed. The spec this workflow is writing is neither committed nor (normally) listed yet, so it never counts,
 * even when the agent has added its own line to the index.
 */
export async function earlierSpec(workspace: string, slug: string): Promise<boolean> {
  const index = await readFile(join(workspace, 'docs', 'specs', 'README.md'), 'utf8').catch(() => '')
  if (!index.includes(`(${slug}/`) && !index.includes(`${slug}/spec.md`)) return false
  const root = await repoRoot(workspace).catch(() => null)
  if (!root) return true
  const r = await git(workspace, ['ls-files', '--', `docs/specs/${slug}/spec.md`]).catch(() => null)
  return !!r && r.code === 0 && !!r.stdout.trim()
}
