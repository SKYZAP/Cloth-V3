import { warned } from '@shared/failures'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import {
  STAGES,
  TRACKER_NAMES,
  goalOf,
  type BoardAgents,
  type BoardLink,
  type BoardOverview,
  type BoardProject,
  type BoardProjectSettings,
  type BoardTicket,
  type DoneTicket,
  type LinkedPr,
  type TicketDetails,
  type TicketDetailsEdit,
  type NewTicketInput,
  type Stage,
  type TicketChange,
  type TicketDocs,
  type TicketPipeline,
  type TicketShip,
  type TrackerConnectInput,
  type TrackerConnection,
  type TrackerState
} from '@shared/boards'
import { openFix, type ModelRef, type ReviewFinding } from '@shared/types'
import { errorMessage, type Ctx } from '../core/context'
import type { SettingsService } from '../core/settings'
import type { AgentService } from '../agent/agents'
import type { ProjectService } from '../agent/projects'
import { agentScope } from '../agent/session-config'
import { type AgentRuntime } from '../agent/runtime'
import type { ToolScope } from '../agent/tools'
import { canonicalPath } from '../agent/worktrees'
import { git, repoRoot } from '../panel/git'
import { defaultStateMap, makeTracker, type RawTicket, type Tracker, type TrackerConfig } from './trackers'
import { LOCAL_STATE_MAP, localTracker, type LocalTracker } from './local'
import { detailsBrief, ticketDetails } from './details'
import { mergeConfidence } from '../agent/merge-confidence'
import { feedbackPrompt, newSince, parseReplies, prFeedback, replyBody, reviewedSince, type GhInlineComment, type GhPrView } from './feedback'
import { applyCopy, changesIn, copyFolder, inGitRepo, loadSnapshot, saveSnapshot } from './copy'
import { boardKeyError, normaliseBoardKey, rekeyTicket } from '@shared/board-key'
import { CODE_REVIEWER, FIXER, RESPONDER } from './prompts'
import { copyChanges, gitChanges } from './changes'
import { checksReport, cleanLog, commitHeader, commitMessage, describe, exec, failedChecks, gitRun, installCommand, parseJson, prBody, prTitle, reviewOf, type FailedCheck, type RollupCheck } from './report'
import { builtFrom, commitType, criteriaOf, notesIn, outOfScopeOf, readDocs, restoreDocs, runStage, stagePrompt, ticketSlug, trackerText, withGate, type ShipStage, type StageOutcome } from './ship'
import { indexSpec, logFindings } from '../agent/workflow'
import { cleanupWorkflow } from '../agent/worktrees'
import { plural } from '@shared/text'

const K_CONN = 'boards.connection'
const K_PROJECT = 'boards.project'
const K_SETTINGS = 'boards.settings'
const K_PIPES = 'boards.pipelines'
const K_LINKS = 'boards.links'
const K_DETAILS = 'boards.details'
const K_DOCS = 'boards.docs'
const FLOW = 3
const SYNC_MS = 60_000
const MAX_RUNNING = 2
const REVIEW_ROUNDS = 2
const CHECK_FIXES = 0
const FEEDBACK_ROUNDS = 3
const DEFAULT_COMMANDS = ['npm test', 'npm run', 'npx tsc', 'npx vitest', 'pnpm test', 'pnpm run', 'yarn test']
const LOOK_COMMANDS = ['git diff', 'git status', 'git log', 'git show']
const PACKAGE_COMMANDS = ['npm install', 'npm i', 'npm ci', 'npm view', 'pnpm install', 'pnpm add', 'pnpm view', 'yarn install', 'yarn add', 'yarn info']
const clamp = (n: unknown, lo: number, hi: number, fallback: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback)

interface StoredConn extends Omit<TrackerConfig, 'token' | 'kind'> {
  kind: TrackerConfig['kind'] | 'cloth'
  token: string
}
type StoredPipe = TicketPipeline & { projectId: string; key: string; title: string }
type StoredSettings = Partial<BoardProjectSettings> & { flow?: number }
const STEPS = {
  req: { run: 'grill', agent: 'planner', activity: 'Reading the code' },
  build: { run: 'build', agent: 'implementer', activity: 'Building' },
  rev: { run: 'review', agent: 'reviewer', activity: 'Checking the work' }
} as const satisfies Record<string, { run: ShipStage; agent: keyof BoardAgents; activity: string }>
const outsideSpecs = (path: string) => !path.startsWith('docs/specs/')

export interface BoardDeps {
  runtime: AgentRuntime
  agents: AgentService
  settings: SettingsService
  projects: ProjectService
}

export class BoardService {
  private tracker: Tracker | null = null
  private projects: BoardProject[] = []
  private states = new Map<string, TrackerState[]>()
  private raw = new Map<string, RawTicket[]>()
  private syncedAt: number | null = null
  private syncError: string | undefined
  private timer: ReturnType<typeof setInterval> | null = null
  private running = new Map<string, AbortController>()
  private queue: string[] = []
  private syncing: Promise<void> | null = null
  private prLinks = new Map<string, Map<string, LinkedPr>>()
  private scoring = new Set<number>()

