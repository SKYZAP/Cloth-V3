import type { AgentLook } from './agent-look'
import type { DesignDraft, DesignInput, DesignSystem } from './design'
import type {
  CertificateInfo,
  NetworkCheck,
  NudgeInput,
  PendingNudge,
  AppInfo,
  BuiltinToolInfo,
  CustomTool,
  CustomToolInput,
  ToolRunResult,
  WebSearchResult,
  WebStatus,
  WebEngine,
  ChatSession,
  ChatAttachment,
  GitCommit,
  GitStatus,
  TerminalInfo,
  WorkspaceEntry,
  WorkspaceFile,
  WorkspaceRoot,
  Project,
  ContainerChanges,
  ContainerPort,
  ContainerStatus,
  ProjectInput,
  GeneratedImage,
  ImageSize,
  ChatSetup,
  ThinkingLevel,
  Agent,
  AgentInput,
  ContextUsage,
  ApprovalDecision,
  PendingApproval,
  PendingQuestion,
  DashboardStats,
  UsageRange,
  Collection,
  IngestUrlInput,
  McpStatus,
  ModelInfo,
  ModelRef,
  Provider,
  ProviderInput,
  ProviderPreset,
  ProviderTestResult,
  RagDocument,
  RagAskResult,
  RegistryPreview,
  RegistrySkill,
  RagSearchInput,
  RagSearchResult,
  Settings,
  Skill,
  SkillInput,
  UiMessage,
  Workflow,
  WorkflowRun,
  RemoteStatus,
  RemotePairing,
  RemoteDirEntry
} from './types'

export interface ExternalSkillInfo {
  name: string
  description: string
  dir: string
  source: string
  imported: boolean
}

export type SessionPatch = Partial<Omit<ChatSession, 'id' | 'createdAt' | 'updatedAt'>>

