import { ChatWorktrees } from './agent/chat-worktree'
import { SquadService } from './agent/squads'
import { PLANS_DIR } from './agent/plans'
import { SwatchService } from './swatches/swatches'
import { join } from 'node:path'
import { BUILTIN_SKILLS, seedBuiltinSkills } from './skills/builtin'
import { openDb, Kv } from './core/db'
import { type Ctx, type EventChannel, type Secrets } from './core/context'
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
import { EvalService } from './evals'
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
  /** Commands chats started with run_in_background. */
  background: BackgroundShells
  chat: ChatService
  /** Chats working in their own git worktree. */
  worktrees: ChatWorktrees
  squads: SquadService
  agents: AgentService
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
  /** The user's config folder (~/.cloth); default <dataDir>/config, so tests never touch the real one. */
  configDir?: string
  /** The skills folder (~/.agents/skills); default <dataDir>/skills. */
  skillsDir?: string
  /** Pick up hand edits to the config folder as they happen (the app; tests read the files when asked). */
  watchConfig?: boolean
  secrets: Secrets
  emit?: (channel: EventChannel, payload: unknown) => void
  dbFile?: string
  /** Where bundled sidecars live (resources/ in a packaged build, ./sidecars in dev). */
  sidecarsDir?: string
  examplesDir?: string
  /** Flow app export: runner template, NSIS and icon locations (defaults: nothing available). */
  exportToolchain?: Partial<ExportToolchain>
  /** How the docker CLI is run (tests pass a stand-in). */
  docker?: DockerRun
  /** How `docker exec -i` streams are started for port forwarding (tests pass a stand-in). */
  dockerSpawn?: DockerSpawn
  /** How local model runners spawn, fetch and probe (tests pass stand-ins). */
  run?: Partial<RunDeps>
  /** How Lemonade Server spawns, fetches and probes (tests pass stand-ins). */
  lemonade?: Partial<LemonadeDeps>
  /** How the side panel's terminals start their shells (tests pass a stand-in). */
  pty?: PtySpawn
  /** Turn leftover graph flows into automations at startup (default true; an exported app's runner keeps its graph). */
  convertFlows?: boolean
  /** Self-update from GitHub releases (default: none, which can't update). */
  updates?: Partial<UpdateDeps>
  /** Opens a web page in the system browser (MCP sign-ins). */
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
  // OpenSpec mode runs the CLI Cloth ships (sidecars/openspec) on Electron's own Node.
  setOpenSpecHomes([join(ctx.sidecarsDir, 'openspec')])
  const settings = new SettingsService(ctx)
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
  const checkpoints = new CheckpointStore(join(opts.dataDir, 'checkpoints'))
  const lsp = new LspManager(() => settings.get().languages ?? [], join(opts.dataDir, 'lsp'))
  const rulesDir = globalRulesDir(ctx.configDir)
  // Rules and skills an older Cloth kept in its data folder move to the config folder and the shared skills folder, once.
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
  const runtime = new AgentRuntime(providers, rag, skills, web, custom, { approvals, checkpoints, lsp, rulesDir, plansDir: join(ctx.configDir, PLANS_DIR), formattersDir: join(opts.dataDir, 'formatters'), images, settings, mcp: mcpClients, agents, swatches, background, memories, sessionSearch })
  const designs = new DesignService(ctx, providers)
  const projects: ProjectService = new ProjectService(ctx, () => chat, designs, () => settings.get().defaultDesignId)
  // Docker Desktop or Rancher Desktop (docker or nerdctl), as Settings › Dependencies picks; tests pass a stand-in.
  const cli = runtimeCli(() => settings.get().containerRuntime ?? 'auto')
  const containers = new ContainerService(ctx, opts.docker ?? cli.run)
  containers.cliBin = () => (opts.docker ? 'docker' : cli.current().bin)
  const ports = new PortService(ctx, opts.docker ?? cli.run, opts.dockerSpawn ?? dockerSpawn(() => cli.current().bin))
  // A stand-in docker without a stand-in spawn (tests): no port forwarding.
  if (!opts.docker || opts.dockerSpawn) containers.watcher = ports
  const chat = new ChatService(ctx, runtime, settings, skills, providers.usage, approvals, checkpoints, projects, containers, agents)
  const terminals = new TerminalService(ctx, containers, opts.pty)
  // A chat's mockups use its project's design system: its tokens and component styles go into every board.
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
  // Background commands (run_in_background) show as tabs in their chat's Terminals panel.
  background.showIn(terminals)
  runtime.attachTerminals(terminals)
  const panel = new PanelService(chat, providers, terminals, containers, ctx.emit)
  const workflows = new WorkflowService(ctx, { providers, rag, skills, runtime, settings, web, custom, agents, containers })
  // The chat agent's hub tools (session_read, agent_create, …) act on the app through these.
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

  // An automation that reports in a chat gets one you can reply to: its run, then what it reported. Later runs add to the same chat.
  // Every such chat is filed under the Automation project; the automation's folder stays its workspace.
  // A container automation runs in its earlier chat's copy and container, so its changes and that chat stay one.
  workflows.reportChat = (wf) => chat.automationChat(wf.id, projects.automationProject().id, true)?.id ?? null
  workflows.deliver = async (wf, report) => {
    const a = wf.automation
    const container = a?.commands?.mode === 'container' ? { image: a.commands.image, network: a.commands.network } : null
    const projectId = projects.automationProject().id
    // One chat per automation: later runs add to it. A container run already worked in its chat's copy (report.id).
    const reuse = container ? chat.automationChatById(report.id) : chat.automationChat(wf.id, projectId, false)
    if (reuse) return chat.appendTranscript(reuse.id, report.messages, container).id
    return chat.fromTranscript({ id: report.id, title: report.title, workspace: wf.workspace, agentId: a?.agentId ?? null, messages: report.messages, container, projectId, origin: { kind: 'automation', workflowId: wf.id } }).id
  }

  // Auto now never asks: chats (and defaults) saved as Auto move to Manual, which asks before risky actions as Auto did. Once.
  const toManual = chat.migrateAutoToManual()
  if (toManual) ctx.log('permissions', `Moved ${toManual} chat${toManual === 1 ? '' : 's'} from Auto to Manual`)

  // MCP server tokens saved before they were encrypted get encrypted now.
  settings.sealAtRest()
  settings.raiseSubagentSteps()
  providers.sealAtRest()

  // Skills Cloth ships with, each added once. CLOTH_BUILTIN_SKILLS=off leaves
  // them out, for tests that count skills.
  if (process.env.CLOTH_BUILTIN_SKILLS !== 'off')
    void seedBuiltinSkills(skills, ctx.kv, BUILTIN_SKILLS)
    .then((added) => added.length && ctx.log('skills', `Added built-in skill${added.length === 1 ? '' : 's'}: ${added.join(', ')}`))
    .catch((err) => ctx.log('skills', 'could not add built-in skills', err))

  // Rule checks Cloth ships with, each added to the global rules folder once. CLOTH_BUILTIN_RULES=off
  // leaves them out, for tests that count rules or violations.
  if (process.env.CLOTH_BUILTIN_RULES !== 'off')
    void seedBuiltinRules(rulesDir, ctx.kv)
      .then((added) => added.length && ctx.log('rules', `Added ${added.length} built-in rule${added.length === 1 ? '' : 's'}`))
      .catch((err) => ctx.log('rules', 'could not add built-in rules', err))

  // Chats automations made before the Automation project existed move into it, once.
  const moved = projects.migrateAutomationChats(workflows.reportedChatIds())
  if (moved) ctx.log('automation', `Filed ${moved} automation chat${moved === 1 ? '' : 's'} under the Automation project`)

  // Only automations remain: any graph flow left over becomes one (backed up first). Idempotent, so every startup.
  if (opts.convertFlows !== false) {
    const converted = workflows.convertFlows()
    if (converted.length) ctx.log('automation', `Converted ${converted.length} flow${converted.length === 1 ? '' : 's'} into automations`)
  }

  const squads = new SquadService(ctx, agents)
  const dashboard = new DashboardService(ctx, { usage: providers.usage, providers, rag, skills, custom, workflows, chat })
  const evals = new EvalService(ctx, providers)

  const updates = new UpdateService(ctx, { version: opts.updates?.version ?? '0.0.0', updater: opts.updates?.updater ?? null, channelFile: opts.updates?.channelFile, fetch: opts.updates?.fetch ?? ((...a) => fetch(...a)) })
  const worktrees = new ChatWorktrees(ctx, chat)
  // A chat stays in its folder; its agent moves it into a worktree only when the branch already has other changes waiting.
  runtime.attachWorktrees({ offered: (id) => worktrees.offered(id), start: (id) => worktrees.isolate(id) })
  return { ctx, settings, providers, rag, examples, skills, skillInsights, registry, web, custom, runtime, memories, sessionSearch, background, chat, worktrees, squads, agents, projects, containers, ports, panel, mcpClients, designs, workflows, mcp, dashboard, evals, lsp, images, remote, swatches, exporter, runs, lemonade, approvals, updates, boards, deps: new DependencyService(ctx, () => cli.resolve()) }
}
