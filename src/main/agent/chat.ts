import { join } from 'node:path'
import { squadModel, squadPrompt } from './squads'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { git, repoRoot } from '../panel/git'
import { getCurrentSystemMessage, isContextOverflow, isRecoverableLength, isRetryableAssistantError, retryDelayMs, type AssistantMessage, type ImageContent, type SystemMessage, type TextContent, type UserMessage } from '@earendil-works/pi-ai'
import { Agent, type AgentMessage } from '@earendil-works/pi-agent-core'
import type { ChatOrigin, ChatWorktree, ContainerSettings, Permissions, ReviewFinding, SharedSkills, SkillMode, SpecWorkflow, StageGate } from '@shared/types'
import { FINDINGS_HEAD, findingsLogLines, handoverText, nextFeatureNote, nextStage, specIndexLine, stageNote, stageText, WORKFLOW_SECTION, workflowSection } from './workflow'
import { appendFeatureLog, cleanupLogLine, cleanupWorkflow, commitWorkflowFinish, createWorkerTree } from './worktrees'
import { maskStaleObservations, stripToolResults } from './strip'
import type { MemoryScopeRef } from '@shared/memory'
import { contextIsGuess } from '@shared/types'
import { hasLegacyCaps, isPermissions, legacyPermissions, permissionCaps } from '@shared/permissions'
import { agentSlug } from '@shared/mention'
import type { Agent as SavedAgent, ApprovalDecision, ChatAttachment, ChatEvent, ChatSession, ChatSetup, ContextSlice, ContextSliceKey, ContextUsage, FileChange, ModelRef, PendingApproval, PendingQuestion, UiBlock, UiMessage } from '@shared/types'
import type { ProjectService } from './projects'
import type { AgentService } from './agents'
import { attachmentContent } from './attachments'
import type { ContainerService } from './containers'
import type { ApprovalService, CheckpointStore } from './workspace'
import { json, tx } from '../core/db'
import { shellCwd } from './shell'
import { errorMessage, newId, type Ctx } from '../core/context'
import { type SettingsService } from '../core/settings'
import type { SkillService } from '../skills/skills'
import { type ToolDetails, type ToolScope } from './tools'
import { scultaManager } from './sculta'
import { pruneScreenshots } from '../computer/prune'
import { budget, compactedHistory, cutOffEmpty, datedSummaries, estimateHistory, fitToolResults, latestResults, planCompaction, silentEmptyReply, splitSummary, summarize, SUMMARY_OPEN, withSummary } from './compaction'
import { estimateTokens } from '@earendil-works/pi-coding-agent'
import type { UsageService } from '../core/usage'
import { OPENSPEC_SECTION, openspecSection } from './openspec'
import type { NudgeInput, PendingNudge } from '@shared/types'
import { toSession, previewOf, toUiMessages, contentChars } from './chat-messages'
import { autoAdvances, workflowReport, SLICE_LABELS, TITLE_SYSTEM, cleanTitle, SKILL_OPEN, SKILL_CLOSE, AGENT_OPEN, AGENT_CLOSE, PLAN_OPEN, PLAN_CLOSE, PLAN_APPROVED_TEXT, JOB_BRIEF_OPEN, JOB_BRIEF_CLOSE, type PendingJobReport, jobReportMessage, hidden, PERMISSIONS_SECTION, permissionSection } from './chat-text'
import { type JobStart, latestTodos, AgentRuntime } from './runtime'
import { type SessionConfig, type SessionInput, resolvePermissions, withoutCaps, type SessionRow, DEFAULT_CONFIG, SETUP_KEYS, type SharedSetup, SHARED_KV, EFFORT_KV, modelKey, pickShared, agentScope } from './session-config'

/** A nudge held for the running agent: its prepared message and what was written, to hand back if the run doesn't take it. */
interface HeldNudge {
  id: string
  input: NudgeInput
  message: UserMessage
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