export interface ClothApi {
  app: {
    info(): Promise<AppInfo>
    pickPaths(opts: { directory?: boolean; multiple?: boolean; title?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string[]>
    pickAttachments(): Promise<ChatAttachment[]>
    certificateInfo(path: string): Promise<CertificateInfo>
    openPath(path: string): Promise<void>
    showInFolder(path: string): Promise<void>
    openExternal(url: string): Promise<void>
    openPrivacySettings(kind: 'screen' | 'accessibility'): Promise<void>
    reset(opts: { keepModels: boolean }): Promise<void>
  }
  settings: {
    get(): Promise<Settings>
    update(patch: Partial<Settings>): Promise<Settings>
  }
  backup: {
    status(): Promise<import('./types').BackupStatus>
    backUp(): Promise<import('./types').BackupStatus>
    createMoveFile(password: string): Promise<{ path: string; leftOut: string[] } | null>
    pick(): Promise<{ path: string; locked: boolean } | null>
    check(path: string, password?: string): Promise<{ id: string; preview: import('./types').BackupPreview }>
    cancel(id: string): Promise<void>
    restore(id: string): Promise<void>
    undo(): Promise<void>
  }
  privacy: {
    list(filter: import('./types').SentFilter): Promise<import('./types').SentEntry[]>
    summary(): Promise<import('./types').SentSummary>
    clear(): Promise<void>
    save(): Promise<string | null>
  }
  network: {
    check(): Promise<NetworkCheck>
    useSystemCertificate(fingerprint: string): Promise<Settings>
  }
  providers: {
    presets(): Promise<ProviderPreset[]>
    list(): Promise<Provider[]>
    create(input: ProviderInput): Promise<Provider>
    update(id: string, input: Partial<ProviderInput>): Promise<Provider>
    remove(id: string): Promise<void>
    test(id: string): Promise<ProviderTestResult>
    check(input: ProviderInput & { id?: string }): Promise<ProviderTestResult>
    refreshModels(id: string): Promise<Provider>
    setModels(id: string, models: ModelInfo[]): Promise<Provider>
    ping(ref: ModelRef): Promise<{ ok: boolean; text: string; latencyMs: number }>
    detect(): Promise<import('./types').DetectedProvider[]>
    oauthProviders(): Promise<import('./types').OAuthProviderInfo[]>
    loginOAuth(providerId: string): Promise<Provider>
    submitOAuthInput(promptId: string, value: string): Promise<void>
    cancelOAuth(providerId: string): Promise<void>
    logoutOAuth(providerId: string): Promise<void>
  }
  lemonade: {
    status(): Promise<import('./types').LemonadeStatus>
    refreshStatus(): Promise<import('./types').LemonadeStatus>
    config(): Promise<import('./types').LemonadeConfig>
    configure(patch: Partial<import('./types').LemonadeConfig>): Promise<import('./types').LemonadeConfig>
    install(): Promise<import('./types').LemonadeStatus>
    installInfo(): Promise<{ version: string; bytes: number }>
    cancelInstall(): Promise<void>
    start(): Promise<import('./types').LemonadeStatus>
    stop(): Promise<import('./types').LemonadeStatus>
    logs(): Promise<string[]>
    systemInfo(): Promise<import('./types').LemonadeSystemInfo>
    models(showAll?: boolean): Promise<import('./types').LemonadeModel[]>
    pull(input: import('./types').LemonadePullInput): Promise<void>
    addImageModel(input: { repo: string; file: string }): Promise<string>
    addHubModel(input: {
      repo: string
      quant?: string
      file?: string
      projector?: string | null
      name?: string
      reasoning?: boolean
      embedding?: boolean
      reranking?: boolean
      recipeOptions?: Record<string, string | number>
    }): Promise<string>
    registerLocalGguf(input: {
      path: string
      mmprojPath?: string | null
      name?: string
      reasoning?: boolean
      embedding?: boolean
      reranking?: boolean
      recipeOptions?: Record<string, string | number>
    }): Promise<string>
    cancelPull(modelName: string): Promise<void>
    load(input: import('./types').LemonadeLoadInput): Promise<import('./types').LemonadeStatus>
    unload(modelName?: string): Promise<import('./types').LemonadeStatus>
    deleteModel(modelName: string): Promise<void>
  }
  rag: {
    collections(): Promise<Collection[]>
    createCollection(input: { name: string; description?: string; embedding?: ModelRef | null }): Promise<Collection>
    updateCollection(id: string, patch: { name?: string; description?: string; embedding?: ModelRef | null }): Promise<Collection>
    deleteCollection(id: string): Promise<void>
    documents(collectionId: string): Promise<RagDocument[]>
    chunks(docId: string): Promise<{ id: string; ord: number; headingPath: string; text: string; embedded: boolean }[]>
    deleteDocument(docId: string): Promise<void>
    reindexDocument(docId: string): Promise<RagDocument>
    ingestPaths(collectionId: string, paths: string[]): Promise<{ queued: number }>
    ingestUrl(input: IngestUrlInput): Promise<{ queued: number }>
    ingestText(collectionId: string, title: string, text: string): Promise<RagDocument>
    embedMissing(collectionId: string): Promise<number>
    syncSource(collectionId: string, source: string): Promise<{ removed: number; queued: number }>
    search(input: RagSearchInput): Promise<RagSearchResult>
    ask(input: RagSearchInput): Promise<RagAskResult>
    freshness(collectionId: string): Promise<import('./types').CollectionFreshness>
    updateChanged(collectionId: string): Promise<{ removed: number; queued: number }>
    turnOnMeaning(ref: ModelRef): Promise<{ collections: number }>
    loadExamples(): Promise<Collection | null>
  }
  tools: {
    builtins(): Promise<BuiltinToolInfo[]>
    list(): Promise<CustomTool[]>
    create(input: CustomToolInput): Promise<CustomTool>
    update(id: string, input: CustomToolInput): Promise<CustomTool>
    setEnabled(id: string, enabled: boolean): Promise<CustomTool>
    approve(id: string, seen: number): Promise<CustomTool>
    remove(id: string): Promise<void>
    test(tool: Pick<CustomTool, 'kind' | 'config' | 'params'>, args: Record<string, unknown>): Promise<ToolRunResult>
    draft(description: string): Promise<CustomToolInput>
    usedBy(): Promise<Record<string, string[]>>
  }
  web: {
    status(): Promise<WebStatus>
    search(query: string, opts?: { k?: number; engine?: WebEngine }): Promise<WebSearchResult>
    startSearxng(): Promise<WebStatus>
    stopSearxng(): Promise<WebStatus>
  }
  skills: {
    list(): Promise<Skill[]>
    get(name: string): Promise<Skill>
    create(input: SkillInput): Promise<Skill>
    update(name: string, input: SkillInput): Promise<Skill>
    remove(name: string): Promise<void>
    readFile(name: string, path: string): Promise<string>
    writeFile(name: string, path: string, content: string): Promise<void>
    generate(input: { request: string; model: ModelRef; name?: string }): Promise<Skill>
    discover(extra?: string[]): Promise<ExternalSkillInfo[]>
    importFrom(path: string, overwrite?: boolean): Promise<string[]>
    exportTo(name: string, targetRoot: string): Promise<string>
    knownSources(): Promise<string[]>
    registrySearch(query: string): Promise<RegistrySkill[]>
    registryPreview(id: string): Promise<RegistryPreview>
    registryInstall(id: string, overwrite?: boolean): Promise<string>
    registryCheckUpdate(name: string): Promise<{ updateAvailable: boolean; current: string | null; latest: string | null }>
    registryUpdateDiff(name: string): Promise<import('./types').SkillUpdateFile[]>
    registryStatus(name: string): Promise<import('./types').SkillRegistryStatus>
    registryAudits(name: string, refresh?: boolean): Promise<import('./types').SkillAudits | null>
    registryLinkCandidates(name: string): Promise<import('./types').SkillLinkCandidate[]>
    registryLink(name: string, id: string): Promise<import('./types').SkillSource>
    registryUnlink(name: string): Promise<void>
    registryUpdate(name: string): Promise<string>
    insight(name: string): Promise<import('./types').SkillInsight>
    saveTriggers(name: string, triggers: import('./types').SkillTrigger[]): Promise<import('./types').SkillTrigger[]>
    draftTriggers(name: string, model: ModelRef): Promise<import('./types').SkillTrigger[]>
    runTriggers(name: string, model: ModelRef): Promise<import('./types').SkillTriggerRun>
    markReviewed(name: string, reviewed: boolean): Promise<void>
    usageAll(): Promise<Record<string, { total: number; lastUsedAt: number }>>
    groups(): Promise<import('./types').SkillGroup[]>
    tryInChat(name: string): Promise<ChatSession>
    dir(): Promise<string>
  }
  panel: {
    root(sessionId: string): Promise<WorkspaceRoot>
    list(sessionId: string, dir: string): Promise<WorkspaceEntry[]>
    searchFiles(sessionId: string, query: string, includeDirs?: boolean, limit?: number): Promise<string[]>
    read(sessionId: string, path: string): Promise<WorkspaceFile>
    watchFiles(sessionId: string): Promise<void>
    unwatchFiles(sessionId: string): Promise<void>
    open(sessionId: string, path: string): Promise<void>
    reveal(sessionId: string, path: string): Promise<void>
    terminals(sessionId: string): Promise<TerminalInfo[]>
    openTerminal(sessionId: string, size: { cols: number; rows: number }): Promise<TerminalInfo>
    terminalBuffer(id: string): Promise<string>
    writeTerminal(id: string, data: string): Promise<void>
    resizeTerminal(id: string, cols: number, rows: number): Promise<void>
    closeTerminal(id: string): Promise<void>
    stopTerminal(id: string): Promise<void>
    gitStatus(sessionId: string, repo?: string): Promise<GitStatus>
    gitRepos(sessionId: string): Promise<import('./types').GitRepo[]>
    builds(sessionId: string): Promise<import('./types').BuildFolder[]>
    openspec(sessionId: string): Promise<{ initialised: boolean; changes: unknown; specs: unknown; error: string | null }>
    gitInit(sessionId: string): Promise<GitStatus>
    gitDiff(sessionId: string, path: string, staged: boolean, repo?: string): Promise<string>
    gitStage(sessionId: string, paths: string[], repo?: string): Promise<GitStatus>
    gitUnstage(sessionId: string, paths: string[], repo?: string): Promise<GitStatus>
    gitDiscard(sessionId: string, paths: string[], repo?: string): Promise<GitStatus>
    gitCommit(sessionId: string, message: string, all: boolean, repo?: string): Promise<{ hash: string; status: GitStatus }>
    gitLog(sessionId: string, repo?: string): Promise<GitCommit[]>
    gitPush(sessionId: string, repo?: string): Promise<string>
    gitPull(sessionId: string, repo?: string): Promise<string>
    gitBranches(sessionId: string, repo?: string): Promise<import('./types').GitBranch[]>
    gitWorktrees(sessionId: string, repo?: string): Promise<import('./types').GitWorktree[]>
    gitSwitch(sessionId: string, name: string, remote: boolean, repo?: string): Promise<GitStatus>
    gitCreateBranch(sessionId: string, name: string, repo?: string): Promise<GitStatus>
    commitMessage(sessionId: string, all: boolean, repo?: string): Promise<string>
  }
  chat: {
    list(): Promise<ChatSession[]>
    create(config?: SessionPatch): Promise<ChatSession>
    update(id: string, patch: SessionPatch, opts?: { local?: boolean }): Promise<ChatSession>
    saveAsDefault(id: string): Promise<ChatSession>
    exportChats(ids: string[], name: string): Promise<string | null>
    setActive(id: string | null): Promise<void>
    active(): Promise<{ id: string; title: string } | null>
    reorder(ids: string[], clear?: string[]): Promise<ChatSession[]>
    pin(id: string, on: boolean): Promise<ChatSession>
    remove(id: string): Promise<void>
    messages(id: string): Promise<UiMessage[]>
    sharedSkills(): Promise<import('./types').SharedSkills>
    setSharedSkills(names: string[], mode: import('./types').SkillMode): Promise<import('./types').SharedSkills>
    send(id: string, text: string, skills?: string[], attachments?: ChatAttachment[], agents?: string[]): Promise<void>
    resend(id: string, messageId: string): Promise<void>
    abort(id: string): Promise<void>
  nudge(id: string, input: NudgeInput): Promise<PendingNudge>
  unnudge(id: string, nudgeId: string): Promise<boolean>
  nudges(id: string): Promise<PendingNudge[]>
    rewind(id: string, messageId: string): Promise<UiMessage[]>
    fork(id: string, upToMessageId?: string): Promise<ChatSession>
    running(): Promise<string[]>
    allAttention(): Promise<{ approvals: PendingApproval[]; questions: PendingQuestion[] }>
    pendingApprovals(id: string): Promise<PendingApproval[]>
    resolveApproval(approvalId: string, decision: ApprovalDecision, reason?: string): Promise<void>
    pendingQuestions(id: string): Promise<PendingQuestion[]>
    answerQuestion(questionId: string, answer: string | null): Promise<void>
    stuckOffer(id: string): Promise<import('./types').StuckOffer | null>
    askStronger(id: string, offerId: string, model: ModelRef): Promise<void>
    dismissStuck(id: string): Promise<void>
    undoChange(id: string, toolCallId: string, force?: boolean): Promise<UiMessage[]>
    compact(id: string, instructions?: string): Promise<UiMessage[]>
    stripToolResults(id: string): Promise<{ messages: UiMessage[]; count: number }>
    retitle(id: string): Promise<string | null>
    sideAsk(id: string, question: string, history?: { role: 'user' | 'assistant'; text: string }[]): Promise<string>
    contextUsage(id: string): Promise<ContextUsage>
    setup(id: string): Promise<ChatSetup>
    useAgent(id: string, agentId: string | null): Promise<ChatSession>
    approvePlan(sessionId: string, mode: 'auto' | 'manual'): Promise<ChatSession>
    startWorkflow(sessionId: string, idea?: string, squadId?: string | null): Promise<ChatSession>
    advanceWorkflow(sessionId: string): Promise<ChatSession>
    setWorkflowAutonomous(sessionId: string, on: boolean): Promise<ChatSession>
    stopWorkflow(sessionId: string): Promise<ChatSession>
    searchSessions(query: string, opts?: { excludeSessionId?: string; limit?: number }): Promise<{ sessionId: string; title: string; snippet: string; rank: number }[]>
    blackboard(sessionId: string): Promise<{ entries: { key: string; value: string; author: string; tags: string[]; updatedAt: number }[]; claims: { path: string; owner: string; claimedAt: number }[] }>
  }
  agents: {
    activity(): Promise<Record<string, import('./types').AgentActivity>>
    list(): Promise<Agent[]>
    create(input?: AgentInput & { template?: string }): Promise<Agent>
    update(id: string, patch: AgentInput): Promise<Agent>
    duplicate(id: string): Promise<Agent>
    memory(id: string): Promise<string>
    setMemory(id: string, text: string): Promise<string>
    remove(id: string): Promise<void>
    history(id: string): Promise<import('./types').AgentVersion[]>
    deleted(): Promise<import('./types').AgentVersion[]>
    rollback(id: string, version: number, note?: string): Promise<Agent>
    packChoices(id: string): Promise<import('./agent-pack').AgentPackChoices>
    packSave(id: string, include: { skills: string[]; automations: string[] }): Promise<{ file: string; leftOut: string[] } | null>
    packPreview(file: string): Promise<import('./agent-pack').AgentPackPreview>
    packAdd(token: string): Promise<import('./agent-pack').AgentPackAdded>
    setup(id: string): Promise<ChatSetup>
    draft(description: string, model?: ModelRef | null, thinking?: ThinkingLevel): Promise<{ name: string; purpose: string }>
    generate(input: { description: string; name: string; purpose: string; model?: ModelRef | null; thinking?: ThinkingLevel; look?: AgentLook | null }): Promise<Agent>
    rewrite(instructions: string, request: string, model?: ModelRef | null, thinking?: ThinkingLevel): Promise<string>
  }
  deps: {
    list(): Promise<import('./deps').DependencyReport>
    refresh(): Promise<import('./deps').DependencyReport>
  }
  onboarding: {
    scanFolder(path: string): Promise<import('./onboarding').FolderScan>
    languageServers(ids: import('./onboarding').LanguageId[]): Promise<import('./onboarding').LanguageServerInfo[]>
    installLanguageServer(id: import('./onboarding').LanguageId): Promise<import('./onboarding').LanguageServerInfo>
    removeLanguageServer(id: import('./onboarding').LanguageId): Promise<import('./onboarding').LanguageServerInfo>
    formatters(): Promise<import('./formatters').FormatToolStatus[]>
    installFormatter(id: import('./formatters').FormatToolId): Promise<import('./formatters').FormatToolStatus[]>
    removeFormatter(id: import('./formatters').FormatToolId): Promise<import('./formatters').FormatToolStatus[]>
    importSources(): Promise<import('./onboarding').ImportSource[]>
    importItems(sel: import('./onboarding').ImportSelection): Promise<import('./onboarding').ImportResult>
    bestPractices(input: { languages: import('./onboarding').LanguageId[]; frameworks: string[]; cadence: import('./onboarding').BestPracticeCadence }): Promise<{ collectionId: string; workflowId: string }>
  }
  boards: {
    overview(): Promise<import('./boards').BoardOverview>
    sample(): Promise<import('./board-sample').SampleState>
    playSample(action: import('./board-sample').SampleAction): Promise<import('./board-sample').SampleState>
    restoreSample(): Promise<import('./board-sample').SampleState>
    connect(input: import('./boards').TrackerConnectInput): Promise<import('./boards').BoardOverview>
    createProject(name: string, key?: string): Promise<import('./boards').BoardOverview>
    renameProject(id: string, name: string): Promise<import('./boards').BoardOverview>
    setProjectKey(id: string, key: string): Promise<import('./boards').BoardOverview>
    deleteProject(id: string): Promise<import('./boards').BoardOverview>
    setGoal(ticketId: string, goal: string): Promise<import('./boards').BoardOverview>
    applyChanges(ticketId: string): Promise<import('./boards').BoardOverview>
    finish(ticketId: string): Promise<import('./boards').BoardOverview>
    closeTicket(ticketId: string): Promise<import('./boards').BoardOverview>
    deleteTicket(ticketId: string): Promise<import('./boards').BoardOverview>
    disconnect(): Promise<import('./boards').BoardOverview>
    open(kind: import('./boards').TrackerKind, projectId: string): Promise<import('./boards').BoardOverview>
    saveSettings(projectId: string, patch: Partial<import('./boards').BoardProjectSettings>): Promise<import('./boards').BoardOverview>
    sync(): Promise<import('./boards').BoardOverview>
    createTicket(input: import('./boards').NewTicketInput): Promise<import('./boards').BoardOverview>
    handToAgents(ticketId: string, agents?: Partial<import('./boards').BoardAgents>): Promise<import('./boards').BoardOverview>
    pause(ticketId: string): Promise<import('./boards').BoardOverview>
    resume(ticketId: string): Promise<import('./boards').BoardOverview>
    stopAgents(ticketId: string): Promise<import('./boards').BoardOverview>
    docs(ticketId: string): Promise<import('./boards').TicketDocs>
    changes(ticketId: string): Promise<import('./boards').TicketChange[]>
    answer(ticketId: string, answers: (string | null)[]): Promise<import('./boards').BoardOverview>
    sendBack(ticketId: string, note: string): Promise<import('./boards').BoardOverview>
    fixChecks(ticketId: string): Promise<import('./boards').BoardOverview>
    answerFeedback(ticketId: string): Promise<import('./boards').BoardOverview>
    details(ticketId: string): Promise<import('./boards').TicketDetails>
    editDetails(ticketId: string, edit: import('./boards').TicketDetailsEdit): Promise<import('./boards').TicketDetails>
    github(): Promise<{ installed: boolean; user: string | null }>
    links(): Promise<Record<string, import('./boards').BoardLink>>
    linkChatProject(chatProjectId: string): Promise<import('./boards').BoardLink>
    unlinkChatProject(chatProjectId: string): Promise<void>
  }
  updates: {
    status(): Promise<import('./types').UpdateStatus>
    check(): Promise<import('./types').UpdateStatus>
    download(): Promise<import('./types').UpdateStatus>
    install(): Promise<void>
  }
  runs: {
    list(): Promise<import('./types').Runner[]>
    status(): Promise<import('./types').RunnerStatus[]>
    create(input: import('./types').RunnerInput): Promise<import('./types').Runner>
    update(id: string, patch: import('./types').RunnerPatch): Promise<import('./types').Runner>
    remove(id: string): Promise<void>
    start(id: string): Promise<import('./types').RunnerStatus>
    stop(id: string): Promise<import('./types').RunnerStatus>
    logs(id: string): Promise<string[]>
    devices(id: string): Promise<import('./types').RunDevice[]>
    detect(): Promise<import('./types').RunDetection>
    runtimeOptions(): Promise<import('./types').RuntimeOptions>
    downloadRuntime(id: string, backend: import('./types').RuntimeBackend): Promise<import('./types').Runner>
    modelDownloadInfo(id?: string): Promise<import('./types').ModelDownloadInfo>
    downloadModel(id: string): Promise<import('./types').Runner>
    applyPreset(id: string): Promise<import('./types').Runner>
    cancelDownload(id: string): Promise<void>
    modelMeta(id: string): Promise<import('./types').ModelMeta | null>
    hardware(refresh?: boolean): Promise<import('./types').Hardware>
    engines(): Promise<import('./types').EnginesState>
    checkEngines(): Promise<import('./types').EnginesState>
    installEngine(flavour: import('./types').EngineFlavour, backend: import('./types').EngineBackend): Promise<import('./types').EnginesState>
    useEngine(flavour: import('./types').EngineFlavour, backend: import('./types').EngineBackend): Promise<import('./types').EnginesState>
    setEngineAutoCheck(on: boolean): Promise<import('./types').EnginesState>
    removeEngine(path: string): Promise<import('./types').EnginesState>
    usage(): Promise<import('./types').SystemUsage>
    localModelFiles(): Promise<import('./types').LocalModelFile[]>
    saveLog(id: string): Promise<string>
    searchModels(query: string): Promise<import('./types').HubModel[]>
    hubFiles(repo: string, params: number | null): Promise<import('./types').HubFiles>
    addHubModel(input: { repo: string; quant: string; projector?: string | null; name?: string; params?: number | null }): Promise<import('./types').Runner>
    setUpImageModel(id: string): Promise<string>
    featured(): Promise<import('./types').FeaturedLocalModel[]>
    addLocalFile(input: { path: string; mmprojPath?: string | null; name?: string }): Promise<import('./types').LocalImportResult>
    migrateToLemonade(): Promise<import('./types').LemonadeMigrationResult>
    migratedNotice(): Promise<{ runnerName: string; lemonadeName: string }[]>
    dismissMigratedNotice(): Promise<void>
  }
  squads: {
    list(): Promise<import('./squads').Squad[]>
    create(input: { name: string; extra?: import('./squads').SquadRole[] }): Promise<import('./squads').Squad>
    rename(id: string, name: string): Promise<import('./squads').Squad>
    addRole(id: string, role: import('./squads').SquadRole): Promise<import('./squads').Squad>
    removeRole(id: string, role: import('./squads').SquadRole, deleteAgent?: boolean): Promise<import('./squads').Squad>
    remove(id: string, deleteAgents?: boolean): Promise<void>
    talk(id: string, workspace: string, idea: string): Promise<ChatSession>
    ritual(id: string, ritual: import('./squads').SquadRitual, workspace: string | null): Promise<{ chat: ChatSession; message: string }>
  }
  worktrees: {
    start(sessionId: string): Promise<import('./types').WorktreeStatus>
    status(sessionId: string): Promise<import('./types').WorktreeStatus>
    finish(sessionId: string, action: import('./types').WorktreeFinish['action'], message?: string): Promise<import('./types').WorktreeFinish>
    switch(sessionId: string, path: string): Promise<ChatSession>
  }
  containers: {
    status(force?: boolean): Promise<ContainerStatus>
    changes(sessionId: string): Promise<ContainerChanges>
    apply(sessionId: string, paths?: string[]): Promise<ContainerChanges>
    discard(sessionId: string, paths?: string[]): Promise<ContainerChanges>
    reset(sessionId: string): Promise<void>
    ports(sessionId: string): Promise<ContainerPort[]>
  }
  design: {
    list(): Promise<DesignSystem[]>
    create(draft?: Partial<DesignDraft>): Promise<DesignSystem>
    update(id: string, patch: Partial<DesignDraft>): Promise<DesignSystem>
    duplicate(id: string): Promise<DesignSystem>
    remove(id: string): Promise<void>
    generate(input: { prompt: string; model: ModelRef; current?: DesignInput }): Promise<DesignDraft>
    looks(input: { prompt: string; model: ModelRef; logoColor?: string | null; avoid?: string[] }): Promise<import('./design').DesignLooks>
    readFolder(folder: string): Promise<import('./design').CodeLook>
    export(id: string, folder: string): Promise<string[]>
    projects(designId: string): Promise<import('./design').DesignProjectSync[]>
    projectDiff(designId: string, projectId: string, path: string): Promise<string>
    writeProject(designId: string, projectId: string, paths: string[]): Promise<import('./design').DesignProjectSync>
  }
  projects: {
    list(): Promise<Project[]>
    create(input: ProjectInput): Promise<Project>
    update(id: string, patch: ProjectInput): Promise<Project>
    branch(id: string): Promise<string | null>
    remove(id: string, opts?: { deleteChats?: boolean }): Promise<void>
  }
  plans: {
    list(): Promise<import('./types').PlanFile[]>
    read(file: string): Promise<string>
    reveal(file?: string): Promise<void>
  }
  workflows: {
    list(): Promise<Workflow[]>
    get(id: string): Promise<Workflow>
    overview(): Promise<import('./types').WorkflowOverview>
    retiredWatches(): Promise<string[]>
    dismissRetiredWatches(): Promise<void>
    remove(id: string): Promise<void>
    run(id: string, input?: unknown): Promise<WorkflowRun>
    cancel(runId: string): Promise<void>
    runs(id: string): Promise<WorkflowRun[]>
    validateCron(expr: string): Promise<{ ok: boolean; next: number | null; error?: string }>
    exportPreview(id: string): Promise<import('./flow-bundle').ExportPreview>
    exportStart(input: import('./flow-bundle').ExportInput): Promise<string>
    exportCancel(exportId: string): Promise<void>
    draftAutomation(description: string): Promise<import('./types').AutomationDraft>
    createAutomation(input: import('./types').AutomationInput & { name: string; automation: import('./types').Automation }): Promise<Workflow>
    saveAutomation(id: string, input: import('./types').AutomationInput): Promise<Workflow>
    watchState(id: string): Promise<{ checkedAt: number | null; error: string | null }>
    checkNow(id: string): Promise<{ checkedAt: number | null; error: string | null }>
    runMissed(id: string): Promise<WorkflowRun>
    skipMissed(id: string): Promise<void>
    resumeRun(runId: string, decision?: { approved: boolean; note?: string; output?: unknown }): Promise<WorkflowRun>
    triggerWebhook(id: string, payload: unknown, opts?: { secret?: string }): Promise<WorkflowRun>
  }
  memories: {
    list(scope: 'global' | 'project' | 'repo' | 'agent', scopeId: string, limit?: number): Promise<import('./memory').MemoryRecord[]>
    search(opts: { query?: string; scopes?: { scope: 'global' | 'project' | 'repo' | 'agent'; scopeId: string }[]; scope?: 'global' | 'project' | 'repo' | 'agent'; limit?: number }): Promise<import('./memory').MemoryRecord[]>
    save(input: { scope: 'global' | 'project' | 'repo' | 'agent'; scopeId: string; content: string; tags?: string[]; sourceSession?: string | null }): Promise<import('./memory').MemoryRecord>
    recent(since: number): Promise<import('./memory').MemoryRecord[]>
    count(): Promise<number>
    update(id: string, patch: { content?: string; scope?: import('./memory').MemoryScopeKind; scopeId?: string; tags?: string[] }): Promise<import('./memory').MemoryRecord>
    delete(id: string): Promise<boolean>
  }
  agentCheck: {
    results(): Promise<Record<string, import('./agent-check').AgentCheckReport>>
    active(): Promise<string[]>
    run(model: ModelRef): Promise<import('./agent-check').AgentCheckReport>
    cancel(model: ModelRef): Promise<void>
  }
  evals: {
    sets(): Promise<import('./evals').EvalSet[]>
    saveSet(input: { id?: string; name: string; cases: import('./evals').EvalCase[] }): Promise<import('./evals').EvalSet>
    removeSet(id: string): Promise<import('./evals').EvalSet[]>
    cancel(): Promise<void>
    history(): Promise<import('./evals').EvalSuiteReport[]>
    runSuite(input: { name: string; models: ModelRef[]; cases: import('./evals').EvalCase[]; judgeModel?: ModelRef | null; temperature?: number; maxTokens?: number }): Promise<import('./evals').EvalSuiteReport>
    compareModels(input: { prompt: string; system?: string; models: ModelRef[]; judgeModel?: ModelRef | null; temperature?: number; maxTokens?: number }): Promise<import('./evals').ArenaComparison>
  }
  dashboard: {
    stats(range: UsageRange): Promise<DashboardStats>
    clearUsage(): Promise<void>
  }
  images: {
    defaultModel(): Promise<ModelRef | null>
    generate(input: { prompt: string; size?: ImageSize; model?: ModelRef | null }): Promise<GeneratedImage>
    open(id: string): Promise<void>
    saveAs(id: string): Promise<string | null>
  }
  mcp: {
    status(): Promise<McpStatus>
    restart(): Promise<McpStatus>
    connectApp(input: { name: string; can?: import('./types').AppAccess; id?: string }): Promise<import('./types').McpKey>
    disconnectApp(id: string): Promise<McpStatus>
    setAppAccess(id: string, can: import('./types').AppAccess): Promise<McpStatus>
    clients(): Promise<import('./types').McpClientStatus[]>
    clientPresets(): Promise<import('./types').McpPreset[]>
    registrySearch(query: string): Promise<import('./mcp-registry').McpRegistryServer[]>
    startClient(id: string): Promise<import('./types').McpClientStatus>
    stopClient(id: string): Promise<void>
    signInClient(id: string): Promise<import('./types').McpClientStatus>
    signOutClient(id: string): Promise<void>
    externalCalls(): Promise<import('./types').McpCallLog[]>
    callTool(id: string, tool: string, args: Record<string, unknown>): Promise<ToolRunResult>
  }
  swatches: {
    list(): Promise<import('./swatches').Swatch[]>
    content(id: string, version?: number): Promise<string>
    updateContent(id: string, content: string): Promise<import('./swatches').Swatch>
    versions(id: string): Promise<number[]>
    links(id: string): Promise<import('./swatches').SwatchLink[]>
    newLink(id: string): Promise<import('./swatches').SwatchLink[]>
    rename(id: string, title: string): Promise<import('./swatches').Swatch>
    remove(id: string): Promise<void>
    status(): Promise<import('./swatches').SwatchServerStatus>
    saveAs(id: string, version?: number): Promise<boolean>
    exportPng(id: string, version?: number): Promise<boolean>
    mockup(id: string, version?: number): Promise<import('./swatches').MockupInfo>
    cover(id: string): Promise<string | null>
    thumbs(id: string, version?: number): Promise<Record<string, string | null>>
    exportBoards(id: string, opts: { names: string[]; version?: number; tweaks?: Record<string, Record<string, unknown>> }): Promise<boolean>
  }
  remote: {
    status(): Promise<RemoteStatus>
    pair(): Promise<RemotePairing>
    connectEditor(): Promise<RemotePairing>
    copyToEditor(withKeys: boolean): Promise<RemotePairing>
    cancelPairing(deviceId: string): Promise<RemoteStatus>
    revoke(deviceId: string): Promise<RemoteStatus>
    rename(deviceId: string, name: string): Promise<RemoteStatus>
    roots(): Promise<RemoteDirEntry[]>
    listDir(path: string): Promise<{ path: string; parent: string | null; entries: RemoteDirEntry[] }>
    imageData(id: string): Promise<{ mime: string; data: string } | null>
  }
}

export type EventMap = {
  chat: import('./types').ChatEvent
  workflow: import('./types').WorkflowEvent
  ingest: import('./types').IngestProgress
  mcp: McpStatus
  skills: { type: 'changed'; name: string }
  tools: { type: 'changed'; id: string }
  export: import('./flow-bundle').ExportEvent
  web: { type: 'status' }
  remote: RemoteStatus
  terminal: import('./types').TerminalEvent
  mcpClients: { type: 'changed' }
  agents: { type: 'changed' } | { type: 'history'; agentId: string } | import('./types').AgentJobEvent
  mcpCalls: import('./types').McpCallLog
  containers: { sessionId: string; ports: import('./types').ContainerPort[] }
  runs: import('./types').RunEvent
  computer: { kind: 'screen' | 'accessibility'; text: string }
  updates: import('./types').UpdateStatus
  boards: import('./boards').BoardEvent
  swatches: import('./swatches').SwatchEvent
  themes: { type: 'changed' }
  languageServers: { id: import('./onboarding').LanguageId; text: string; fraction: number | null }
  formatters: { id: import('./formatters').FormatToolId; text: string; fraction: number | null }
  settings: { type: 'changed' }
  sent: { type: 'changed' }
  panel: { type: 'files-changed'; sessionId: string; paths: string[] }
  providers: import('./types').ProviderEvent
  lemonade: import('./types').LemonadeEvent
  agentCheck: import('./agent-check').AgentCheckEvent
  evals: import('./evals').EvalEvent
}