  constructor(
    private ctx: Ctx,
    private deps: BoardDeps
  ) {
    const c = this.storedConn()
    if (c) this.tracker = this.trackerFor(c)
    const pipes = this.pipes()
    let changed = false
    for (const p of Object.values(pipes)) {
      if (p.status === 'running' || p.status === 'queued') {
        p.status = 'paused'
        p.note = 'Cloth closed during this step. Resume to run it again.'
        changed = true
      }
      if (p.status !== 'done' && !p.ship && (p.stage === 'rev' || p.stage === 'build')) {
        Object.assign(p, { stage: 'req', status: 'paused', note: 'Boards now writes a full spec first. Resume to start with it.', requirements: [], outOfScope: [] })
        changed = true
      }
    }
    if (changed) this.ctx.kv.set(K_PIPES, pipes)
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.sync().catch(warned('syncing the boards')), SYNC_MS)
    void this.sync().catch(warned('syncing the boards'))
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const a of this.running.values()) a.abort()
  }

  private storedConn(): StoredConn | null {
    return this.ctx.kv.get<StoredConn | null>(K_CONN, null)
  }

  private trackerFor(c: StoredConn): Tracker {
    if (c.kind === 'cloth') return localTracker(this.ctx.kv)
    return makeTracker({ ...c, kind: c.kind, token: this.ctx.secrets.decrypt(Buffer.from(c.token, 'base64')) })
  }

  private isLocal(): boolean {
    return this.tracker?.kind === 'cloth'
  }

  private local(): LocalTracker | null {
    return this.isLocal() ? (this.tracker as LocalTracker) : null
  }

  private writes(s: BoardProjectSettings): boolean {
    return this.isLocal() || s.trackerUpdates
  }

  private async note(p: BoardProject, t: RawTicket, s: BoardProjectSettings, text: string): Promise<void> {
    if (!this.tracker || !this.writes(s)) return
    await this.tracker.comment(p, t, text).catch((err) => this.ctx.log('boards', `couldn't comment on ${t.key}: ${errorMessage(err)}`))
  }

  private connection(): TrackerConnection | null {
    const c = this.storedConn()
    if (!c) return null
    if (c.kind === 'cloth') return { kind: 'cloth', baseUrl: '', label: `On this computer · ${this.projects.length} project${this.projects.length === 1 ? '' : 's'}` }
    const host = URL.canParse(c.baseUrl) ? new URL(c.baseUrl).host : c.baseUrl
    return { kind: c.kind, baseUrl: c.baseUrl, workspace: c.workspace, email: c.email, label: `${host} · ${this.projects.length} project${this.projects.length === 1 ? '' : 's'}` }
  }

  async connect(input: TrackerConnectInput): Promise<BoardOverview> {
    let tracker: Tracker
    let stored: StoredConn
    if (input.kind === 'cloth') {
      tracker = localTracker(this.ctx.kv)
      if (!(await tracker.projects()).length) await tracker.createProject!('My board')
      stored = { kind: 'cloth', baseUrl: '', token: '' }
    } else {
      const baseUrl = (input.baseUrl ?? '').trim()
      if (!/^https?:\/\//i.test(baseUrl)) throw new Error('Enter the full address, starting with https://')
      if (!input.token?.trim()) throw new Error('Enter the API token')
      if (input.kind === 'plane' && !input.workspace?.trim()) throw new Error('Enter the workspace slug (the part after the address in Plane links)')
      if (input.kind === 'jira' && !input.email?.trim()) throw new Error('Enter the email of the Jira account the token belongs to')
      const config: TrackerConfig = { kind: input.kind, baseUrl, workspace: input.workspace?.trim(), email: input.email?.trim(), token: input.token.trim() }
      tracker = makeTracker(config)
      stored = { ...config, token: Buffer.from(this.ctx.secrets.encrypt(config.token)).toString('base64') }
    }
    const projects = await tracker.projects()
    for (const a of this.running.values()) a.abort()
    this.running.clear()
    this.queue = []
    this.ctx.kv.set(K_CONN, stored)
    this.ctx.kv.set(K_PROJECT, projects[0]?.id ?? null)
    this.tracker = tracker
    this.projects = projects
    this.states.clear()
    this.raw.clear()
    this.syncedAt = null
    await this.sync()
    return this.overview()
  }

  async disconnect(): Promise<void> {
    for (const a of this.running.values()) a.abort()
    this.running.clear()
    this.queue = []
    this.ctx.kv.set(K_CONN, null)
    this.ctx.kv.set(K_PROJECT, null)
    this.tracker = null
    this.projects = []
    this.states.clear()
    this.raw.clear()
    this.changed()
  }

  private projectId(): string | null {
    return this.ctx.kv.get<string | null>(K_PROJECT, null)
  }

  private project(id = this.projectId()): BoardProject | null {
    return this.projects.find((p) => p.id === id) ?? null
  }

  private skey(projectId: string): string {
    return `${this.storedConn()?.kind ?? 'none'}:${projectId}`
  }

  private settingsFor(projectId: string): BoardProjectSettings {
    const saved = this.ctx.kv.get<Record<string, StoredSettings>>(K_SETTINGS, {})[this.skey(projectId)]
    const mapped = (saved?.flow ?? 0) >= 2
    const stateMap = this.isLocal()
      ? { ...LOCAL_STATE_MAP }
      : ({ ...defaultStateMap(this.states.get(projectId) ?? []), ...Object.fromEntries(Object.entries(saved?.stateMap ?? {}).filter(([k, v]) => v && (mapped || k !== 'rev'))) } as BoardProjectSettings['stateMap'])
    const git = saved?.git === 'commit' || saved?.git === 'pr' ? saved.git : 'none'
    return {
      repo: saved?.repo ?? null,
      stateMap,
      git,
      trackerUpdates: saved?.trackerUpdates === true,
      approvals: saved?.approvals === true,
      reviewRounds: clamp(saved?.reviewRounds, 1, 5, REVIEW_ROUNDS),
      checkFixes: clamp(saved?.checkFixes, 0, 5, CHECK_FIXES),
      feedbackRounds: clamp(saved?.feedbackRounds, 0, 5, FEEDBACK_ROUNDS),
      prReplies: saved?.prReplies === true,
      autoMerge: git === 'pr' && saved?.autoMerge === true,
      agents: saved?.agents ?? { planner: null, reviewer: null, implementer: null },
      commands: saved?.commands ?? DEFAULT_COMMANDS
    }
  }

  async createProject(name: string, key?: string): Promise<BoardOverview> {
    const local = this.local()
    if (!local) throw new Error('Make projects in Plane or Jira itself; Cloth makes projects only on a Cloth board')
    if (!name.trim()) throw new Error('Enter a name for the project')
    if (this.projects.some((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase())) throw new Error(`There is already a project called “${name.trim()}”`)
    const chosen = key?.trim() ? normaliseBoardKey(key) : undefined
    if (chosen) {
      const why = boardKeyError(chosen, this.projects.map((p) => p.key))
      if (why) throw new Error(why)
    }
    const p = await local.createProject!(name.trim(), chosen)
    this.projects = [...this.projects, p]
    this.ctx.kv.set(K_PROJECT, p.id)
    await this.sync()
    return this.overview()
  }

  async renameProject(id: string, name: string): Promise<BoardOverview> {
    const local = this.local()
    if (!local) throw new Error('Rename projects in Plane or Jira itself')
    const next = name.trim()
    if (!next) throw new Error('Enter a name for the project')
    if (this.projects.some((p) => p.id !== id && p.name.trim().toLowerCase() === next.toLowerCase())) throw new Error(`There is already a project called “${next}”`)
    await local.renameProject(id, next)
    this.projects = this.projects.map((p) => (p.id === id ? { ...p, name: next } : p))
    this.changed()
    return this.overview()
  }

  async setProjectKey(id: string, key: string): Promise<BoardOverview> {
    const local = this.local()
    if (!local) throw new Error('Change ticket keys in Plane or Jira itself')
    const project = this.projects.find((p) => p.id === id)
    if (!project) throw new Error('That project is no longer on the board')
    const next = normaliseBoardKey(key)
    if (next === project.key) return this.overview()
    const why = boardKeyError(next, this.projects.filter((p) => p.id !== id).map((p) => p.key))
    if (why) throw new Error(why)
    await local.setProjectKey(id, next)
    const pipes = this.pipes()
    let moved = false
    for (const pipe of Object.values(pipes)) {
      if (pipe.projectId !== id) continue
      pipe.key = rekeyTicket(pipe.key, next)
      moved = true
    }
    if (moved) this.ctx.kv.set(K_PIPES, pipes)
    this.projects = this.projects.map((p) => (p.id === id ? { ...p, key: next } : p))
    this.ctx.log('boards', `Changed ${project.name}'s ticket key from ${project.key} to ${next}`)
    await this.sync()
    return this.overview()
  }

  async deleteProject(id: string): Promise<BoardOverview> {
    const local = this.local()
    if (!local) throw new Error('Delete projects in Plane or Jira itself')
    if (!this.projects.some((p) => p.id === id)) throw new Error('That project is no longer on the board')
    const s = this.settingsFor(id)
    const prefix = `${this.storedConn()?.kind ?? 'none'}:`
    const pipes = this.pipes()
    for (const [k, pipe] of Object.entries(pipes)) {
      if (pipe.projectId !== id || !k.startsWith(prefix)) continue
      const ticketId = k.slice(prefix.length)
      this.running.get(ticketId)?.abort()
      this.queue = this.queue.filter((q) => q !== ticketId)
      if (pipe.ship?.dir) await this.dropWorktree(pipe.ship.dir, s)
      delete pipes[k]
    }
    this.ctx.kv.set(K_PIPES, pipes)
    const all = this.ctx.kv.get<Record<string, BoardProjectSettings>>(K_SETTINGS, {})
    delete all[this.skey(id)]
    this.ctx.kv.set(K_SETTINGS, all)
    await local.deleteProject(id)
    this.projects = this.projects.filter((p) => p.id !== id)
    this.raw.delete(id)
    this.states.delete(id)
    if (!this.projects.length) this.projects = [await local.createProject!('My board')]
    if (this.projectId() === id || !this.project()) this.ctx.kv.set(K_PROJECT, this.projects[0].id)
    await this.sync()
    return this.overview()
  }

  async selectProject(id: string): Promise<BoardOverview> {
    if (!this.projects.some((p) => p.id === id)) throw new Error('That project is no longer in the tracker')
    this.ctx.kv.set(K_PROJECT, id)
    await this.sync()
    return this.overview()
  }

  saveSettings(projectId: string, patch: Partial<BoardProjectSettings>): BoardOverview {
    const all = this.ctx.kv.get<Record<string, BoardProjectSettings>>(K_SETTINGS, {})
    const next = { ...this.settingsFor(projectId), ...patch }
    if (patch.stateMap) next.stateMap = { ...this.settingsFor(projectId).stateMap, ...patch.stateMap }
    if (patch.agents) next.agents = { ...this.settingsFor(projectId).agents, ...patch.agents }
    if (patch.commands) next.commands = patch.commands.map((c) => c.trim()).filter(Boolean)
    next.reviewRounds = clamp(next.reviewRounds, 1, 5, REVIEW_ROUNDS)
    next.checkFixes = clamp(next.checkFixes, 0, 5, CHECK_FIXES)
    next.feedbackRounds = clamp(next.feedbackRounds, 0, 5, FEEDBACK_ROUNDS)
    if (next.git !== 'pr') next.autoMerge = false
    all[this.skey(projectId)] = Object.assign(next, { flow: FLOW })
    this.ctx.kv.set(K_SETTINGS, all)
    this.changed()
    return this.overview()
  }

  links(): Record<string, BoardLink> {
    const kind = this.storedConn()?.kind
    const all = this.ctx.kv.get<Record<string, BoardLink>>(K_LINKS, {})
    return Object.fromEntries(Object.entries(all).filter(([id, l]) => l.kind === kind && this.deps.projects.find(id)))
  }

  async linkChatProject(chatProjectId: string): Promise<BoardLink> {
    const cp = this.deps.projects.get(chatProjectId)
    const conn = this.storedConn()
    if (!this.tracker || !conn) throw new Error('Set up a board in Boards first: a Cloth board, Plane or Jira')
    const name = TRACKER_NAMES[conn.kind]
    this.projects = await this.tracker.projects()
    const want = cp.name.trim().toLowerCase()
    let bp = this.projects.find((p) => p.name.trim().toLowerCase() === want)
    if (!bp) {
      if (!this.tracker.createProject) throw new Error(`${name} has no project named “${cp.name}”. Create it in ${name}, then link again.`)
      bp = await this.tracker.createProject(cp.name.trim())
      this.projects = [...this.projects, bp]
      this.ctx.log('boards', `Created the ${name} project ${bp.name} (${bp.key}) for ${cp.name}`)
    }
    if (!this.settingsFor(bp.id).repo && cp.folder) this.saveSettings(bp.id, { repo: cp.folder })
    const link: BoardLink = { kind: conn.kind, projectId: bp.id, name: bp.name }
    this.ctx.kv.set(K_LINKS, { ...this.ctx.kv.get<Record<string, BoardLink>>(K_LINKS, {}), [chatProjectId]: link })
    this.ctx.kv.set(K_PROJECT, bp.id)
    await this.sync()
    return link
  }

  unlinkChatProject(chatProjectId: string): void {
    const all = this.ctx.kv.get<Record<string, BoardLink>>(K_LINKS, {})
    delete all[chatProjectId]
    this.ctx.kv.set(K_LINKS, all)
    this.changed()
  }

  async sync(): Promise<void> {
    if (this.syncing) return this.syncing
    this.syncing = this.doSync().finally(() => (this.syncing = null))
    return this.syncing
  }

  private async doSync(): Promise<void> {
    const t = this.tracker
    if (!t) return
    try {
      if (!this.projects.length) this.projects = await t.projects()
      let pid = this.projectId()
      if (!this.project(pid)) {
        pid = this.projects[0]?.id ?? null
        this.ctx.kv.set(K_PROJECT, pid)
      }
      const p = this.project(pid)
      if (!p) return
      const [states, tickets] = await Promise.all([t.states(p), t.tickets(p)])
      this.states.set(p.id, states)
      this.raw.set(p.id, tickets)
      await this.reconcile(p, tickets)
      await this.checkPrs(p)
      await this.linkPrs(p, tickets)
      this.syncedAt = Date.now()
      this.syncError = undefined
    } catch (err) {
      this.syncError = errorMessage(err)
    }
    this.changed()
  }

  private async reconcile(p: BoardProject, tickets: RawTicket[]): Promise<void> {
    const s = this.settingsFor(p.id)
    const pipes = this.pipes()
    let changed = false
    for (const t of tickets) {
      const pipe = pipes[this.pkey(t.id)]
      if (!pipe || this.running.has(t.id) || pipe.status === 'done') continue
      if (t.stateId === s.stateMap[pipe.stage]) continue
      if (s.stateMap.merged && t.stateId === s.stateMap.merged) {
        pipe.status = 'done'
        changed = true
      } else if (this.writes(s) && t.stateId === s.stateMap.req && STAGES.indexOf(pipe.stage) > STAGES.indexOf('req') && pipe.stage !== 'pr') {
        Object.assign(pipe, { stage: 'req', status: 'needsYou', note: 'Moved back in the tracker. Resume to write the spec again.', activity: undefined, sendBacks: 0, updatedAt: Date.now(), ...(pipe.ship ? { ship: { ...pipe.ship, waiting: undefined, accepted: undefined, gates: [] } } : {}) })
        changed = true
      }
    }
    if (changed) this.ctx.kv.set(K_PIPES, pipes)
  }

  overview(): BoardOverview {
    const conn = this.connection()
    const pid = this.projectId()
    const p = this.project(pid)
    const states = p ? (this.states.get(p.id) ?? []) : []
    const settings = p ? this.settingsFor(p.id) : null
    const pipes = this.pipes()
    const tickets: BoardTicket[] = []
    const done: DoneTicket[] = []
    const local = this.local()
    if (p && settings)
      for (const t of this.raw.get(p.id) ?? []) {
        const pipe = pipes[this.pkey(t.id)] ?? null
        const state = states.find((s) => s.id === t.stateId)
        if (pipe?.status === 'done' || (!pipe && (state?.group === 'completed' || state?.group === 'cancelled' || t.stateId === settings.stateMap.merged))) {
          if (state?.group !== 'cancelled') done.push({ id: t.id, key: t.key, title: t.title, url: t.url || pipe?.pr?.url || '', at: pipe?.updatedAt ?? local?.comments(p.id, t.id).at(-1)?.at ?? null, how: pipe?.pr ? 'merged' : pipe?.local?.applied ? 'applied' : 'done', agent: pipe?.agents.implementer ?? null })
          continue
        }
        const mapped = STAGES.find((st) => settings.stateMap[st] === t.stateId)
        const stage: Stage = pipe?.stage ?? mapped ?? (state?.group === 'started' ? 'build' : 'new')
        const linkedPr = pipe?.pr ? null : (this.prLinks.get(p.id)?.get(t.id) ?? null)
        tickets.push({ id: t.id, key: t.key, title: t.title, priority: t.priority, stateId: t.stateId, stateName: state?.name ?? '', stage, url: t.url, description: t.description, pipeline: pipe ? this.publicPipe(pipe) : null, linkedPr, ...(local ? { comments: local.comments(p.id, t.id) } : {}) })
      }
    const chatProjectId = p ? (Object.entries(this.links()).find(([, l]) => l.projectId === p.id)?.[0] ?? null) : null
    const repoGit = settings?.repo && existsSync(settings.repo) ? inGitRepo(settings.repo) : null
    return { connection: conn, projects: this.projects, projectId: p?.id ?? null, states, settings, repoGit, tickets, done: done.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, 20), syncedAt: this.syncedAt, chatProjectId, error: this.syncError }
  }

  private publicPipe(p: StoredPipe): TicketPipeline {
    const { projectId: _p, key: _k, title: _t, ...rest } = p
    return rest
  }

  async createTicket(input: NewTicketInput): Promise<BoardOverview> {
    const t = this.tracker
    const p = this.project()
    if (!t || !p) throw new Error('Connect a tracker and pick a project first')
    const title = input.title.trim()
    if (!title) throw new Error('Enter a title')
    const goal = input.goal.trim() || (input.auto ? title : '')
    const s = this.settingsFor(p.id)
    if (!this.writes(s)) throw new Error(`Ticket updates are off for this board, so Cloth won't create tickets in ${TRACKER_NAMES[t.kind]}. Turn on “Update ${TRACKER_NAMES[t.kind]}” in board settings, or create the ticket in ${TRACKER_NAMES[t.kind]}.`)
    const made = await t.create(p, { title, description: goal ? describe(goal, [], []) : '', stateId: s.stateMap.new })
    this.raw.set(p.id, [made, ...(this.raw.get(p.id) ?? [])])
    if (input.auto) this.startPipeline(p, made, goal, { ...s.agents, ...input.agents })
    this.changed()
    void this.sync()
    return this.overview()
  }

  handToAgents(ticketId: string, agents?: Partial<BoardAgents>): BoardOverview {
    const p = this.project()
    const t = p && this.raw.get(p.id)?.find((x) => x.id === ticketId)
    if (!p || !t) throw new Error('That ticket is no longer on the board')
    const goal = goalOf(t.description) || t.title
    this.startPipeline(p, t, goal, { ...this.settingsFor(p.id).agents, ...agents })
    return this.overview()
  }

  docs(ticketId: string): TicketDocs {
    return this.ctx.kv.get<Record<string, TicketDocs>>(K_DOCS, {})[this.pkey(ticketId)] ?? { spec: null, diagram: null, built: null }
  }

  private setDocs(ticketId: string, docs: TicketDocs | null): void {
    const { [this.pkey(ticketId)]: _old, ...all } = this.ctx.kv.get<Record<string, TicketDocs>>(K_DOCS, {})
    this.ctx.kv.set(K_DOCS, docs ? { ...all, [this.pkey(ticketId)]: docs } : all)
  }

  async changes(ticketId: string): Promise<TicketChange[]> {
    const { s, pipe } = this.find(ticketId)
    if (!pipe || !s.repo || !existsSync(s.repo)) return []
    const dir = pipe.local?.dir ?? pipe.ship?.dir
    if (dir && existsSync(dir)) {
      if (existsSync(this.snapshotFile(dir))) return copyChanges(dir, s.repo, await loadSnapshot(this.snapshotFile(dir)))
      return pipe.ship?.base ? gitChanges(dir, pipe.ship.base) : []
    }
    const root = pipe.branch ? await repoRoot(s.repo) : null
    return root ? gitChanges(root, pipe.ship?.base ?? pipe.local?.base ?? 'HEAD', pipe.branch) : []
  }

  answer(ticketId: string, answers: (string | null)[]): BoardOverview {
    const pipe = this.pipes()[this.pkey(ticketId)]
    const round = pipe?.ship?.questions
    if (!pipe?.ship || !round || pipe.status === 'running') throw new Error('This ticket has no open questions')
    const said = round.questions.map((q, i) => `${q.title} ${answers[i]?.trim() || `Yes: ${q.recommendation}`}`)
    this.update(ticketId, { ship: { ...pipe.ship, questions: undefined, waiting: undefined, said: [...pipe.ship.said, ...said] }, status: 'queued', note: undefined })
    this.enqueue(ticketId)
    return this.overview()
  }

  sendBack(ticketId: string, note: string): BoardOverview {
    const pipe = this.pipes()[this.pkey(ticketId)]
    const text = note.trim()
    if (!text) throw new Error('Say what should change')
    if (!pipe?.ship || pipe.status === 'done') throw new Error('There is nothing to send back on this ticket')
    if (this.running.has(ticketId) || this.queue.includes(ticketId)) throw new Error('Pause the agents before sending the work back')
    const spec = pipe.stage === 'req'
    this.update(ticketId, {
      stage: spec ? 'req' : 'build',
      status: 'queued',
      note: undefined,
      sendBacks: 0,
      ship: { ...pipe.ship, waiting: undefined, accepted: undefined, said: [...pipe.ship.said, `${spec ? 'About the spec' : 'After seeing the finished work'}: ${text}`] },
      ...(pipe.pr ? { pr: { ...pipe.pr, checks: 'pending' as const, failing: [] } } : {})
    })
    this.enqueue(ticketId)
    return this.overview()
  }

  private startPipeline(p: BoardProject, t: RawTicket, goal: string, agents: BoardAgents): void {
    const pipes = this.pipes()
    this.setDocs(t.id, null)
    pipes[this.pkey(t.id)] = { projectId: p.id, key: t.key, title: t.title, stage: 'req', status: 'queued', goal, requirements: [], outOfScope: [], sendBacks: 0, agents, updatedAt: Date.now() }
    this.ctx.kv.set(K_PIPES, pipes)
    this.enqueue(t.id)
  }

  pause(ticketId: string): BoardOverview {
    this.running.get(ticketId)?.abort()
    this.queue = this.queue.filter((q) => q !== ticketId)
    this.update(ticketId, { status: 'paused', note: 'Paused. Resume to run this step again.', activity: undefined })
    return this.overview()
  }

  resume(ticketId: string): BoardOverview {
    const pipe = this.pipes()[this.pkey(ticketId)]
    if (!pipe) throw new Error('Agents aren\'t on for this ticket')
    if (pipe.stage === 'pr' && pipe.local) return this.overview()
    if (pipe.stage === 'pr' && !pipe.fixing && !pipe.responding) {
      this.update(ticketId, { status: 'running', note: undefined })
      void this.sync()
      return this.overview()
    }
    if (pipe.ship?.waiting === 'answers') return this.answer(ticketId, [])
    const ship = pipe.ship && { ...pipe.ship, waiting: undefined, ...(pipe.ship.waiting === 'problems' ? { accepted: true } : {}) }
    this.update(ticketId, { status: 'queued', note: undefined, ...(ship ? { ship } : {}), ...(pipe.ship?.waiting === 'spec' ? { stage: 'build' as const } : {}) })
    this.enqueue(ticketId)
    return this.overview()
  }

  private edits(projectId: string, ticketId: string): TicketDetailsEdit {
    return this.ctx.kv.get<Record<string, TicketDetailsEdit>>(K_DETAILS, {})[`${projectId}:${ticketId}`] ?? {}
  }

  async details(ticketId: string): Promise<TicketDetails> {
    const p = this.project()
    const t = p && this.raw.get(p.id)?.find((x) => x.id === ticketId)
    if (!p || !t) throw new Error('That ticket is no longer on the board')
    const s = this.settingsFor(p.id)
    const pipe = this.pipes()[this.pkey(ticketId)]
    return ticketDetails({ title: t.title, description: t.description, pipeline: pipe ? this.publicPipe(pipe) : null, folder: s.repo && existsSync(s.repo) ? s.repo : null, edits: this.edits(p.id, ticketId) })
  }

  async editDetails(ticketId: string, edit: TicketDetailsEdit): Promise<TicketDetails> {
    const p = this.project()
    if (!p) throw new Error('No project is open')
    const all = this.ctx.kv.get<Record<string, TicketDetailsEdit>>(K_DETAILS, {})
    const key = `${p.id}:${ticketId}`
    const cur: TicketDetailsEdit = { ...all[key] }
    const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, 40) : undefined)
    for (const k of ['goal', 'acceptance', 'specs', 'files'] as const) {
      if (!(k in edit)) continue
      const v = edit[k]
      if (v === undefined || v === null) delete cur[k]
      else if (k === 'goal') cur.goal = String(v).trim()
      else cur[k] = list(v)
    }
    if (Object.keys(cur).length) all[key] = cur
    else delete all[key]
    this.ctx.kv.set(K_DETAILS, all)
    return this.details(ticketId)
  }

  async github(): Promise<{ installed: boolean; user: string | null }> {
    try {
      const user = (await exec('gh', ['api', 'user', '-q', '.login'], process.cwd(), 15_000)).trim()
      return { installed: true, user: user || null }
    } catch (err) {
      return { installed: !/isn't installed|ENOENT|not recognized|not found/i.test(errorMessage(err)), user: null }
    }
  }

  private async linkPrs(p: BoardProject, tickets: RawTicket[]): Promise<void> {
    const s = this.settingsFor(p.id)
    if (!s.repo || !existsSync(s.repo) || !inGitRepo(s.repo) || !tickets.length) return
    let prs: { number: number; title: string; headRefName: string; url: string; isDraft: boolean; reviewDecision?: string; statusCheckRollup?: RollupCheck[] }[]
    try {
      prs = JSON.parse(await exec('gh', ['pr', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title,headRefName,url,isDraft,reviewDecision,statusCheckRollup'], s.repo, 30_000))
    } catch {
      this.prLinks.delete(p.id)
      return
    }
    const links = new Map<string, LinkedPr>()
    for (const t of tickets) {
      const re = new RegExp(`(^|[^a-z0-9])${t.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^0-9]|$)`, 'i')
      const pr = prs.find((x) => re.test(x.title) || re.test(x.headRefName))
      if (!pr) continue
      const roll = pr.statusCheckRollup ?? []
      const failed = failedChecks(roll)
      const pending = roll.some((c) => (c.status && c.status !== 'COMPLETED') || c.state === 'PENDING')
      links.set(t.id, { number: pr.number, url: pr.url, title: pr.title, branch: pr.headRefName, draft: pr.isDraft, checks: !roll.length ? 'none' : failed.length ? 'fail' : pending ? 'pending' : 'pass', failing: failed.map((c) => c.name), review: reviewOf(pr.reviewDecision) })
    }
    this.prLinks.set(p.id, links)
  }

  private scorePr(ticketId: string, repo: string, number: number, sha: string): void {
    if (this.scoring.has(number)) return
    this.scoring.add(number)
    void mergeConfidence(repo, { pr: number })
      .then((m) => {
        const cur = this.pipes()[this.pkey(ticketId)]
        if (cur?.pr?.number === number) this.update(ticketId, { pr: { ...cur.pr, confidence: { score: m.score, verdict: m.verdict, sha, signals: m.signals, summary: m.summary } } })
      })
      .catch((err) => this.ctx.log('boards', `couldn't score PR #${number}: ${errorMessage(err)}`))
      .finally(() => this.scoring.delete(number))
  }

  answerFeedback(ticketId: string): BoardOverview {
    const pipe = this.pipes()[this.pkey(ticketId)]
    if (!pipe || pipe.stage !== 'pr' || !pipe.pr) throw new Error('This ticket has no open pull request')
    if (this.running.has(ticketId) || this.queue.includes(ticketId)) return this.overview()
    this.update(ticketId, { responding: true, status: 'queued', note: undefined, pr: { ...pipe.pr, feedbackAt: 0 } })
    this.enqueue(ticketId)
    return this.overview()
  }

  fixChecks(ticketId: string): BoardOverview {
    const pipe = this.pipes()[this.pkey(ticketId)]
    if (!pipe || pipe.stage !== 'pr' || !pipe.pr) throw new Error('This ticket has no open pull request')
    if (this.running.has(ticketId) || this.queue.includes(ticketId)) return this.overview()
    this.update(ticketId, { fixing: true, status: 'queued', note: undefined })
    this.enqueue(ticketId)
    return this.overview()
  }

  stopAgents(ticketId: string): BoardOverview {
    this.running.get(ticketId)?.abort()
    this.queue = this.queue.filter((q) => q !== ticketId)
    const pipes = this.pipes()
    delete pipes[this.pkey(ticketId)]
    this.ctx.kv.set(K_PIPES, pipes)
    this.changed()
    return this.overview()
  }

  private find(ticketId: string): { p: BoardProject; t: RawTicket; s: BoardProjectSettings; pipe: StoredPipe | null } {
    const pipe = this.pipes()[this.pkey(ticketId)] ?? null
    const p = this.project(pipe?.projectId ?? this.projectId())
    const t = p && this.raw.get(p.id)?.find((x) => x.id === ticketId)
    if (!p || !t) throw new Error('That ticket is no longer on the board')
    return { p, t, s: this.settingsFor(p.id), pipe }
  }

  async applyChanges(ticketId: string): Promise<BoardOverview> {
    const { p, t, s, pipe } = this.find(ticketId)
    const local = pipe?.local
    if (!pipe || pipe.stage !== 'pr' || !local) throw new Error('This ticket has no finished changes to apply')
    if (!s.repo || !existsSync(s.repo)) throw new Error('Pick the code folder for this board in board settings first')
    if (local.mode === 'copy') {
      if (!local.dir || !existsSync(local.dir)) throw new Error('The copy holding these changes is gone, so there is nothing to apply')
      const files = await applyCopy(local.dir, s.repo, await loadSnapshot(this.snapshotFile(local.dir)))
      await this.close(p, t, s, { ...local, applied: true }, `Cloth applied the changes to ${s.repo} (${files} file${files === 1 ? '' : 's'}).`)
      return this.overview()
    }
    const root = await repoRoot(s.repo)
    if (!root) throw new Error(`${s.repo} isn't a git repository`)
    let patch: string
    if (local.mode === 'none') {
      if (!local.dir || !existsSync(local.dir)) throw new Error('The copy holding these changes is gone, so there is nothing to apply')
      await gitRun(local.dir, ['add', '-A'])
      patch = await gitRun(local.dir, ['diff', '--cached', '--binary'])
    } else {
      if (!local.branch) throw new Error('This ticket has no branch to apply')
      patch = await gitRun(root, ['diff', '--binary', `${local.base}...${local.branch}`])
    }
    if (!patch.trim()) throw new Error('There are no changes to apply')
    const file = join(this.ctx.dataDir, 'boards', `${t.key.toLowerCase()}.patch`)
    await mkdir(join(this.ctx.dataDir, 'boards'), { recursive: true })
    await writeFile(file, patch.endsWith('\n') ? patch : `${patch}\n`)
    try {
      await gitRun(root, ['apply', '--check', '--whitespace=nowarn', file]).catch((err) => {
        throw new Error(`The changes don't apply cleanly to ${s.repo}, so nothing was changed. ${errorMessage(err)}`)
      })
      await gitRun(root, ['apply', '--whitespace=nowarn', file])
    } finally {
      await rm(file, { force: true }).catch(warned('removing the patch file'))
    }
    await this.close(p, t, s, { ...local, applied: true }, `Cloth applied the changes to ${s.repo}, uncommitted.`)
    return this.overview()
  }

  async setGoal(ticketId: string, goal: string): Promise<BoardOverview> {
    const { p, t, s, pipe } = this.find(ticketId)
    const text = goal.trim()
    if (!text) throw new Error('Enter a goal')
    if (pipe && this.running.has(ticketId)) throw new Error('Pause the agents before changing the goal')
    if (pipe) this.update(ticketId, { goal: text })
    else if (!this.writes(s)) throw new Error(`Ticket updates are off for this board: change the description in ${TRACKER_NAMES[this.tracker!.kind]}`)
    if (this.writes(s)) {
      const docs = this.docs(ticketId)
      const description = docs.spec ? trackerText(text, docs) : describe(text, pipe?.requirements ?? [], pipe?.outOfScope ?? [])
      await this.tracker!.setDescription(p, t, description)
      t.description = description
    }
    this.changed()
    return this.overview()
  }

  async finish(ticketId: string): Promise<BoardOverview> {
    const { p, t, s, pipe } = this.find(ticketId)
    if (!pipe?.local) throw new Error('Only a ticket built without a pull request is marked done here; a PR finishes when it merges')
    await this.close(p, t, s, pipe.local, pipe.local.mode === 'commit' ? `Marked done. The work is on the local branch ${pipe.local.branch}.` : 'Marked done without applying the changes.')
    return this.overview()
  }

  private async close(p: BoardProject, t: RawTicket, s: BoardProjectSettings, local: NonNullable<StoredPipe['local']>, comment: string): Promise<void> {
    if ((local.mode === 'none' || local.mode === 'copy') && local.dir) await this.dropWorktree(local.dir, s)
    this.update(t.id, { status: 'done', local, note: undefined, activity: undefined })
    await this.note(p, t, s, comment)
    await this.moveTo(p, t, s, 'merged')
  }

  private async dropWorktree(dir: string, s: BoardProjectSettings): Promise<void> {
    const root = s.repo && existsSync(s.repo) ? await repoRoot(s.repo) : null
    if (root) await git(root, ['worktree', 'remove', '--force', dir])
    await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 }).catch(warned('removing the ticket worktree'))
    await rm(this.snapshotFile(dir), { force: true }).catch(warned('removing the ticket snapshot'))
    if (root) await git(root, ['worktree', 'prune'])
  }

  async closeTicket(ticketId: string): Promise<BoardOverview> {
    const local = this.local()
    if (!local) throw new Error('Close tickets in the tracker itself')
    const { p, t, s, pipe } = this.find(ticketId)
    this.running.get(ticketId)?.abort()
    this.queue = this.queue.filter((q) => q !== ticketId)
    if (pipe?.ship?.dir) await this.dropWorktree(pipe.ship.dir, s)
    if (pipe) this.update(ticketId, { status: 'done', activity: undefined })
    await local.setState(p, t, 'merged')
    t.stateId = 'merged'
    this.changed()
    return this.overview()
  }

  async deleteTicket(ticketId: string): Promise<BoardOverview> {
    const local = this.local()
    if (!local) throw new Error('Delete tickets in the tracker itself')
    const { p, s, pipe } = this.find(ticketId)
    this.running.get(ticketId)?.abort()
    this.queue = this.queue.filter((q) => q !== ticketId)
    if (pipe?.ship?.dir) await this.dropWorktree(pipe.ship.dir, s)
    const pipes = this.pipes()
    delete pipes[this.pkey(ticketId)]
    this.ctx.kv.set(K_PIPES, pipes)
    this.setDocs(ticketId, null)
    await local.deleteTicket(p, ticketId)
    this.raw.set(p.id, (this.raw.get(p.id) ?? []).filter((x) => x.id !== ticketId))
    this.changed()
    return this.overview()
  }

  private pkey(ticketId: string): string {
    return `${this.storedConn()?.kind ?? 'none'}:${ticketId}`
  }

  private pipes(): Record<string, StoredPipe> {
    return this.ctx.kv.get<Record<string, StoredPipe>>(K_PIPES, {})
  }

  private update(ticketId: string, patch: Partial<StoredPipe>): StoredPipe | null {
    const pipes = this.pipes()
    const cur = pipes[this.pkey(ticketId)]
    if (!cur) return null
    pipes[this.pkey(ticketId)] = { ...cur, ...patch, updatedAt: Date.now() }
    this.ctx.kv.set(K_PIPES, pipes)
    this.changed()
    return pipes[this.pkey(ticketId)]
  }

  private enqueue(ticketId: string): void {
    if (!this.queue.includes(ticketId) && !this.running.has(ticketId)) this.queue.push(ticketId)
    this.changed()
    this.pump()
  }

  private pump(): void {
    while (this.running.size < MAX_RUNNING && this.queue.length) {
      const id = this.queue.shift()!
      const ctl = new AbortController()
      this.running.set(id, ctl)
      void this.drive(id, ctl.signal)
        .catch((err) => {
          if (!ctl.signal.aborted && !(err as { quiet?: boolean }).quiet) this.update(id, { status: 'error', note: errorMessage(err), activity: undefined })
        })
        .finally(() => {
          this.running.delete(id)
          this.pump()
        })
    }
  }

  private async drive(ticketId: string, signal: AbortSignal): Promise<void> {
    for (let guard = 0; guard < 12 && !signal.aborted; guard++) {
      const pipe = this.pipes()[this.pkey(ticketId)]
      if (!pipe) return
      const p = this.project(pipe.projectId)
      const raw = this.raw.get(pipe.projectId)?.find((t) => t.id === ticketId)
      if (!p || !raw || !this.tracker) throw new Error('The ticket or its project is no longer in the tracker')
      if (pipe.stage === 'pr') {
        if (pipe.fixing) {
          this.update(ticketId, { status: 'running', note: undefined })
          await this.fix(p, raw, this.settingsFor(p.id), pipe, signal)
        } else if (pipe.responding) {
          this.update(ticketId, { status: 'running', note: undefined })
          await this.respond(p, raw, this.settingsFor(p.id), pipe, signal)
        }
        return
      }
      if (pipe.stage === 'new') return
      const s = this.settingsFor(p.id)
      await this.moveTo(p, raw, s, pipe.stage)
      this.update(ticketId, { status: 'running', note: undefined })
      if (!(await this.step(p, raw, s, pipe, pipe.stage, signal))) return
    }
  }

  private async moveTo(p: BoardProject, t: RawTicket, s: BoardProjectSettings, stage: Stage | 'merged'): Promise<void> {
    const target = s.stateMap[stage]
    if (!target || t.stateId === target || !this.tracker || !this.writes(s)) return
    try {
      await this.tracker.setState(p, t, target)
      t.stateId = target
    } catch (err) {
      this.ctx.log('boards', `couldn't move ${t.key}: ${errorMessage(err)}`)
    }
  }

  private model(agentId: string | null): { model: ModelRef; system: string | null; saved: ReturnType<AgentService['find']> } {
    const saved = this.deps.agents.find(agentId)
    const model = saved?.model ?? this.deps.settings.get().defaultModel
    if (!model) throw new Error('No default model in Settings, and the agent for this step has none of its own')
    const system = saved ? [`You are the "${saved.name}" agent. ${saved.purpose}`, saved.instructions.trim()].filter(Boolean).join('\n\n') : null
    return { model, system, saved }
  }

  private async ask(agentId: string | null, role: string, prompt: string, signal: AbortSignal): Promise<string> {
    const { model, system, saved } = this.model(agentId)
    const base: ToolScope = { collectionIds: [], skillsEnabled: false, webEnabled: false, customTools: false, workspace: null, fileAccess: 'read', permissions: () => 'manual', autoApprove: () => 'none', codeIntel: false }
    const scope = saved ? { ...agentScope(saved, base), fileAccess: 'read' as const, shell: false, codeIntel: false, autoApprove: () => 'none' as const } : base
    const res = await this.deps.runtime.run({ model, prompt, systemPrompt: [system, role].filter(Boolean).join('\n\n'), scope, thinking: saved?.thinking ?? undefined, maxTurns: 20, signal })
    return res.text
  }

  private patchShip(ticketId: string, patch: Partial<TicketShip>): TicketShip {
    const cur = this.pipes()[this.pkey(ticketId)]?.ship
    const ship: TicketShip = { slug: '', gates: [], said: [], ...cur, ...patch }
    this.update(ticketId, { ship })
    return ship
  }

  private async request(p: BoardProject, t: RawTicket, s: BoardProjectSettings, goal: string): Promise<string> {
    const written = t.description.includes('Written by Cloth agents.') ? '' : t.description.trim()
    const facts = await ticketDetails({ title: t.title, description: written, pipeline: null, folder: s.repo && existsSync(s.repo) ? s.repo : null, edits: this.edits(p.id, t.id) }).catch(warned('gathering the ticket details', null))
    const known = facts ? detailsBrief(facts) : ''
    return [`${t.key}: ${t.title}${t.url ? `\nLink: ${t.url}` : ''}`, `Goal: ${goal}`, written && written !== goal.trim() ? `As written in the tracker:\n${written}` : '', known && `What is known about it so far:\n${known}`].filter(Boolean).join('\n\n')
  }

  private async workspace(t: RawTicket, s: BoardProjectSettings, pipe: StoredPipe, repo: string): Promise<{ root: string | null; project: string; dir: string; ship: TicketShip }> {
    const root = await repoRoot(repo)
    const fresh = !pipe.ship?.dir
    const slug = pipe.ship?.slug || ticketSlug(t.key, t.title)
    let dir = this.ticketDir(t.key)
    let project = dir
    let ship: TicketShip
    if (!root) {
      if (fresh || !existsSync(this.snapshotFile(dir)) || !existsSync(dir)) {
        this.update(t.id, { branch: undefined, activity: 'Copying the code folder' })
        await saveSnapshot(this.snapshotFile(dir), await copyFolder(repo, dir))
      }
      ship = this.patchShip(t.id, { slug, dir })
    } else {
      const head = async (args: string[]) => (await gitRun(root, ['rev-parse', ...args, 'HEAD'])).trim()
      const named = pipe.ship?.from ?? (await head(['--abbrev-ref']))
      const from = named === 'HEAD' ? await head([]) : named
      const branch = s.git === 'none' ? undefined : (pipe.branch ?? `boards/${t.key.toLowerCase()}`)
      this.update(t.id, { branch, activity: 'Setting up the worktree' })
      if (fresh && existsSync(dir)) await this.dropWorktree(dir, s)
      dir = await this.worktree(root, branch ?? null, from, t.key)
      const base = pipe.ship?.base ?? (await gitRun(dir, ['merge-base', from, 'HEAD'])).trim()
      project = join(dir, relative(canonicalPath(root), canonicalPath(repo)))
      ship = this.patchShip(t.id, { slug, dir, from, base })
    }
    if (!fresh) await restoreDocs(this.docs(t.id), join(project, 'docs', 'specs', slug))
    return { root, project, dir, ship }
  }

  private async touched(dir: string, base: string | undefined): Promise<string[]> {
    if (existsSync(this.snapshotFile(dir))) {
      const c = await changesIn(dir, await loadSnapshot(this.snapshotFile(dir)))
      return [...c.changed, ...c.added, ...c.removed].filter(outsideSpecs)
    }
    const names = async (args: string[]) => (await gitRun(dir, ['-c', 'core.quotepath=false', ...args])).split('\n').map((f) => f.trim()).filter(Boolean)
    return [...new Set([...(await names(['diff', '--name-only', base ?? 'HEAD'])), ...(await names(['ls-files', '--others', '--exclude-standard']))])].filter(outsideSpecs)
  }

  private async step(p: BoardProject, t: RawTicket, s: BoardProjectSettings, pipe: StoredPipe, stage: 'req' | 'build' | 'rev', signal: AbortSignal): Promise<boolean> {
    if (!s.repo || !existsSync(s.repo)) {
      this.patchShip(t.id, { slug: pipe.ship?.slug || ticketSlug(t.key, t.title), waiting: 'folder' })
      this.update(t.id, { status: 'needsYou', note: 'Pick the code folder for this board, then resume.', activity: undefined })
      return false
    }
    const { root, project, dir, ship } = await this.workspace(t, s, pipe, s.repo)
    if (stage === 'rev' && ship.accepted) return this.deliver(p, t, s, root, project, dir, signal)
    const { run, agent, activity } = STEPS[stage]
    const { model, system, saved } = this.model(pipe.agents[agent])
    const extra = run === 'grill' ? '' : await this.installDeps(dir, project, t.key, (a) => this.update(t.id, { activity: a }))
    if (signal.aborted) return false
    this.update(t.id, { activity })
    const scope = this.writeScope(project, s, saved)
    const out = await runStage({
      runtime: this.deps.runtime,
      stage: run,
      slug: ship.slug,
      base: ship.base,
      workspace: project,
      model,
      system,
      thinking: saved?.thinking ?? undefined,
      scope: run === 'grill' ? { ...scope, shell: false, webEnabled: true } : scope,
      prompt: await stagePrompt({ stage: run, slug: ship.slug, workspace: project, request: await this.request(p, t, s, pipe.goal), said: ship.said, gates: ship.gates, base: ship.base, extra: extra.trim() }),
      signal,
      autonomous: !s.approvals,
      onEvent: (progress) => this.update(t.id, { ...(run === 'build' ? { files: progress.files.filter(outsideSpecs).length } : {}), ...(progress.current ? { activity: progress.current.summary || progress.current.tool } : {}) })
    })
    if (signal.aborted) return false
    this.setDocs(t.id, await readDocs(project, out.slug))
    if (run === 'grill') return this.specDone(p, t, s, pipe, out)
    if (run === 'build') return this.buildDone(t, ship, out, await this.touched(dir, ship.base))
    if (!(await this.reviewDone(p, t, s, pipe, ship, out))) return this.pipes()[this.pkey(t.id)]?.stage === 'build'
    return this.deliver(p, t, s, root, project, dir, signal)
  }

  private async specDone(p: BoardProject, t: RawTicket, s: BoardProjectSettings, pipe: StoredPipe, out: StageOutcome): Promise<boolean> {
    if (out.questions) {
      const asked = out.questions.questions
      this.patchShip(t.id, { slug: out.slug, questions: out.questions, waiting: 'answers' })
      this.update(t.id, { status: 'needsYou', note: `${plural(asked.length, 'question')} before the spec is written.`, activity: undefined })
      await this.note(p, t, s, `Cloth asked:\n${asked.map((q) => `- ${q.title} (suggests: ${q.recommendation})`).join('\n')}`)
      return false
    }
    const docs = this.docs(t.id)
    const requirements = criteriaOf(docs.spec ?? '')
    const gates = out.gate ? [out.gate] : []
    this.patchShip(t.id, { slug: out.slug, gates, questions: undefined, waiting: s.approvals ? 'spec' : undefined })
    this.update(t.id, { requirements, outOfScope: outOfScopeOf(docs.spec ?? ''), research: { notes: [], assumptions: notesIn(gates, 'Assumed') }, commit: { type: commitType(t.title), subject: t.title }, activity: undefined })
    if (this.writes(s)) {
      const text = trackerText(pipe.goal, docs)
      await this.tracker!.setDescription(p, t, text)
      t.description = text
    }
    await this.note(p, t, s, `Cloth wrote the spec, with ${requirements.length} acceptance ${requirements.length === 1 ? 'criterion' : 'criteria'}.`)
    if (s.approvals) this.update(t.id, { status: 'needsYou', note: 'The spec is ready. Approve it to start building.' })
    else this.update(t.id, { stage: 'build' })
    return !s.approvals
  }

  private buildDone(t: RawTicket, ship: TicketShip, out: StageOutcome, files: string[]): boolean {
    if (!files.length) throw new Error('The agent finished without changing anything. Resume to try again.')
    const gates = withGate(ship.gates.filter((g) => g.stage !== 'review'), out.gate!)
    this.patchShip(t.id, { gates, accepted: undefined })
    this.update(t.id, { stage: 'rev', files: files.length, built: builtFrom(gates), activity: undefined })
    return true
  }

  private async reviewDone(p: BoardProject, t: RawTicket, s: BoardProjectSettings, pipe: StoredPipe, ship: TicketShip, out: StageOutcome): Promise<boolean> {
    const gates = withGate(ship.gates, out.gate!)
    const findings = out.gate!.findings ?? []
    const open = findings.filter(openFix)
    const list = (fs: ReviewFinding[]) => fs.map((f) => `- ${f.title}${f.where ? ` (${f.where})` : ''}`).join('\n')
    this.update(t.id, { built: builtFrom(gates), activity: undefined })
    await this.note(p, t, s, `Cloth reviewed the work: ${findings.length ? `${plural(findings.length, 'finding')}, ${findings.filter((f) => f.status === 'fixed').length} fixed` : 'nothing to fix'}.${open.length ? `\nStill open:\n${list(open)}` : ''}`)
    if (!open.length) {
      this.patchShip(t.id, { gates, accepted: true })
      return true
    }
    const sendBacks = pipe.sendBacks + 1
    if (sendBacks < s.reviewRounds) {
      this.patchShip(t.id, { gates, said: [...ship.said, `The review left these problems open. Fix them:\n${list(open)}`] })
      this.update(t.id, { stage: 'build', sendBacks })
      return false
    }
    if (!s.approvals) {
      this.patchShip(t.id, { gates, accepted: true })
      return true
    }
    this.patchShip(t.id, { gates, waiting: 'problems' })
    this.update(t.id, { status: 'needsYou', sendBacks, note: `The review left ${plural(open.length, 'problem')} open. Send the work back, or finish anyway.` })
    return false
  }

  private async deliver(p: BoardProject, t: RawTicket, s: BoardProjectSettings, root: string | null, project: string, dir: string, signal: AbortSignal): Promise<boolean> {
    const pipe = this.pipes()[this.pkey(t.id)]
    const ship = pipe?.ship
    if (!pipe || !ship) return false
    this.update(t.id, { activity: 'Wrapping up' })
    await indexSpec(project, ship.slug)
    await logFindings(project, ship.slug, ship.gates.find((g) => g.stage === 'review')?.findings ?? [])
    const count = (await this.touched(dir, ship.base)).length
    const open = (ship.gates.find((g) => g.stage === 'review')?.findings ?? []).filter(openFix)
    const still = open.length ? ` The review left ${plural(open.length, 'problem')} open, listed under Review.` : ''
    const ready = async (local: NonNullable<StoredPipe['local']>, note: string, comment: string) => {
      this.update(t.id, { stage: 'pr', status: 'needsYou', files: count, local, note: `${note}${still}`, activity: undefined })
      await this.moveTo(p, t, s, 'pr')
      await this.note(p, t, s, comment)
      return false
    }
    if (!root) return ready({ mode: 'copy', base: '', dir }, 'The changes are ready in their own copy of the code. Approve them to put them in your code folder.', `Cloth built this ticket. ${plural(count, 'file')} changed, in a copy of ${s.repo} at ${dir}.`)
    await cleanupWorkflow(project, ship.slug).catch(warned('cleaning up after the workers'))
    const base = ship.from ?? 'HEAD'
    const branch = pipe.branch
    if (s.git === 'none' || !branch) return ready({ mode: 'none', base, dir }, 'The changes are ready in their own copy of the code. Approve them to put them in your code folder, uncommitted.', `Cloth built this ticket. ${plural(count, 'file')} changed, uncommitted, in ${dir}.`)
    this.update(t.id, { activity: 'Committing' })
    await gitRun(dir, ['add', '-A'])
    const pushed = (await git(root, ['ls-remote', '--exit-code', '--heads', 'origin', branch])).code === 0
    if (!pushed) await gitRun(dir, ['reset', '--soft', (await gitRun(dir, ['merge-base', base, 'HEAD'])).trim()])
    if ((await gitRun(dir, ['status', '--porcelain'])).trim()) await gitRun(dir, ['commit', '-m', commitMessage(pipe, t)])
    if (s.git === 'commit') {
      await git(root, ['worktree', 'remove', '--force', dir])
      return ready({ mode: 'commit', base, branch }, `Committed to the local branch ${branch}. Nothing was pushed. Approve the changes to put them in your code folder, or merge the branch yourself.`, `Cloth built this ticket and committed it to the local branch ${branch}.`)
    }
    if (signal.aborted) return false
    this.update(t.id, { activity: 'Pushing the branch' })
    await gitRun(dir, ['push', '-u', 'origin', branch])
    this.update(t.id, { activity: 'Opening the pull request' })
    const files = (await gitRun(dir, ['diff', '--name-only', `${base}...HEAD`])).split('\n').map((f) => f.trim()).filter(Boolean)
    const body = prBody(t, pipe, files, this.docs(t.id).diagram, open)
    let url = ''
    try {
      url = (await exec('gh', ['pr', 'view', branch, '--json', 'url', '-q', '.url'], dir)).trim()
      await exec('gh', ['pr', 'edit', branch, '--title', prTitle(t), '--body', body], dir).catch((err) => this.ctx.log('boards', `couldn't update the PR for ${t.key}: ${errorMessage(err)}`))
    } catch {
      url = (await exec('gh', ['pr', 'create', '--base', base, '--head', branch, '--title', prTitle(t), '--body', body], dir)).trim().split('\n').pop() ?? ''
    }
    const number = Number(/\/pull\/(\d+)/.exec(url)?.[1] ?? 0)
    if (!number) throw new Error(`GitHub didn't return a pull request link (${url || 'nothing'})`)
    await this.note(p, t, s, `Cloth opened a pull request: ${url}`)
    this.update(t.id, { stage: 'pr', status: 'running', files: count, pr: { number, url, checks: 'pending', merging: false, feedbackAt: Date.now() }, activity: undefined })
    await this.moveTo(p, t, s, 'pr')
    await git(root, ['worktree', 'remove', '--force', dir])
    if (s.autoMerge && !open.length) await this.tryAutoMerge(p, t, root, base, branch, signal)
    else this.update(t.id, { status: 'needsYou', note: `Waiting for you to review and merge.${still}` })
    return false
  }

  private ticketDir(key: string): string {
    return join(this.ctx.dataDir, 'boards', 'worktrees', `${this.storedConn()?.kind ?? 'none'}-${key.toLowerCase()}`)
  }

  private snapshotFile(dir: string): string {
    return `${dir}.snapshot.json`
  }

  private async worktree(root: string, branch: string | null, start: string, key: string): Promise<string> {
    const dir = this.ticketDir(key)
    if (!existsSync(dir)) {
      await mkdir(join(this.ctx.dataDir, 'boards', 'worktrees'), { recursive: true })
      if (!branch) await gitRun(root, ['worktree', 'add', '--detach', dir, start])
      else {
        const exists = (await git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).code === 0
        await gitRun(root, exists ? ['worktree', 'add', dir, branch] : ['worktree', 'add', '-b', branch, dir, start])
      }
    } else if (branch && (await git(dir, ['symbolic-ref', '-q', 'HEAD'])).code !== 0) {
      await gitRun(dir, ['checkout', '-B', branch])
    }
    return dir
  }

  private async installDeps(worktree: string, project: string, key: string, onActivity: (a: string) => void): Promise<string> {
    const dir = installCommand(project) ? project : project !== worktree && installCommand(worktree) ? worktree : null
    const c = dir && installCommand(dir)
    if (!dir || !c) return ''
    if (inGitRepo(dir) && (await git(dir, ['check-ignore', '-q', 'node_modules'])).code !== 0) {
      const exclude = (await gitRun(dir, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'])).trim()
      await mkdir(dirname(exclude), { recursive: true })
      await appendFile(exclude, '\nnode_modules/\n')
    }
    const command = `${c.cmd} ${c.args.join(' ')}`
    onActivity(`Installing dependencies (${command})`)
    try {
      await exec(c.cmd, c.args, dir, 10 * 60_000, true)
      return ''
    } catch (err) {
      this.ctx.log('boards', `${command} failed for ${key}: ${errorMessage(err)}`)
      return `\n\nCloth couldn't install the dependencies (\`${command}\` failed: ${errorMessage(err).slice(0, 300)}). Install them yourself before running anything.`
    }
  }

  private writeScope(workspace: string, s: BoardProjectSettings, saved: ReturnType<AgentService['find']>): ToolScope {
    const commandAllow = s.commands.length ? [...new Set([...s.commands, ...PACKAGE_COMMANDS, ...LOOK_COMMANDS])] : []
    const scope: ToolScope = { collectionIds: [], skillsEnabled: true, webEnabled: false, customTools: false, workspace, fileAccess: 'write', shell: true, commandAllow, permissions: () => 'manual', autoApprove: () => 'edits', codeIntel: false }
    return saved ? { ...agentScope(saved, scope), fileAccess: 'write', shell: true, commandAllow, autoApprove: () => 'edits', codeIntel: false } : scope
  }

  private async checkLogs(checks: FailedCheck[], root: string): Promise<(FailedCheck & { log: string })[]> {
    let budget = 40_000
    const out: (FailedCheck & { log: string })[] = []
    for (const c of checks.slice(0, 8)) {
      const job = /\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(c.url)
      const run = /\/actions\/runs\/(\d+)/.exec(c.url)
      let log = ''
      if (budget > 0 && (job || run)) {
        try {
          const full = await exec('gh', job ? ['run', 'view', '--job', job[2], '--log-failed'] : ['run', 'view', run![1], '--log-failed'], root, 90_000)
          log = cleanLog(full).slice(-Math.min(12_000, budget)).trim()
          budget -= log.length
        } catch (err) {
          log = `(Couldn't fetch the log: ${errorMessage(err)})`
        }
      }
      out.push({ ...c, log })
    }
    return out
  }

  private async fix(p: BoardProject, t: RawTicket, s: BoardProjectSettings, pipe: StoredPipe, signal: AbortSignal): Promise<void> {
    const pr = pipe.pr!
    if (!s.repo || !existsSync(s.repo)) {
      this.update(t.id, { status: 'needsYou', note: 'Pick the code folder for this board in board settings, then fix the checks again.', activity: undefined })
      throw Object.assign(new Error('no repo'), { quiet: true })
    }
    const root = await repoRoot(s.repo)
    if (!root) throw new Error(`${s.repo} isn't a git repository`)
    const branch = pipe.branch ?? `boards/${t.key.toLowerCase()}`
    this.update(t.id, { activity: 'Reading the failing checks' })
    const view = JSON.parse(await exec('gh', ['pr', 'view', String(pr.number), '--json', 'state,headRefOid,statusCheckRollup'], root, 30_000)) as { state: string; headRefOid: string; statusCheckRollup?: RollupCheck[] }
    if (view.state !== 'OPEN') throw new Error(`PR #${pr.number} is ${view.state.toLowerCase()}, so there's nothing to fix`)
    const failed = failedChecks(view.statusCheckRollup ?? [])
    if (!failed.length) {
      this.update(t.id, { fixing: false, status: 'running', note: undefined, activity: undefined, pr: { ...pr, failing: [] } })
      return
    }
    const logs = await this.checkLogs(failed, root)
    this.update(t.id, { pr: { ...pr, failing: failed.map((c) => c.name), fixedSha: view.headRefOid }, activity: 'Setting up the worktree' })
    await gitRun(root, ['fetch', 'origin', branch])
    const dir = await this.worktree(root, branch, `origin/${branch}`, t.key)
    await gitRun(dir, ['merge', '--ff-only', `origin/${branch}`]).catch(() => {
      throw new Error(`The local ${branch} branch has commits GitHub doesn't, so Cloth won't push over it. Sync the branch, then fix the checks again.`)
    })
    const { model, system, saved } = this.model(pipe.agents.implementer)
    const project = join(dir, relative(canonicalPath(root), canonicalPath(s.repo)))
    const deps = await this.installDeps(dir, project, t.key, (a) => this.update(t.id, { activity: a }))
    if (signal.aborted) return
    this.update(t.id, { activity: 'Starting' })
    const res = await this.deps.runtime.run({
      model,
      prompt: `Ticket ${t.key}: ${t.title}\n\nGoal: ${pipe.goal}\n\nRequirements:\n${pipe.requirements.map((r) => `- ${r}`).join('\n')}\n\nPull request: ${pr.url}\n\nFailing checks:\n\n${checksReport(logs)}${pipe.fixLog?.length ? `\n\nEarlier fix attempts that didn't make the checks pass:\n${pipe.fixLog.map((f, i) => `${i + 1}. Thought the cause was: ${f.rootCause}\n   Changed: ${f.fix}`).join('\n')}` : ''}${deps}`,
      systemPrompt: [system, FIXER].filter(Boolean).join('\n\n'),
      scope: this.writeScope(project, s, saved),
      thinking: saved?.thinking ?? undefined,
      maxTurns: 80,
      signal,
      onEvent: (_turn, progress) => progress.current && this.update(t.id, { activity: progress.current.summary || progress.current.tool })
    })
    if (signal.aborted) return
    await gitRun(dir, ['add', '-A'])
    if (!(await gitRun(dir, ['status', '--porcelain'])).trim()) {
      await git(root, ['worktree', 'remove', '--force', dir])
      const why = res.text.trim().split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 400)
      this.update(t.id, { fixing: false, status: 'needsYou', note: `The agent didn't find a change that fixes the checks.${why ? ` ${why}` : ''}`, activity: undefined })
      return
    }
    this.update(t.id, { activity: 'Committing the fix' })
    const found = parseJson<{ rootCause?: unknown; fix?: unknown; commit?: unknown }>(res.text)
    const rootCause = String(found?.rootCause ?? '').trim()
    const header = commitHeader(found?.commit) ?? `fix: make the ${failed.map((c) => c.name).join(', ')} check${failed.length === 1 ? '' : 's'} pass`
    await gitRun(dir, ['commit', '-m', [header, rootCause && `Root cause: ${rootCause}`, String(found?.fix ?? '').trim(), `Refs: ${t.key}`].filter(Boolean).join('\n\n')])
    this.update(t.id, { fixLog: [...(pipe.fixLog ?? []), { rootCause: rootCause || '(not reported)', fix: String(found?.fix ?? '').trim() || header }].slice(-5) })
    this.update(t.id, { activity: 'Pushing the fix' })
    await gitRun(dir, ['push', 'origin', branch])
    await git(root, ['worktree', 'remove', '--force', dir])
    const fixes = (pr.fixes ?? 0) + 1
    await this.note(p, t, s, `Cloth pushed a fix for the failing checks (${failed.map((c) => c.name).join(', ')}) to ${pr.url}.${rootCause ? `\nRoot cause: ${rootCause}` : ''}`)
    const latest = this.pipes()[this.pkey(t.id)]?.pr ?? pr
    this.update(t.id, { fixing: false, status: 'running', note: undefined, activity: undefined, pr: { ...latest, checks: 'pending', failing: [], fixes } })
  }

  private async inlineComments(repo: string, number: number): Promise<GhInlineComment[]> {
    try {
      return JSON.parse(await exec('gh', ['api', `repos/{owner}/{repo}/pulls/${number}/comments?per_page=100`], repo, 30_000)) as GhInlineComment[]
    } catch (err) {
      this.ctx.log('boards', `couldn't read inline comments on PR #${number}: ${errorMessage(err)}`)
      return []
    }
  }

  private async respond(p: BoardProject, t: RawTicket, s: BoardProjectSettings, pipe: StoredPipe, signal: AbortSignal): Promise<void> {
    const pr = pipe.pr!
    if (!s.repo || !existsSync(s.repo)) {
      this.update(t.id, { responding: false, status: 'needsYou', note: 'Pick the code folder for this board in board settings, then answer the comments again.', activity: undefined })
      throw Object.assign(new Error('no repo'), { quiet: true })
    }
    const root = await repoRoot(s.repo)
    if (!root) throw new Error(`${s.repo} isn't a git repository`)
    const branch = pipe.branch ?? `boards/${t.key.toLowerCase()}`
    this.update(t.id, { activity: 'Reading the comments' })
    const view = JSON.parse(await exec('gh', ['pr', 'view', String(pr.number), '--json', 'state,comments,reviews'], root, 30_000)) as GhPrView & { state: string }
    if (view.state !== 'OPEN') throw new Error(`PR #${pr.number} is ${view.state.toLowerCase()}, so there's nothing to answer`)
    const since = pr.feedbackAt ?? 0
    const items = prFeedback(view, await this.inlineComments(root, pr.number))
    const fresh = newSince(items, since)
    const upTo = Math.max(since, ...items.map((f) => f.at))
    if (!fresh.length) {
      this.update(t.id, { responding: false, status: 'running', note: undefined, activity: undefined, pr: { ...pr, feedbackAt: upTo } })
      return
    }
    this.update(t.id, { activity: 'Setting up the worktree' })
    await gitRun(root, ['fetch', 'origin', branch])
    const dir = await this.worktree(root, branch, `origin/${branch}`, t.key)
    await gitRun(dir, ['merge', '--ff-only', `origin/${branch}`]).catch(() => {
      throw new Error(`The local ${branch} branch has commits GitHub doesn't, so Cloth won't push over it. Sync the branch, then answer the comments again.`)
    })
    const { model, system, saved } = this.model(pipe.agents.implementer)
    const project = join(dir, relative(canonicalPath(root), canonicalPath(s.repo)))
    const deps = await this.installDeps(dir, project, t.key, (a) => this.update(t.id, { activity: a }))
    if (signal.aborted) return
    this.update(t.id, { activity: 'Reading the comments' })
    const res = await this.deps.runtime.run({
      model,
      prompt: `Ticket ${t.key}: ${t.title}\n\nGoal: ${pipe.goal}\n\nRequirements:\n${pipe.requirements.map((r) => `- ${r}`).join('\n')}\n\nPull request: ${pr.url}\n\n${feedbackPrompt(items, since)}${deps}`,
      systemPrompt: [system, RESPONDER].filter(Boolean).join('\n\n'),
      scope: this.writeScope(project, s, saved),
      thinking: saved?.thinking ?? undefined,
      maxTurns: 80,
      signal,
      onEvent: (_turn, progress) => progress.current && this.update(t.id, { activity: progress.current.summary || progress.current.tool })
    })
    if (signal.aborted) return
    const found = parseJson<{ replies?: unknown; commit?: unknown }>(res.text)
    const replies = parseReplies(found, fresh)
    await gitRun(dir, ['add', '-A'])
    let pushed: string | null = null
    if ((await gitRun(dir, ['status', '--porcelain'])).trim()) {
      this.update(t.id, { activity: 'Committing the change' })
      const header = commitHeader(found?.commit) ?? 'fix: address review comments'
      const changed = replies.filter((r) => r.action === 'changed').map((r) => `- ${r.reply}`)
      await gitRun(dir, ['commit', '-m', [header, changed.join('\n'), `Refs: ${t.key}`].filter(Boolean).join('\n\n')])
      this.update(t.id, { activity: 'Pushing the change' })
      await gitRun(dir, ['push', 'origin', branch])
      pushed = (await gitRun(dir, ['rev-parse', '--short', 'HEAD'])).trim()
    }
    await git(root, ['worktree', 'remove', '--force', dir])
    if (s.prReplies && (replies.length || pushed)) {
      this.update(t.id, { activity: 'Replying on the pull request' })
      await exec('gh', ['pr', 'comment', String(pr.number), '--body', replyBody(replies, fresh, pushed)], root, 30_000).catch((err) => this.ctx.log('boards', `couldn't reply on PR #${pr.number}: ${errorMessage(err)}`))
    }
    const counts = (a: string) => replies.filter((r) => r.action === a).length
    const summary = `Cloth read ${fresh.length} new comment${fresh.length === 1 ? '' : 's'} on ${pr.url}: ${pushed ? `pushed ${pushed}` : 'no code change'}${counts('answered') ? `, answered ${counts('answered')}` : ''}${counts('no change') ? `, explained ${counts('no change')} it left as is` : ''}.`
    await this.note(p, t, s, s.prReplies ? summary : [summary, ...replies.map((r) => `- ${r.action}: ${r.reply}`)].join('\n'))
    const latest = this.pipes()[this.pkey(t.id)]?.pr ?? pr
    const next = { ...latest, feedbackAt: upTo, responses: (latest.responses ?? 0) + 1, ...(pushed ? { checks: 'pending' as const, failing: [] } : {}) }
    const ask = replies.filter((r) => r.action === 'needs you')
    if (ask.length) this.update(t.id, { responding: false, status: 'needsYou', note: `A reviewer asked something only you can decide: ${ask.map((r) => r.reply).join(' ')}`, activity: undefined, pr: next })
    else if (!replies.length && !pushed) this.update(t.id, { responding: false, status: 'needsYou', note: 'The agent read the new comments but didn\'t say what to do with them. Read them on the pull request.', activity: undefined, pr: next })
    else this.update(t.id, { responding: false, status: 'running', note: undefined, activity: undefined, pr: next })
  }

  private async tryAutoMerge(p: BoardProject, t: RawTicket, root: string, base: string, branch: string, signal: AbortSignal): Promise<void> {
    const pipe = this.pipes()[this.pkey(t.id)]
    if (!pipe?.pr) return
    this.update(t.id, { activity: 'Reviewing the code' })
    const diff = (await gitRun(root, ['diff', `${base}...${branch}`])).slice(0, 60_000)
    const text = await this.ask(pipe.agents.reviewer, CODE_REVIEWER, `Requirements:\n${pipe.requirements.map((r) => `- ${r}`).join('\n')}\n\nDiff:\n${diff}`, signal)
    const out = parseJson<{ verdict?: string; notes?: string }>(text)
    if (out?.verdict !== 'approve') {
      await this.note(p, t, this.settingsFor(p.id), `Cloth code review didn't approve, so it won't merge on its own.\n${out?.notes ?? ''}`)
      this.update(t.id, { status: 'needsYou', note: `Code review didn't approve: ${out?.notes ?? 'no notes'}`, activity: undefined })
      return
    }
    try {
      await exec('gh', ['pr', 'merge', String(pipe.pr.number), '--auto', '--squash'], root)
      this.update(t.id, { pr: { ...pipe.pr, merging: true }, activity: undefined })
    } catch (err) {
      this.update(t.id, { status: 'needsYou', note: `GitHub wouldn't turn on auto-merge: ${errorMessage(err)}`, activity: undefined })
    }
  }

  private async checkPrs(p: BoardProject): Promise<void> {
    const s = this.settingsFor(p.id)
    if (!s.repo || !existsSync(s.repo)) return
    for (const [k, pipe] of Object.entries(this.pipes())) {
      if (pipe.projectId !== p.id || pipe.stage !== 'pr' || !pipe.pr || pipe.status === 'done' || pipe.fixing || pipe.responding) continue
      const id = k.slice(k.indexOf(':') + 1)
      try {
        const v = JSON.parse(await exec('gh', ['pr', 'view', String(pipe.pr.number), '--json', 'state,headRefOid,statusCheckRollup,reviewDecision,comments,reviews'], s.repo, 30_000)) as GhPrView & { state: string; headRefOid?: string; statusCheckRollup?: RollupCheck[]; reviewDecision?: string }
        const cur = this.pipes()[k]
        if (!cur?.pr || cur.fixing || cur.responding || this.running.has(id)) continue
        const roll = v.statusCheckRollup ?? []
        const failed = failedChecks(roll)
        const pending = roll.some((c) => (c.status && c.status !== 'COMPLETED') || c.state === 'PENDING')
        const checks = !roll.length ? 'none' : failed.length ? 'fail' : pending ? 'pending' : 'pass'
        const pr: NonNullable<TicketPipeline['pr']> = { ...cur.pr, checks, failing: failed.map((c) => c.name), review: reviewOf(v.reviewDecision) }
        if (v.state === 'OPEN' && v.headRefOid && cur.pr.confidence?.sha !== v.headRefOid) this.scorePr(id, s.repo, cur.pr.number, v.headRefOid)
        const raw = this.raw.get(p.id)?.find((t) => t.id === id)
        const since = cur.pr.feedbackAt ?? Date.now()
        if (cur.pr.feedbackAt === undefined) pr.feedbackAt = since
        const fresh = v.state === 'OPEN' ? newSince(prFeedback(v, reviewedSince(v, since) ? await this.inlineComments(s.repo, pr.number) : []), since) : []
        if (fresh.length && cur.status !== 'paused' && cur.status !== 'error') {
          const answered = pr.responses ?? 0
          if (answered < s.feedbackRounds) {
            this.update(id, { pr, responding: true, status: 'queued', note: undefined })
            this.enqueue(id)
          } else {
            this.update(id, { pr, status: 'needsYou', note: `New comments on the pull request.${s.feedbackRounds ? ` The agent answered ${answered} round${answered === 1 ? '' : 's'} already;` : ''} Answer comments to have it read them, or reply yourself.` })
          }
          continue
        }
        if (v.state === 'MERGED') {
          this.update(id, { pr, status: 'done', note: undefined })
          if (raw) await this.moveTo(p, raw, s, 'merged')
        } else if (v.state === 'CLOSED') {
          this.update(id, { pr, status: 'needsYou', note: 'The pull request was closed without merging.' })
        } else if (checks === 'fail') {
          const fixes = pr.fixes ?? 0
          if (cur.status === 'paused' || cur.status === 'error') this.update(id, { pr })
          else if (fixes < s.checkFixes && v.headRefOid && v.headRefOid !== pr.fixedSha) {
            this.update(id, { pr, fixing: true, status: 'queued', note: undefined })
            this.enqueue(id)
          } else
            this.update(id, { pr, status: 'needsYou', note: s.checkFixes > 0 && fixes >= s.checkFixes ? `Checks still fail after ${s.checkFixes} fix${s.checkFixes === 1 ? '' : 'es'}. Fix checks to have the agent try again, or fix it yourself.` : 'Checks failed on the pull request.' })
        } else if ((checks === 'pass' || checks === 'none') && cur.status === 'running' && !pr.merging && !s.autoMerge) {
          this.update(id, { pr, status: 'needsYou', note: 'Waiting for you to review and merge.' })
        } else this.update(id, { pr })
      } catch (err) {
        this.ctx.log('boards', `PR #${pipe.pr.number}: ${errorMessage(err)}`)
      }
    }
  }

  private changed(): void {
    this.ctx.emit('boards', { type: 'changed' })
  }
}

