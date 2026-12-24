import { ChatWorktrees } from './agent/chat-worktree'
import { SquadService } from './agent/squads'
import { PLANS_DIR } from './agent/plans'
import { SwatchService } from './swatches/swatches'
import { join } from 'node:path'
import { BUILTIN_SKILLS, seedBuiltinSkills } from './skills/builtin'
import { keepUsedPacksOn, packOfSkill } from './skills/packs'
import { AgentPackService } from './export/agent-pack'
import { packOn, TOOL_PACKS } from '@shared/tool-packs'
import { openDb, Kv } from './core/db'
import { type Ctx, type EventChannel, type Secrets } from './core/context'
import { SentLog } from './core/sent-log'
import { MCP_FILE, SETTINGS_FILE, SettingsService } from './core/settings'
import { ProviderService } from './providers/providers'
import { RagService } from './rag/rag'
import { ExamplesService } from './rag/examples'
import { SkillService } from './skills/skills'
import { SkillRegistry } from './skills/registry'
import { AgentRuntime } from './agent/runtime'
import { ChatService } from './agent/chat'
import { MemoryStore, SessionSearchIndex } from './agent/memory-store'
import { buildHubAdmin } from './agent/admin'
import { ProjectService } from './agent/projects'
import { AgentService } from './agent/agents'
import { SkillInsights } from './skills/insights'
import { DesignService } from './design/designs'
import { ContainerService, type DockerRun } from './agent/containers'
import { runtimeCli } from './agent/runtime-cli'
import { PortService, dockerSpawn, type DockerSpawn } from './agent/ports'
import { PanelService } from './panel/panel'
import { McpClientService } from './mcp/client'
import { TerminalService, type PtySpawn } from './panel/terminals'
import { ApprovalService, CheckpointStore } from './agent/workspace'
import { BackgroundShells } from './agent/shell'
import { LspManager } from './agent/lsp'
import { globalRulesDir } from './agent/rules'
import { seedBuiltinRules } from './agent/builtin-rules'
import { moveRules, moveSkills } from './core/move-to-config'
import { AGENTS_DIR } from './agent/agent-files'
import { BUILTIN_NAMES } from './agent/tools'
import { CustomToolService } from './tools/custom'
import { WebService } from './web/web'
import { WorkflowService } from './workflows/workflows'
import { McpHost } from './mcp/server'
import { DashboardService } from './dashboard'
import type { ModelRef } from '@shared/types'
import { AgentCheckService } from './agent-check'
import { EvalService } from './evals'
import { prepareLocalModel } from './run/prepare'
import { ImageService } from './images'
import { RemoteHost } from './remote/server'
import { FlowExporter, type ExportToolchain } from './export/exporter'
import { existsSync, mkdirSync } from 'node:fs'
import { RunService, type RunDeps } from './run/run'
import { LemonadeService, type LemonadeDeps } from './run/lemonade'
import { UpdateService, type UpdateDeps } from './updates'
import { BoardService } from './boards/boards'
import { DependencyService } from './deps'
import { setOpenSpecHomes } from './agent/openspec'

export interface Services {
  ctx: Ctx
  sent: SentLog
  swatches: SwatchService
  settings: SettingsService
  providers: ProviderService
  rag: RagService
  examples: ExamplesService
  skills: SkillService
  skillInsights: SkillInsights
  registry: SkillRegistry
  web: WebService
  custom: CustomToolService
  runtime: AgentRuntime
  memories: MemoryStore
  sessionSearch: SessionSearchIndex
  background: BackgroundShells
  chat: ChatService
  worktrees: ChatWorktrees
  squads: SquadService
  agents: AgentService
  agentPacks: AgentPackService
  projects: ProjectService
  containers: ContainerService
  ports: PortService
  mcpClients: McpClientService
  panel: PanelService
  designs: DesignService
  workflows: WorkflowService
  mcp: McpHost
  dashboard: DashboardService
  evals: EvalService
  agentCheck: AgentCheckService
  lsp: LspManager
  images: ImageService
  remote: RemoteHost
  exporter: FlowExporter
  runs: RunService
  lemonade: LemonadeService
  updates: UpdateService
  approvals: ApprovalService
  boards: BoardService
  deps: DependencyService
}

