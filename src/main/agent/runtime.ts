import { basename } from 'node:path'
import { isContextOverflow, isRecoverableLength, isRetryableAssistantError, retryDelayMs, type AssistantMessage } from '@earendil-works/pi-ai'
import { Agent, type AgentMessage } from '@earendil-works/pi-agent-core'
import { CLOTH_IDENTITY } from '../providers/runtime'
import type { GeneratedImage, ImageSize } from '@shared/types'
import { VERIFIER_INSTRUCTIONS } from './checks'
import { maskStaleObservations } from './strip'
import { buildRepoMap } from './repomap'
import { SwarmBlackboard } from './blackboard'
import type { MemoryScopeRef } from '@shared/memory'
import type { MemoryStore, SessionSearchIndex } from './memory-store'
import { toolSummary } from '@shared/tool-summary'
import type { Agent as SavedAgent, AgentTier, SubagentActivity, TodoItem, ChatSetup, ModelRef, SubagentRun, SubagentSettings, ThinkingLevel, UiMessage } from '@shared/types'
import type { AgentService } from './agents'
import type { McpClientService } from '../mcp/client'
import type { SwatchService } from '../swatches/swatches'
import { ChatThemes, type ThemeInput } from './themes'
import { NO_THEME, THEME_DIALS, THEME_PATTERNS, type ChatTheme } from '@shared/chat-themes'
import type { ApprovalService, CheckpointStore } from './workspace'
import type { LspManager } from './lsp'
import { CODING_RULES, folderNotes, loadRules } from './rules'
import { agentInstruction } from './formatters'
import type { ImageService } from '../images'
import { hostShellNote } from '../core/shell-env'
import { gitBashPath, type BackgroundShells, type ChatTerminals } from './shell'
import { newId } from '../core/context'
import type { ProviderService } from '../providers/providers'
import { DEFAULT_AGENT_TIERS, DEFAULT_SUBAGENTS, type SettingsService } from '../core/settings'
import type { RagService } from '../rag/rag'
import type { SkillService } from '../skills/skills'
import type { WebService } from '../web/web'
import type { CustomToolService } from '../tools/custom'
import { allowedSkill, buildTools, inPlanMode, type ToolDetails, type ToolScope } from './tools'
import { Type } from 'typebox'
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import { computerOffered, type ComputerController } from '../computer/tool'
import { pruneScreenshots } from '../computer/prune'
import { budget, compactedHistory, datedSummaries, estimateHistory, fitToolResults, latestResults, planCompaction, summarize } from './compaction'
import { estimateTokens } from '@earendil-works/pi-coding-agent'
import type { HubAdmin } from './admin'
import { memoryForPrompt } from '@shared/memory'
import { type AgentAccess } from '@shared/access'
import { UNSLOP } from './unslop'
import { toUiMessages } from './chat-messages'
import { OUT_OF_STEPS } from './chat-text'
import { taskTool } from './task-tool'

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
export const JOB_INSTRUCTIONS = (role: SubagentRun['role']) =>
  [
    'You are a background job: an agent in another chat started you with the brief below, and this chat is yours. Work on your own and finish without waiting for anyone; the user can open this chat and reply later.',
    role === 'scout'
      ? 'You only read and search: do not try to change anything.'
      : role === 'verifier'
        ? VERIFIER_INSTRUCTIONS
        : 'Make the changes the job asks for, keeping them minimal.',
    `When done, reply with a report: it is sent back to the agent that started you. Start it with a line \`Result: done\`, \`Result: partly done\` or \`Result: blocked\`, then: ${role === 'scout' ? 'what you found (file paths with line numbers, names, facts)' : 'the files you changed, one line each with what changed'}; the verification you ran and its outcome; open questions or risks ("none" if none). Keep it under ~300 words, no preamble.`
  ].join('\n')


export const SUBAGENT_INSTRUCTIONS = (role: SubagentRun['role']) =>
  role === 'verifier'
    ? ['You are a subagent: another agent delegated this job to you. Work autonomously — you cannot ask the user or the other agent questions.', VERIFIER_INSTRUCTIONS].join('\n')
    : [
    'You are a subagent: another agent delegated this job to you. Work autonomously — you cannot ask the user or the other agent questions.',
    role === 'scout'
      ? 'You are a read-only scout: investigate with the tools you have and do not attempt to change anything. Read the files you need together (read with `paths`); its output is line-numbered, so cite those numbers rather than searching the files again.'
      : 'You are a worker: make the changes the job asks for, keeping them minimal. Each edit may be reviewed by the user.',
    `When done, reply with a report — it is all the other agent will see. Start it with a line \`Result: done\`, \`Result: partly done\` or \`Result: blocked\`, then: ${role === 'scout' ? 'what you found (file paths with line numbers, names, facts)' : 'the files you changed, one line each with what changed'}; the verification you ran and its outcome; open questions or risks ("none" if none). Keep it under ~300 words, no preamble.`
  ].join('\n')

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
    readonly ws: { approvals?: ApprovalService; checkpoints?: CheckpointStore; lsp?: LspManager; rulesDir?: string; plansDir?: string; formattersDir?: string; images?: ImageService; settings?: SettingsService; mcp?: McpClientService; agents?: AgentService; computer?: ComputerController | null; hub?: HubAdmin; swatches?: SwatchService; background?: BackgroundShells; terminals?: ChatTerminals; memories?: MemoryStore; sessionSearch?: SessionSearchIndex } = {}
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
  jobs: JobLauncher | null = null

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

  subagentSettings(): SubagentSettings {
    return this.ws.settings?.get().subagents ?? DEFAULT_SUBAGENTS
  }

  tiers(): AgentTier[] {
    return this.ws.settings?.get().agentTiers ?? DEFAULT_AGENT_TIERS
  }

  /** The user's starred chat models, as a hint for the `task` tool's model ("; the user's favourites: a/b, c/d"). */
  starredHint(): string {
    const keys = (this.ws.settings?.get().starredModels ?? []).map((k) => k.replace('::', '/')).slice(0, 8)
    return keys.length ? `; the user's favourites: ${keys.join(', ')}` : ''
  }

  // Subagents running now across every chat, and the tasks waiting for a slot.
  private activeSubagents = 0
  private subagentQueue: (() => void)[] = []

  async subagentSlot(signal: AbortSignal | undefined, onWait: () => void): Promise<() => void> {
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
      ...(scope.subagents && (scope.depth ?? 0) < 2 ? [taskTool(this, parent)] : []),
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

  async runAgent(opts: AgentRunOptions): Promise<{ text: string; turn: UiMessage; messages: AgentMessage[] }> {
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
