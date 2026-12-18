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

/** The whole main-process surface the renderer can call. Every method is async over IPC. */
export interface ClothApi {
  app: {
    info(): Promise<AppInfo>
    pickPaths(opts: { directory?: boolean; multiple?: boolean; title?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string[]>
    /** Read a certificate file for Settings → Network: who it's for and when it expires, or why it can't be used. */
    certificateInfo(path: string): Promise<CertificateInfo>
    openPath(path: string): Promise<void>
    /** Reveal a file in Explorer / Finder. */
    showInFolder(path: string): Promise<void>
    openExternal(url: string): Promise<void>
    /** macOS: open the Privacy & Security pane for a permission computer use needs. */
    openPrivacySettings(kind: 'screen' | 'accessibility'): Promise<void>
    /** Delete everything Cloth has saved (optionally keeping downloaded models) and restart as new. */
    reset(opts: { keepModels: boolean }): Promise<void>
  }
  settings: {
    get(): Promise<Settings>
    update(patch: Partial<Settings>): Promise<Settings>
  }
  network: {
    /** Connect to a few sites and say whether HTTPS is inspected on the way, and by whom. */
    check(): Promise<NetworkCheck>
    /** Trust a certificate from Windows' store or the macOS Keychain (found by the check): saved and set in Settings → Network. */
    useSystemCertificate(fingerprint: string): Promise<Settings>
  }
  providers: {
    presets(): Promise<ProviderPreset[]>
    list(): Promise<Provider[]>
    create(input: ProviderInput): Promise<Provider>
    update(id: string, input: Partial<ProviderInput>): Promise<Provider>
    remove(id: string): Promise<void>
    test(id: string): Promise<ProviderTestResult>
    refreshModels(id: string): Promise<Provider>
    setModels(id: string, models: ModelInfo[]): Promise<Provider>
    ping(ref: ModelRef): Promise<{ ok: boolean; text: string; latencyMs: number }>
    /** Auto-detect running local servers (Lemonade, Ollama, LM Studio, llama.cpp, vLLM/oMLX, Jan) and ambient/OAuth cloud credentials. */
    detect(): Promise<import('./types').DetectedProvider[]>
    /** Built-in pi-ai providers supporting OAuth / subscription login. */
    oauthProviders(): Promise<import('./types').OAuthProviderInfo[]>
    /** Start interactive OAuth login for a built-in provider; returns the connected Cloth provider. */
    loginOAuth(providerId: string): Promise<Provider>
    /** Submit a manual code or prompt answer for an active OAuth login flow. */
    submitOAuthInput(promptId: string, value: string): Promise<void>
    /** Cancel an active OAuth login flow. */
    cancelOAuth(providerId: string): Promise<void>
    /** Disconnect a built-in OAuth credential. */
    logoutOAuth(providerId: string): Promise<void>
  }
  /** Managed Lemonade Server (lemonade-sdk/lemonade) multi-backend local model manager. */
  lemonade: {
    status(): Promise<import('./types').LemonadeStatus>
    refreshStatus(): Promise<import('./types').LemonadeStatus>
    config(): Promise<import('./types').LemonadeConfig>
    configure(patch: Partial<import('./types').LemonadeConfig>): Promise<import('./types').LemonadeConfig>
    install(): Promise<import('./types').LemonadeStatus>
    cancelInstall(): Promise<void>
    start(): Promise<import('./types').LemonadeStatus>
    stop(): Promise<import('./types').LemonadeStatus>
    logs(): Promise<string[]>
    systemInfo(): Promise<import('./types').LemonadeSystemInfo>
    models(showAll?: boolean): Promise<import('./types').LemonadeModel[]>
    pull(input: import('./types').LemonadePullInput): Promise<void>
    /** Adds a Hugging Face image model to Lemonade with the text encoder and VAE it needs; returns its Lemonade name. */
    addImageModel(input: { repo: string; file: string }): Promise<string>
    /** Pulls a Hugging Face GGUF (chat, vision, embedding, or preset) directly into Lemonade; returns its Lemonade name. */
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
    /** Registers a local `.gguf` file on disk in Lemonade (`source: 'local_path'`, no copy); returns its Lemonade name. */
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
    /** Re-index the documents from one folder or site: new and changed files come in, missing ones go. */
    syncSource(collectionId: string, source: string): Promise<{ removed: number; queued: number }>
    search(input: RagSearchInput): Promise<RagSearchResult>
    ask(input: RagSearchInput): Promise<RagAskResult>
    loadExamples(): Promise<Collection | null>
  }
  tools: {
    builtins(): Promise<BuiltinToolInfo[]>
    /** Calls per tool name over the last 30 days. */
    usage(): Promise<Record<string, import('./types').ToolUsage>>
    list(): Promise<CustomTool[]>
    create(input: CustomToolInput): Promise<CustomTool>
    update(id: string, input: CustomToolInput): Promise<CustomTool>
    setEnabled(id: string, enabled: boolean): Promise<CustomTool>
    remove(id: string): Promise<void>
    test(tool: Pick<CustomTool, 'kind' | 'config' | 'params'>, args: Record<string, unknown>): Promise<ToolRunResult>
    /** Run a built-in tool that only reads, outside any chat. `folder` is where file tools look. */
    tryBuiltin(name: string, args: Record<string, unknown>, folder: string | null): Promise<ToolRunResult>
    /** The built-in tools tryBuiltin can run. */
    tryable(): Promise<string[]>
    /** A tool written from a description, for the user to check and save. Not saved. */
    draft(description: string): Promise<CustomToolInput>
    /** Which agents and automations can call each tool, by tool name (external tools by their agent-facing name). */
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
    /** Write a new skill with a model from a plain-language request, and save it. */
    generate(input: { request: string; model: ModelRef; name?: string }): Promise<Skill>
    discover(extra?: string[]): Promise<ExternalSkillInfo[]>
    importFrom(path: string, overwrite?: boolean): Promise<string[]>
    exportTo(name: string, targetRoot: string): Promise<string>
    knownSources(): Promise<string[]>
    registrySearch(query: string): Promise<RegistrySkill[]>
    registryPreview(id: string): Promise<RegistryPreview>
    registryInstall(id: string, overwrite?: boolean): Promise<string>
    registryCheckUpdate(name: string): Promise<{ updateAvailable: boolean; current: string | null; latest: string | null }>
    /** Each file an update from skills.sh would add, change or remove, with a diff (CRLF and BOM ignored). */
    registryUpdateDiff(name: string): Promise<import('./types').SkillUpdateFile[]>
    /** The skill's skills.sh link (linking it from the `skills` CLI lock file when that matches) and whether an update is available. */
    registryStatus(name: string): Promise<import('./types').SkillRegistryStatus>
    /** Security audits skills.sh shows for a linked skill (cached 24 h; refresh bypasses the cache). Null when not linked or unavailable. */
    registryAudits(name: string, refresh?: boolean): Promise<import('./types').SkillAudits | null>
    /** Search skills.sh for where a local skill may have come from (up to 3 candidates). */
    registryLinkCandidates(name: string): Promise<import('./types').SkillLinkCandidate[]>
    registryLink(name: string, id: string): Promise<import('./types').SkillSource>
    registryUnlink(name: string): Promise<void>
    /** Write the latest snapshot into the skill's own folder, keeping evals.json and the link. Returns the skill name. */
    registryUpdate(name: string): Promise<string>
    /** Usage, local checks, a safety scan and the trigger check for the Overview tab. */
    insight(name: string): Promise<import('./types').SkillInsight>
    saveTriggers(name: string, triggers: import('./types').SkillTrigger[]): Promise<import('./types').SkillTrigger[]>
    draftTriggers(name: string, model: ModelRef): Promise<import('./types').SkillTrigger[]>
    runTriggers(name: string, model: ModelRef): Promise<import('./types').SkillTriggerRun>
    markReviewed(name: string, reviewed: boolean): Promise<void>
    usageAll(): Promise<Record<string, { total: number; lastUsedAt: number }>>
    /** Hub skills by the GitHub repository they came from (skills.sh link, else the `skills` CLI lock file). */
    groups(): Promise<import('./types').SkillGroup[]>
    /** A new chat with the skill set to Always. */
    tryInChat(name: string): Promise<ChatSession>
    dir(): Promise<string>
  }
  /** The chat side panel: the chat's files, terminals and git. */
  panel: {
    root(sessionId: string): Promise<WorkspaceRoot>
    list(sessionId: string, dir: string): Promise<WorkspaceEntry[]>
    searchFiles(sessionId: string, query: string, includeDirs?: boolean, limit?: number): Promise<string[]>
    read(sessionId: string, path: string): Promise<WorkspaceFile>
    /** Start watching the chat's workspace folder for live file changes (emits on the 'panel' channel). */
    watchFiles(sessionId: string): Promise<void>
    /** Stop watching the chat's workspace folder. */
    unwatchFiles(sessionId: string): Promise<void>
    /** Desktop only: open with the default app / show in Explorer. */
    open(sessionId: string, path: string): Promise<void>
    reveal(sessionId: string, path: string): Promise<void>
    terminals(sessionId: string): Promise<TerminalInfo[]>
    openTerminal(sessionId: string, size: { cols: number; rows: number }): Promise<TerminalInfo>
    terminalBuffer(id: string): Promise<string>
    writeTerminal(id: string, data: string): Promise<void>
    resizeTerminal(id: string, cols: number, rows: number): Promise<void>
    closeTerminal(id: string): Promise<void>
    /** Stop a background command's process (run_in_background); its tab stays with the output. */
    stopTerminal(id: string): Promise<void>
    /** `repo`, on this and the git calls below: one of `gitRepos`' paths; left out, the chat's folder. */
    gitStatus(sessionId: string, repo?: string): Promise<GitStatus>
    /** The repositories in the chat's folder: its own, then ones one or two folders down (submodules too). */
    gitRepos(sessionId: string): Promise<import('./types').GitRepo[]>
    /** OpenSpec in the chat's folder: whether it is set up, its changes and its specs (`openspec list --json`). */
    openspec(sessionId: string): Promise<{ initialised: boolean; changes: unknown; specs: unknown; error: string | null }>
    /** `git init` in the chat's folder (default branch main where supported); nothing is committed. */
    gitInit(sessionId: string): Promise<GitStatus>
    gitDiff(sessionId: string, path: string, staged: boolean, repo?: string): Promise<string>
    gitStage(sessionId: string, paths: string[], repo?: string): Promise<GitStatus>
    gitUnstage(sessionId: string, paths: string[], repo?: string): Promise<GitStatus>
    /** Tracked files go back to the last commit's version; untracked ones are deleted. */
    gitDiscard(sessionId: string, paths: string[], repo?: string): Promise<GitStatus>
    gitCommit(sessionId: string, message: string, all: boolean, repo?: string): Promise<{ hash: string; status: GitStatus }>
    gitLog(sessionId: string, repo?: string): Promise<GitCommit[]>
    gitPush(sessionId: string, repo?: string): Promise<string>
    gitPull(sessionId: string, repo?: string): Promise<string>
    /** Local branches, newest first, then remote ones with no local branch yet. */
    gitBranches(sessionId: string, repo?: string): Promise<import('./types').GitBranch[]>
    /** Git worktrees belonging to the repository (main checkout first, then linked worktrees). */
    gitWorktrees(sessionId: string, repo?: string): Promise<import('./types').GitWorktree[]>
    /** Switch branch (uncommitted changes come along when they don't clash); a remote one becomes a local branch tracking it. */
    gitSwitch(sessionId: string, name: string, remote: boolean, repo?: string): Promise<GitStatus>
    /** A new branch from where you are now, switched to. */
    gitCreateBranch(sessionId: string, name: string, repo?: string): Promise<GitStatus>
    commitMessage(sessionId: string, all: boolean, repo?: string): Promise<string>
  }
  chat: {
    list(): Promise<ChatSession[]>
    create(config?: SessionPatch): Promise<ChatSession>
    update(id: string, patch: SessionPatch, opts?: { local?: boolean }): Promise<ChatSession>
    /** Promote this chat's setup settings to become the shared default for all default chats. */
    saveAsDefault(id: string): Promise<ChatSession>
    /** Asks where to save, then writes these chats (settings, messages, tool calls and results) as JSON or Markdown.
     *  Returns the file written, or null if the user cancelled. */
    exportChats(ids: string[], name: string): Promise<string | null>
    /** Report the chat currently open on Desktop (for mobile session handoff). */
    setActive(id: string | null): Promise<void>
    /** The chat currently open on Desktop, if any. */
    active(): Promise<{ id: string; title: string } | null>
    /** Puts chats in the list in this order by hand; `clear` goes back to newest first. Returns the list. */
    reorder(ids: string[], clear?: string[]): Promise<ChatSession[]>
    remove(id: string): Promise<void>
    messages(id: string): Promise<UiMessage[]>
    /** The skill switches every chat not set up from an agent shares (new chats too). */
    sharedSkills(): Promise<import('./types').SharedSkills>
    /** Set skills Off, Auto or Always for every such chat. */
    setSharedSkills(names: string[], mode: import('./types').SkillMode): Promise<import('./types').SharedSkills>
    /** agents: the names of saved agents tagged with @name (ones that no longer exist are dropped). */
    send(id: string, text: string, skills?: string[], attachments?: ChatAttachment[], agents?: string[]): Promise<void>
    /** Run a user message again: drops it and everything after, then sends the same content (skills and attachments included). */
    resend(id: string, messageId: string): Promise<void>
    abort(id: string): Promise<void>
  /** Send a message to the running agent for its next step, without stopping it. Fails when the chat isn't running. */
  nudge(id: string, input: NudgeInput): Promise<PendingNudge>
  /** Take back a nudge the agent hasn't read yet. False when it already has. */
  unnudge(id: string, nudgeId: string): Promise<boolean>
  nudges(id: string): Promise<PendingNudge[]>
    rewind(id: string, messageId: string): Promise<UiMessage[]>
    /** Branch a chat into a new session preserving history up to the given message. */
    fork(id: string, upToMessageId?: string): Promise<ChatSession>
    running(): Promise<string[]>
    /** All pending approvals and questions across every session (for sidebar badges and mobile inbox). */
    allAttention(): Promise<{ approvals: PendingApproval[]; questions: PendingQuestion[] }>
    pendingApprovals(id: string): Promise<PendingApproval[]>
    resolveApproval(approvalId: string, decision: ApprovalDecision, reason?: string): Promise<void>
    pendingQuestions(id: string): Promise<PendingQuestion[]>
    /** null = the user skipped the question. */
    answerQuestion(questionId: string, answer: string | null): Promise<void>
    undoChange(id: string, toolCallId: string, force?: boolean): Promise<UiMessage[]>
    compact(id: string, instructions?: string): Promise<UiMessage[]>
    /** Replace every tool result's output sent to the model with a short note; `count` is how many were stripped. */
    stripToolResults(id: string): Promise<{ messages: UiMessage[]; count: number }>
    /** Write a new AI title now (also replaces a title the user typed). */
    retitle(id: string): Promise<string | null>
    /** Ask a quick tangential question with this thread's context without modifying its history. */
    sideAsk(id: string, question: string, history?: { role: 'user' | 'assistant'; text: string }[]): Promise<string>
    contextUsage(id: string): Promise<ContextUsage>
    /** The chat's tools and skills with what each adds to a request. */
    setup(id: string): Promise<ChatSetup>
    /** Set the chat up from a saved agent (its model, effort and capabilities); null = the default assistant. */
    useAgent(id: string, agentId: string | null): Promise<ChatSession>
    /**
     * Approve the plan the agent presented in Plan mode: the chat switches to `mode` and carries on
     * (a user line "Approved the plan" starts the run). Returns the chat with its new mode.
     */
    approvePlan(sessionId: string, mode: 'auto' | 'manual'): Promise<ChatSession>
    /** Start Spec → Ship (grill, spec, tickets, build, review); `idea` is sent as the first message. */
    startWorkflow(sessionId: string, idea?: string, squadId?: string | null): Promise<ChatSession>
    /** Approve the current Spec → Ship stage: the chat moves on and starts the next one. */
    advanceWorkflow(sessionId: string): Promise<ChatSession>
    /** Whether a finished Build goes straight on to the Review without waiting for an OK. */
    setWorkflowAutoContinue(sessionId: string, on: boolean): Promise<ChatSession>
    /** Leave Spec → Ship; the chat carries on as a normal chat. */
    stopWorkflow(sessionId: string): Promise<ChatSession>
    /** Full-text FTS5 search across past chat titles and message transcripts. */
    searchSessions(query: string, opts?: { excludeSessionId?: string; limit?: number }): Promise<{ sessionId: string; title: string; snippet: string; rank: number }[]>
    /** Live swarm blackboard notes and advisory file claims for a chat session. */
    blackboard(sessionId: string): Promise<{ entries: { key: string; value: string; author: string; tags: string[]; updatedAt: number }[]; claims: { path: string; owner: string; claimedAt: number }[] }>
  }
  agents: {
    /** Jobs each agent ran as a subagent in the last 7 days (today and the six days before), by agent id. */
    activity(): Promise<Record<string, import('./types').AgentActivity>>
    list(): Promise<Agent[]>
    create(input?: AgentInput & { template?: string }): Promise<Agent>
    update(id: string, patch: AgentInput): Promise<Agent>
    duplicate(id: string): Promise<Agent>
    /** The agent's memory notes (Markdown, one note a line). */
    memory(id: string): Promise<string>
    /** Replace the agent's memory; '' forgets everything. */
    setMemory(id: string, text: string): Promise<string>
    remove(id: string): Promise<void>
    /** Its history, newest first: every create, edit, rollback and delete, who made it, and the agent as it was after. */
    history(id: string): Promise<import('./types').AgentVersion[]>
    /** Deleted agents that can be restored from their history (each as its last version left it). */
    deleted(): Promise<import('./types').AgentVersion[]>
    /** Put an agent back as a version left it (a new version; a deleted agent comes back). */
    rollback(id: string, version: number, note?: string): Promise<Agent>
    /** Its tools and skills with what each adds to a request (as if it had full access to a folder). */
    setup(id: string): Promise<ChatSetup>
    /** A name and purpose from a description, to check before generating. */
    draft(description: string, model?: ModelRef | null, thinking?: ThinkingLevel): Promise<{ name: string; purpose: string }>
    /** Write the instructions and save the agent. */
    generate(input: { description: string; name: string; purpose: string; model?: ModelRef | null; thinking?: ThinkingLevel; look?: AgentLook | null }): Promise<Agent>
    /** The instructions with a change applied (not saved). */
    rewrite(instructions: string, request: string, model?: ModelRef | null, thinking?: ThinkingLevel): Promise<string>
  }
  /** Run page: local models served by llama.cpp's llama-server. Events arrive on the 'runs' channel. */
  /** Settings → Dependencies: programs Cloth ships and the ones it uses from this PC. */
  deps: {
    /** The last check (a first one when there is none). */
    list(): Promise<import('./deps').DependencyReport>
    /** Check again. */
    refresh(): Promise<import('./deps').DependencyReport>
  }
  /** First-run setup: a look through the main folder, language servers, importing from other coding tools, the best-practice library. */
  onboarding: {
    scanFolder(path: string): Promise<import('./onboarding').FolderScan>
    languageServers(ids: import('./onboarding').LanguageId[]): Promise<import('./onboarding').LanguageServerInfo[]>
    /** Install (or update) Cloth's own copy of a language's server; progress arrives on the 'languageServers' channel. */
    installLanguageServer(id: import('./onboarding').LanguageId): Promise<import('./onboarding').LanguageServerInfo>
    /** Remove Cloth's own copy (one on PATH is left alone). */
    removeLanguageServer(id: import('./onboarding').LanguageId): Promise<import('./onboarding').LanguageServerInfo>
    /** Formatters and linters on this PC, and Cloth's own copies of them (Settings → Chat). */
    formatters(): Promise<import('./formatters').FormatToolStatus[]>
    /** Install (or update) Cloth's own copy; progress arrives on the 'formatters' channel. */
    installFormatter(id: import('./formatters').FormatToolId): Promise<import('./formatters').FormatToolStatus[]>
    removeFormatter(id: import('./formatters').FormatToolId): Promise<import('./formatters').FormatToolStatus[]>
    /** Skills, agents and MCP servers other coding tools on this PC have (MCP secrets stay in the main process). */
    importSources(): Promise<import('./onboarding').ImportSource[]>
    /** Copies what was picked; MCP servers arrive switched on (their tools ask before running) and start at once. */
    importItems(sel: import('./onboarding').ImportSelection): Promise<import('./onboarding').ImportResult>
    /** Creates or updates the best-practice collection and its automation, and runs it once. */
    bestPractices(input: { languages: import('./onboarding').LanguageId[]; frameworks: string[]; cadence: import('./onboarding').BestPracticeCadence }): Promise<{ collectionId: string; workflowId: string }>
  }
  /** Boards: tickets from Plane, Jira or a Cloth board on this PC, moved through Cloth's agent stages. Changes arrive on the 'boards' channel. */
  boards: {
    overview(): Promise<import('./boards').BoardOverview>
    /** Checks the token by listing projects (a Cloth board needs none); replaces any other connection. */
    connect(input: import('./boards').TrackerConnectInput): Promise<import('./boards').BoardOverview>
    /** A new project on a Cloth board, shown at once. */
    /** `key` prefixes the project's tickets (KEY-1); suggested from the name when left out. */
    createProject(name: string, key?: string): Promise<import('./boards').BoardOverview>
    /** Cloth board only: rename a project (ticket keys stay). */
    renameProject(id: string, name: string): Promise<import('./boards').BoardOverview>
    /** Change a Cloth board project's ticket key; its tickets are renamed to match. */
    setProjectKey(id: string, key: string): Promise<import('./boards').BoardOverview>
    /** Cloth board only: delete a project with its tickets; agents on them stop. */
    deleteProject(id: string): Promise<import('./boards').BoardOverview>
    /** Change a ticket's goal (written to the ticket when Cloth may update it). */
    setGoal(ticketId: string, goal: string): Promise<import('./boards').BoardOverview>
    /** Copy a ticket's finished changes (built without a PR) into the code folder, uncommitted, and mark it done. */
    applyChanges(ticketId: string): Promise<import('./boards').BoardOverview>
    /** Mark a ticket built without a PR done; uncommitted changes in its worktree are dropped. */
    finish(ticketId: string): Promise<import('./boards').BoardOverview>
    /** Cloth board only: close a ticket (it moves to Done) or delete it. */
    closeTicket(ticketId: string): Promise<import('./boards').BoardOverview>
    deleteTicket(ticketId: string): Promise<import('./boards').BoardOverview>
    disconnect(): Promise<void>
    selectProject(id: string): Promise<import('./boards').BoardOverview>
    saveSettings(projectId: string, patch: Partial<import('./boards').BoardProjectSettings>): Promise<import('./boards').BoardOverview>
    sync(): Promise<import('./boards').BoardOverview>
    createTicket(input: import('./boards').NewTicketInput): Promise<import('./boards').BoardOverview>
    handToAgents(ticketId: string, agents?: Partial<import('./boards').BoardAgents>): Promise<import('./boards').BoardOverview>
    pause(ticketId: string): Promise<import('./boards').BoardOverview>
    resume(ticketId: string): Promise<import('./boards').BoardOverview>
    stopAgents(ticketId: string): Promise<import('./boards').BoardOverview>
    /** Have an agent read the PR's failing checks, fix the code and push to the same PR. */
    fixChecks(ticketId: string): Promise<import('./boards').BoardOverview>
    /** An agent reads every comment and review on the ticket's PR again and answers them, changing the code where needed. */
    answerFeedback(ticketId: string): Promise<import('./boards').BoardOverview>
    /** A ticket's details: the tracker's, with gaps inferred from the code folder, and your edits. */
    details(ticketId: string): Promise<import('./boards').TicketDetails>
    editDetails(ticketId: string, edit: import('./boards').TicketDetailsEdit): Promise<import('./boards').TicketDetails>
    /** Whether gh is installed and signed in to GitHub, for board setup. */
    github(): Promise<{ installed: boolean; user: string | null }>
    /** Chat projects linked to a board on the connected tracker, by chat project id. */
    links(): Promise<Record<string, import('./boards').BoardLink>>
    /** Link a chat project to the tracker project with its name, creating one in Plane when there is none, and show that board. */
    linkChatProject(chatProjectId: string): Promise<import('./boards').BoardLink>
    unlinkChatProject(chatProjectId: string): Promise<void>
  }
  /** Updates from the GitHub releases of SKYZAP/Cloth-V3. */
  updates: {
    status(): Promise<import('./types').UpdateStatus>
    check(): Promise<import('./types').UpdateStatus>
    download(): Promise<import('./types').UpdateStatus>
    /** Quits, runs the installer and starts the new version. */
    install(): Promise<void>
  }
  runs: {
    /** Every runner; the built-in Bonsai runner first (its paths filled in when found on disk). */
    list(): Promise<import('./types').Runner[]>
    status(): Promise<import('./types').RunnerStatus[]>
    create(input: import('./types').RunnerInput): Promise<import('./types').Runner>
    /** Server settings apply on the next start; name, alias and "use in chats" at once. */
    update(id: string, patch: import('./types').RunnerPatch): Promise<import('./types').Runner>
    /** Stops it first. The built-in runner can't be removed. */
    remove(id: string): Promise<void>
    /** Returns at once ('starting', or 'error' with a reason); 'running' arrives as a status event once /health is ok. */
    start(id: string): Promise<import('./types').RunnerStatus>
    stop(id: string): Promise<import('./types').RunnerStatus>
    /** The last ~2000 lines of llama-server output (kept after it stops). */
    logs(id: string): Promise<string[]>
    /** `llama-server --list-devices` for this runner's server. */
    devices(id: string): Promise<import('./types').RunDevice[]>
    /** PrismML's llama.cpp and the Bonsai model on this PC. */
    detect(): Promise<import('./types').RunDetection>
    /** PrismML's latest Windows builds with sizes (reads GitHub; nothing is downloaded). */
    runtimeOptions(): Promise<import('./types').RuntimeOptions>
    /** Download and unpack a build, then set the runner's serverPath. Progress: 'progress' events (kind 'runtime'). */
    downloadRuntime(id: string, backend: import('./types').RuntimeBackend): Promise<import('./types').Runner>
    /** Built-in preset's files on Hugging Face with sizes and what's already downloaded (HEAD only). */
    modelDownloadInfo(id?: string): Promise<import('./types').ModelDownloadInfo>
    /** Download (resuming a partial file) and set the runner's model and projector. Progress: kind 'model'. */
    downloadModel(id: string): Promise<import('./types').Runner>
    /** Apply the packaged optimized llama.cpp preset (.ini) settings to a built-in runner (keeps paths/device/port). */
    applyPreset(id: string): Promise<import('./types').Runner>
    cancelDownload(id: string): Promise<void>
    /** What the runner's model file says about itself: trained context, context-cache size per token, reasoning. */
    modelMeta(id: string): Promise<import('./types').ModelMeta | null>
    /** This PC's GPUs and memory (cached; refresh to look again). */
    hardware(refresh?: boolean): Promise<import('./types').Hardware>
    /** Installed llama.cpp builds, the one in use, and the latest releases once checked. */
    engines(): Promise<import('./types').EnginesState>
    /** Look up the newest official and PrismML builds on GitHub. */
    checkEngines(): Promise<import('./types').EnginesState>
    /** Download the newest build and use it; runners on an older build of the same kind move to it. Progress: kind 'engine', id 'engine-<flavour>'. */
    installEngine(flavour: import('./types').EngineFlavour, backend: import('./types').EngineBackend): Promise<import('./types').EnginesState>
    useEngine(flavour: import('./types').EngineFlavour, backend: import('./types').EngineBackend): Promise<import('./types').EnginesState>
    setEngineAutoCheck(on: boolean): Promise<import('./types').EnginesState>
    /** Delete an installed build Cloth downloaded (not the one in use, nor one a running model uses). */
    removeEngine(path: string): Promise<import('./types').EnginesState>
    /** CPU, memory and GPU memory in use now, with the local models that are loaded. */
    usage(): Promise<import('./types').SystemUsage>
    /** .gguf files in Cloth's models folder (Hugging Face downloads and files put there by hand). */
    localModelFiles(): Promise<import('./types').LocalModelFile[]>
    /** Write a runner's output so far to a file in Cloth's logs folder and return its path (to open it). */
    saveLog(id: string): Promise<string>
    /** GGUF models on Hugging Face. */
    searchModels(query: string): Promise<import('./types').HubModel[]>
    /** A repo's sizes, each checked against this PC, one recommended. */
    hubFiles(repo: string, params: number | null): Promise<import('./types').HubFiles>
    /** A new runner for a Hugging Face model; its files download in the background (progress: kind 'model'). */
    addHubModel(input: { repo: string; quant: string; projector?: string | null; name?: string; params?: number | null }): Promise<import('./types').Runner>
    /** Moves an image model added as a llama.cpp runner to Lemonade; returns its Lemonade name. */
    setUpImageModel(id: string): Promise<string>
    /** Curated Featured local models (PrismML Bonsai 2/2.5 + Qwen 4 via Lemonade). */
    featured(): Promise<import('./types').FeaturedLocalModel[]>
    /** Smart disk import: routes standard/image GGUFs to Lemonade and PrismML ternary GGUFs to PrismML. */
    addLocalFile(input: { path: string; mmprojPath?: string | null; name?: string }): Promise<import('./types').LocalImportResult>
    /** Manually trigger migration of legacy non-PrismML llama.cpp runners into Lemonade. */
    migrateToLemonade(): Promise<import('./types').LemonadeMigrationResult>
    /** Models recently auto-migrated from legacy runners into Lemonade (for the dismissible banner). */
    migratedNotice(): Promise<{ runnerName: string; lemonadeName: string }[]>
    dismissMigratedNotice(): Promise<void>
  }
  /** A chat working in its own git worktree, on a branch of its own. */
  /** Squads (experimental): saved agents, one per role, that run Spec → Ship together. */
  squads: {
    list(): Promise<import('./squads').Squad[]>
    create(input: { name: string; extra?: import('./squads').SquadRole[] }): Promise<import('./squads').Squad>
    rename(id: string, name: string): Promise<import('./squads').Squad>
    addRole(id: string, role: import('./squads').SquadRole): Promise<import('./squads').Squad>
    removeRole(id: string, role: import('./squads').SquadRole, deleteAgent?: boolean): Promise<import('./squads').Squad>
    remove(id: string, deleteAgents?: boolean): Promise<void>
    /** Pitch a feature: a new chat in `workspace` running Spec → Ship with the squad. */
    talk(id: string, workspace: string, idea: string): Promise<ChatSession>
    /** A chat for a ceremony (estimate, stand-up, retro), with the squad in its instructions; send `message` from its box. */
    ritual(id: string, ritual: import('./squads').SquadRitual, workspace: string | null): Promise<{ chat: ChatSession; message: string }>
  }
  worktrees: {
    start(sessionId: string): Promise<import('./types').WorktreeStatus>
    status(sessionId: string): Promise<import('./types').WorktreeStatus>
    /** Merge back, open (or update) a pull request, keep the branch, or discard it. */
    finish(sessionId: string, action: import('./types').WorktreeFinish['action'], message?: string): Promise<import('./types').WorktreeFinish>
    /** Switch this chat's workspace to an existing git worktree belonging to its repository. */
    switch(sessionId: string, path: string): Promise<ChatSession>
  }
  containers: {
    status(force?: boolean): Promise<ContainerStatus>
    /** What a container chat changed in its copy, against the real folder. */
    changes(sessionId: string): Promise<ContainerChanges>
    /** Copy changes (all, or these paths) into the real folder. */
    apply(sessionId: string, paths?: string[]): Promise<ContainerChanges>
    /** Revert changes in the copy (all, or these paths). */
    discard(sessionId: string, paths?: string[]): Promise<ContainerChanges>
    /** Throw away the container (the copy stays); the next command starts a fresh one. */
    reset(sessionId: string): Promise<void>
    /** Servers listening in the chat's container, opened on this PC. */
    ports(sessionId: string): Promise<ContainerPort[]>
  }
  design: {
    list(): Promise<DesignSystem[]>
    create(draft?: Partial<DesignDraft>): Promise<DesignSystem>
    update(id: string, patch: Partial<DesignDraft>): Promise<DesignSystem>
    duplicate(id: string): Promise<DesignSystem>
    /** Projects following it stop doing so. */
    remove(id: string): Promise<void>
    /** A design proposed by a model from a description; not saved. */
    generate(input: { prompt: string; model: ModelRef; current?: DesignInput }): Promise<DesignDraft>
    /** Three different looks for a description, with words for its sample screen; not saved. */
    looks(input: { prompt: string; model: ModelRef; logoColor?: string | null; avoid?: string[] }): Promise<import('./design').DesignLooks>
    /** Writes DESIGN.md, tokens.css, tailwind.css and tokens.json into the folder. */
    export(id: string, folder: string): Promise<string[]>
    /** Every project with a folder and the state of the system's files in its design/ folder. */
    projects(designId: string): Promise<import('./design').DesignProjectSync[]>
    projectDiff(designId: string, projectId: string, path: string): Promise<string>
    /** Write files into a project's design/ folder; the project then follows the system. */
    writeProject(designId: string, projectId: string, paths: string[]): Promise<import('./design').DesignProjectSync>
  }
  projects: {
    list(): Promise<Project[]>
    create(input: ProjectInput): Promise<Project>
    /** Changing the folder moves the chats that were working in the old one. */
    update(id: string, patch: ProjectInput): Promise<Project>
    /** Its chats are kept (taken out of the project) unless deleteChats. */
    remove(id: string, opts?: { deleteChats?: boolean }): Promise<void>
  }
  /** Plans from Plan mode, saved as Markdown in the plans folder (~/.cloth/plans). */
  plans: {
    list(): Promise<import('./types').PlanFile[]>
    /** A plan's Markdown, without its front matter. */
    read(file: string): Promise<string>
    /** Show the plans folder (or one plan) in the file manager. */
    reveal(file?: string): Promise<void>
  }
  workflows: {
    list(): Promise<Workflow[]>
    get(id: string): Promise<Workflow>
    /** Run history and upcoming schedule for every automation, for the overview. */
    overview(): Promise<import('./types').WorkflowOverview>
    /** Automations that ran when files changed, until that trigger was retired (for a one-time notice). */
    retiredWatches(): Promise<string[]>
    dismissRetiredWatches(): Promise<void>
    remove(id: string): Promise<void>
    run(id: string, input?: unknown): Promise<WorkflowRun>
    cancel(runId: string): Promise<void>
    runs(id: string): Promise<WorkflowRun[]>
    validateCron(expr: string): Promise<{ ok: boolean; next: number | null; error?: string }>
    /** What exporting this automation as an app would include, and whether the toolchain is ready. */
    exportPreview(id: string): Promise<import('./flow-bundle').ExportPreview>
    /** Start exporting; progress arrives as 'export' events. Returns the export id. */
    exportStart(input: import('./flow-bundle').ExportInput): Promise<string>
    exportCancel(exportId: string): Promise<void>
    /**
     * Drafts an automation from a plain description with the default model: a name, a clear prompt, the
     * tools/servers/knowledge/skills it needs (only ones that exist), a schedule and a folder. Saves nothing.
     * Throws when no default model is set.
     */
    draftAutomation(description: string): Promise<import('./types').AutomationDraft>
    /** A new automation: a prompt, how often it runs and what it may use. */
    createAutomation(input: import('./types').AutomationInput & { name: string; automation: import('./types').Automation }): Promise<Workflow>
    /** Saves an automation; also how it's turned on or off (`cronEnabled`). */
    saveAutomation(id: string, input: import('./types').AutomationInput): Promise<Workflow>
    /** When an automation's check last looked (watching a page or an MCP tool), and its error. */
    watchState(id: string): Promise<{ checkedAt: number | null; error: string | null }>
    /** Run an automation's check now; it runs the automation if the answer changed. */
    checkNow(id: string): Promise<{ checkedAt: number | null; error: string | null }>
    /** Resume a paused (`waiting`) or failed workflow run from its saved checkpoint. */
    resumeRun(runId: string, decision?: { approved: boolean; note?: string; output?: unknown }): Promise<WorkflowRun>
    /** Trigger a workflow via webhook payload with optional secret check. */
    triggerWebhook(id: string, payload: unknown, opts?: { secret?: string }): Promise<WorkflowRun>
  }
  /** Scoped durable memory hierarchy (global / project / repo / agent) backed by SQLite + FTS5. */
  memories: {
    list(scope: 'global' | 'project' | 'repo' | 'agent', scopeId: string, limit?: number): Promise<import('../main/agent/memory-store').MemoryRecord[]>
    search(opts: { query?: string; scopes?: { scope: 'global' | 'project' | 'repo' | 'agent'; scopeId: string }[]; scope?: 'global' | 'project' | 'repo' | 'agent'; limit?: number }): Promise<import('../main/agent/memory-store').MemoryRecord[]>
    save(input: { scope: 'global' | 'project' | 'repo' | 'agent'; scopeId: string; content: string; tags?: string[]; sourceSession?: string | null }): Promise<import('../main/agent/memory-store').MemoryRecord>
    delete(id: string): Promise<boolean>
  }
  /** Built-in Eval Suite & Side-by-Side Model Arena Runner. */
  evals: {
    history(): Promise<import('../main/evals').EvalSuiteReport[]>
    runSuite(input: { name: string; models: ModelRef[]; cases: import('../main/evals').EvalCase[]; judgeModel?: ModelRef | null; temperature?: number; maxTokens?: number }): Promise<import('../main/evals').EvalSuiteReport>
    compareModels(input: { prompt: string; system?: string; models: ModelRef[]; judgeModel?: ModelRef | null; temperature?: number; maxTokens?: number }): Promise<import('../main/evals').ArenaComparison>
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
    rotateToken(): Promise<McpStatus>
    /** External servers Cloth connects to (configs live in settings.mcpClients). */
    clients(): Promise<import('./types').McpClientStatus[]>
    clientPresets(): Promise<import('./types').McpPreset[]>
    /** Servers in the official MCP Registry matching a name, with the ways each can run. */
    registrySearch(query: string): Promise<import('./mcp-registry').McpRegistryServer[]>
    startClient(id: string): Promise<import('./types').McpClientStatus>
    stopClient(id: string): Promise<void>
    /** Sign in to a server that asks for it (OAuth in the browser), then connect. */
    signInClient(id: string): Promise<import('./types').McpClientStatus>
    /** Forget the server's sign-in and disconnect. */
    signOutClient(id: string): Promise<void>
    /** Recent calls Cloth made to external servers, newest first. */
    externalCalls(): Promise<import('./types').McpCallLog[]>
    /** Call one of a server's tools directly (the Tools page's Try it). */
    callTool(id: string, tool: string, args: Record<string, unknown>): Promise<ToolRunResult>
  }
  /** Swatches: pages chats publish, opened in Cloth and (with network sharing on) on other devices. */
  swatches: {
    list(): Promise<import('./swatches').Swatch[]>
    content(id: string, version?: number): Promise<string>
    /** Save edited source as a new version (vN+1) of an existing swatch. */
    updateContent(id: string, content: string): Promise<import('./swatches').Swatch>
    /** Saved version numbers for a swatch or mockup, oldest first. */
    versions(id: string): Promise<number[]>
    links(id: string): Promise<import('./swatches').SwatchLink[]>
    /** A new secret in its link: the old links stop working. */
    newLink(id: string): Promise<import('./swatches').SwatchLink[]>
    rename(id: string, title: string): Promise<import('./swatches').Swatch>
    remove(id: string): Promise<void>
    status(): Promise<import('./swatches').SwatchServerStatus>
    /** Save it as a file where the person picks; false when they cancelled. */
    saveAs(id: string, version?: number): Promise<boolean>
    /** Render a non-mockup swatch to PNG and save where the user picks; false when cancelled. */
    exportPng(id: string, version?: number): Promise<boolean>
    /** A mockup at a version (default: the latest): its boards without their markup. */
    mockup(id: string, version?: number): Promise<import('./swatches').MockupInfo>
    /** The picture on its library card (a mockup's first board, or the page rendered) as a data URL, null until made (a 'thumbs' event follows). */
    cover(id: string): Promise<string | null>
    /** Each board's thumbnail as a data URL, null until made (a 'thumbs' event follows). */
    thumbs(id: string, version?: number): Promise<Record<string, string | null>>
    /** Save boards as PNGs (one board: a file; several: a folder), with tweak values by board. False when cancelled. */
    exportBoards(id: string, opts: { names: string[]; version?: number; tweaks?: Record<string, Record<string, unknown>> }): Promise<boolean>
  }
  /** Phone app: pairing on the desktop; file browsing and image bytes for the phone. */
  remote: {
    status(): Promise<RemoteStatus>
    pair(): Promise<RemotePairing>
    cancelPairing(deviceId: string): Promise<RemoteStatus>
    revoke(deviceId: string): Promise<RemoteStatus>
    rename(deviceId: string, name: string): Promise<RemoteStatus>
    /** Drives / home folders to start browsing from. */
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
  /** Computer use is missing a macOS permission. */
  computer: { kind: 'screen' | 'accessibility'; text: string }
  updates: import('./types').UpdateStatus
  boards: import('./boards').BoardEvent
  swatches: import('./swatches').SwatchEvent
  /** The chat background or the saved themes changed (the agent's chat_theme tool, or Settings). */
  themes: { type: 'changed' }
  /** A language server install's progress (fraction null = no percentage to show). */
  languageServers: { id: import('./onboarding').LanguageId; text: string; fraction: number | null }
  /** A formatter or linter install's progress. */
  formatters: { id: import('./formatters').FormatToolId; text: string; fraction: number | null }
  /** A file in the config folder (~/.cloth) was changed by hand: settings, MCP servers or agents. */
  settings: { type: 'changed' }
  /** Live file changes in a chat's workspace folder (for the Files and Git side panels). */
  panel: { type: 'files-changed'; sessionId: string; paths: string[] }
  /** Interactive OAuth sign-in events for built-in ModelRuntime providers. */
  providers: import('./types').ProviderEvent
  /** Lemonade Server status, logs, and download progress. */
  lemonade: import('./types').LemonadeEvent
}