export function createServices(opts: {
  dataDir: string
  configDir?: string
  skillsDir?: string
  watchConfig?: boolean
  secrets: Secrets
  emit?: (channel: EventChannel, payload: unknown) => void
  dbFile?: string
  sidecarsDir?: string
  examplesDir?: string
  exportToolchain?: Partial<ExportToolchain>
  docker?: DockerRun
  dockerSpawn?: DockerSpawn
  run?: Partial<RunDeps>
  lemonade?: Partial<LemonadeDeps>
  pty?: PtySpawn
  convertFlows?: boolean
  updates?: Partial<UpdateDeps>
  openUrl?: (url: string) => void
}): Services {
  const db = openDb(opts.dbFile ?? join(opts.dataDir, 'cloth.db'))
  const ctx: Ctx = {
    db,
    kv: new Kv(db),
    dataDir: opts.dataDir,
    configDir: opts.configDir ?? join(opts.dataDir, 'config'),
    skillsDir: opts.skillsDir ?? join(opts.dataDir, 'skills'),
    sidecarsDir: opts.sidecarsDir ?? join(opts.dataDir, 'sidecars'),
    examplesDir: opts.examplesDir ?? join(opts.dataDir, 'examples'),
    secrets: opts.secrets,
    emit: opts.emit ?? (() => {}),
    log: (scope, ...args) => console.log(`[${scope}]`, ...args)
  }
  setOpenSpecHomes([join(ctx.sidecarsDir, 'openspec')])
  const settings = new SettingsService(ctx)
  const sent = new SentLog(ctx, settings)
  ctx.sent = sent
  const providers = new ProviderService(ctx)
  providers.setOpenUrl(opts.openUrl)
  const runs = new RunService(ctx, providers, opts.run)
  const lemonade = new LemonadeService(ctx, providers, opts.lemonade)
  runs.imageRegistrar = (def) => lemonade.registerImageModel(def)
  runs.localGgufRegistrar = (def) => lemonade.registerLocalGguf(def)
  lemonade.onReady = () => {
    void runs.migrateStandardRunnersToLemonade().catch((err) => ctx.log('lemonade', `runner migration skipped: ${err instanceof Error ? err.message : String(err)}`))
  }
  const web = new WebService(ctx, settings)
  const rag = new RagService(
    ctx,
    providers,
    settings,
    () => (web.obscura.path() ? (url, signal) => web.obscura.renderHtml(url, signal) : null),
    () => runs.rerankEndpoint() ?? lemonade.rerankEndpoint()
  )
  const examples = new ExamplesService(ctx, rag, settings)
  const skills = new SkillService(ctx, providers)
  const skillInsights = new SkillInsights(ctx, skills, providers)
  const registry = new SkillRegistry(ctx, skills, undefined, () => settings.get().webCaCertPath)
  const custom = new CustomToolService(ctx, providers, settings, () => BUILTIN_NAMES)
  const approvals = new ApprovalService((e) => ctx.emit('chat', e))
  sent.approvals = approvals
  const checkpoints = new CheckpointStore(join(opts.dataDir, 'checkpoints'))
  const lsp = new LspManager(() => settings.get().languages ?? [], join(opts.dataDir, 'lsp'))
  const rulesDir = globalRulesDir(ctx.configDir)
  moveRules(join(opts.dataDir, 'rules'), rulesDir)
  const movedSkills = moveSkills(join(opts.dataDir, 'skills'), ctx.skillsDir, (from, to) => db.prepare('UPDATE skill_runs SET skill_name = ? WHERE skill_name = ?').run(to, from))
  if (movedSkills.moved.length) ctx.log('skills', `Moved ${movedSkills.moved.length} skill${movedSkills.moved.length === 1 ? '' : 's'} to ${ctx.skillsDir}`)
  mkdirSync(rulesDir, { recursive: true })
  const images = new ImageService(ctx, providers, settings)
  const mcpClients = new McpClientService(ctx, settings, approvals, opts.openUrl)
  const agents = new AgentService(ctx, providers, settings)
  if (opts.watchConfig)
    settings.files.watch(
      (name) => {
        if (name === SETTINGS_FILE || name === MCP_FILE) settings.reload()
        else if (name.startsWith(`${AGENTS_DIR}/`)) agents.reload()
      },
      [AGENTS_DIR]
    )
  const swatches = new SwatchService(ctx, settings)
  const background = new BackgroundShells()
  const memories = new MemoryStore(ctx)
  const sessionSearch = new SessionSearchIndex(ctx)
  const runtime = new AgentRuntime(providers, rag, skills, web, custom, { dataDir: opts.dataDir, approvals, checkpoints, lsp, rulesDir, plansDir: join(ctx.configDir, PLANS_DIR), formattersDir: join(opts.dataDir, 'formatters'), images, settings, mcp: mcpClients, agents, swatches, background, memories, sessionSearch })
  const designs = new DesignService(ctx, providers)
  const projects: ProjectService = new ProjectService(ctx, () => chat, designs, () => settings.get().defaultDesignId)
  const cli = runtimeCli(() => settings.get().containerRuntime ?? 'auto')
  const containers = new ContainerService(ctx, opts.docker ?? cli.run)
  containers.cliBin = () => (opts.docker ? 'docker' : cli.current().bin)
  const ports = new PortService(ctx, opts.docker ?? cli.run, opts.dockerSpawn ?? dockerSpawn(() => cli.current().bin))
  if (!opts.docker || opts.dockerSpawn) containers.watcher = ports
  const chat = new ChatService(ctx, runtime, settings, skills, providers.usage, approvals, checkpoints, projects, containers, agents)
  const terminals = new TerminalService(ctx, containers, opts.pty)
  swatches.designFor = (sessionId) => {
    let projectId: string | null = null
    try {
      projectId = sessionId ? chat.get(sessionId).projectId : null
    } catch {
      return null
    }
    const design = designs.find(projects.find(projectId)?.designId)
    if (!design) return null
    const files = designs.files(design.id)
    return { name: design.name, css: `${files['tokens.css'] ?? ''}
${files['components.css'] ?? ''}` }
  }
  background.showIn(terminals)
  runtime.attachTerminals(terminals)
  const panel = new PanelService(chat, providers, terminals, containers, ctx.emit)
  const workflows = new WorkflowService(ctx, { providers, rag, skills, runtime, settings, web, custom, agents, containers })
  runtime.attachHub(buildHubAdmin({ chat, projects, agents, workflows, settings, providers }))
  const boards = new BoardService(ctx, { runtime, agents, settings, projects })
  const mcp = new McpHost(ctx, settings, { rag, skills, web, custom, usage: providers.usage, agents, workflows, boards, runs, lemonade, swatches })
  const remote = new RemoteHost(ctx, settings)
  const tc = opts.exportToolchain ?? {}
  const exporter = new FlowExporter(
    ctx,
    { workflows, custom, skills, rag },
    {
      runnerDir: tc.runnerDir ?? (() => null),
      nsisDir: tc.nsisDir ?? (() => null),
      obscuraDir: tc.obscuraDir ?? (() => (existsSync(join(ctx.sidecarsDir, 'obscura')) ? join(ctx.sidecarsDir, 'obscura') : null)),
      iconPng: tc.iconPng ?? (async () => null),
      defaultOutputDir: tc.defaultOutputDir,
      clothVersion: tc.clothVersion ?? '0.0.0'
    }
  )

  settings.onChange((next, prev) => {
    if (next.mcpEnabled !== prev.mcpEnabled || next.mcpPort !== prev.mcpPort) void mcp.restart()
    if (next.remoteEnabled !== prev.remoteEnabled || next.remotePort !== prev.remotePort) void remote.restart()
    if (next.swatchNetwork !== prev.swatchNetwork || next.swatchPort !== prev.swatchPort) void swatches.restart()
    if (next.chatTheme !== prev.chatTheme || next.chatThemes !== prev.chatThemes || next.chatThemeStrength !== prev.chatThemeStrength) ctx.emit('themes', { type: 'changed' })
    if (next.webEngine !== prev.webEngine || next.searxngUrl !== prev.searxngUrl || next.obscuraPath !== prev.obscuraPath || next.webCaCertPath !== prev.webCaCertPath) {
      void web.searxng.stop()
      web.warm()
      ctx.emit('web', { type: 'status' })
    }
  })

  workflows.reportChat = (wf) => chat.automationChat(wf.id, projects.automationProject().id, true)?.id ?? null
  workflows.deliver = async (wf, report) => {
    const a = wf.automation
    const container = a?.commands?.mode === 'container' ? { image: a.commands.image, network: a.commands.network } : null
    const projectId = projects.automationProject().id
    const reuse = container ? chat.automationChatById(report.id) : chat.automationChat(wf.id, projectId, false)
    if (reuse) return chat.appendTranscript(reuse.id, report.messages, container).id
    return chat.fromTranscript({ id: report.id, title: report.title, workspace: wf.workspace, agentId: a?.agentId ?? null, messages: report.messages, container, projectId, origin: { kind: 'automation', workflowId: wf.id } }).id
  }

  const toManual = chat.migrateAutoToManual()
  if (toManual) ctx.log('permissions', `Moved ${toManual} chat${toManual === 1 ? '' : 's'} from Auto to Manual`)

  settings.sealAtRest()
  settings.raiseSubagentSteps()
  const keptOn = keepUsedPacksOn(ctx, settings, agents.list().flatMap((a) => a.skillsAlways))
  if (keptOn.length) ctx.log('skills', `Kept on because they were used before: ${keptOn.join(', ')}`)
  skills.hidePacks((name) => {
    const id = packOfSkill(name)
    return id && !packOn(settings.get(), id) ? (TOOL_PACKS.find((p) => p.id === id)?.title ?? id) : null
  })
  providers.sealAtRest()

  if (process.env.CLOTH_BUILTIN_SKILLS !== 'off')
    void seedBuiltinSkills(skills, ctx.kv, BUILTIN_SKILLS)
    .then((added) => added.length && ctx.log('skills', `Added built-in skill${added.length === 1 ? '' : 's'}: ${added.join(', ')}`))
    .catch((err) => ctx.log('skills', 'could not add built-in skills', err))

  if (process.env.CLOTH_BUILTIN_RULES !== 'off')
    void seedBuiltinRules(rulesDir, ctx.kv)
      .then((added) => added.length && ctx.log('rules', `Added ${added.length} built-in rule${added.length === 1 ? '' : 's'}`))
      .catch((err) => ctx.log('rules', 'could not add built-in rules', err))

  const moved = projects.migrateAutomationChats(workflows.reportedChatIds())
  if (moved) ctx.log('automation', `Filed ${moved} automation chat${moved === 1 ? '' : 's'} under the Automation project`)

  if (opts.convertFlows !== false) {
    const converted = workflows.convertFlows()
    if (converted.length) ctx.log('automation', `Converted ${converted.length} flow${converted.length === 1 ? '' : 's'} into automations`)
  }

  const squads = new SquadService(ctx, agents)
  const agentPacks = new AgentPackService({ agents, skills, workflows, version: opts.updates?.version ?? '' })
  const dashboard = new DashboardService(ctx, { usage: providers.usage, providers, rag, skills, custom, workflows, chat })
  const prepare = (ref: ModelRef, signal?: AbortSignal) => prepareLocalModel({ runs, lemonade }, ref, signal)
  const agentCheck = new AgentCheckService(ctx, { complete: (ref, input) => providers.usage.run({ source: 'other' }, () => providers.complete(ref, input)), prepare })
  const evals = new EvalService(ctx, providers, { agentCheck, prepare })

  const updates = new UpdateService(ctx, { version: opts.updates?.version ?? '0.0.0', updater: opts.updates?.updater ?? null, channelFile: opts.updates?.channelFile, fetch: opts.updates?.fetch ?? ((...a) => fetch(...a)) })
  const worktrees = new ChatWorktrees(ctx, chat)
  runtime.attachWorktrees({ offered: (id) => worktrees.offered(id), start: (id) => worktrees.isolate(id) })
  return { ctx, sent, settings, providers, rag, examples, skills, skillInsights, registry, web, custom, runtime, memories, sessionSearch, background, chat, worktrees, squads, agents, agentPacks, projects, containers, ports, panel, mcpClients, designs, workflows, mcp, dashboard, evals, agentCheck, lsp, images, remote, swatches, exporter, runs, lemonade, approvals, updates, boards, deps: new DependencyService(ctx, () => cli.resolve()) }
}
