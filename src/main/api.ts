import { currentBranch } from './panel/git'
import { warned } from '@shared/failures'
import { listPlans, PLANS_DIR, readPlan } from './agent/plans'
import { SQUAD_RITUALS } from '@shared/squads'
import { squadPrompt } from './agent/squads'
import { certificateInfo, checkNetwork, saveSystemCertificate } from './web/trust'
import { formatterStatuses, installFormatter, INSTALLABLE, uninstallFormatter, type InstallableFormatter } from './agent/formatter-install'
import { runOpenSpec } from './agent/openspec'
import { chatsJson, chatsMarkdown } from './agent/chat-export'
import { readPickedFiles } from './agent/attachments'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, dialog, shell, BrowserWindow } from 'electron'
import { MCP_PRESETS, mcpToolName } from './mcp/client'
import { searchMcpRegistry } from './mcp/registry'
import type { ClothApi } from '@shared/api'
import type { McpClientConfig, Provider, Settings, ToolRunResult } from '@shared/types'
import { mapClient, mapSecrets, masker, restoreClient } from './core/secret-fields'
import { scheduleReset } from './core/reset'
import { watchSending } from './core/sent-log'
import { startAppearance } from './appearance'
import { backupApi, privacyApi } from './backup-api'
import { swatchFileName } from '@shared/swatches'
import { editorLink } from '@shared/remote'
import { copyCode, copyLink } from '@shared/settings-copy'
import { copyFile, writeFile } from 'node:fs/promises'
import type { Services } from './services'
import { checkFreshness, updateChanged } from './rag/freshness'
import { turnOnMeaning } from './rag/meaning'
import { readLookFromFolder } from './design/read-code'
import { AGENT_PACK_EXT } from '@shared/agent-pack'
import { validateCron } from './workflows/workflows'
import { loginItemsAvailable } from './login-item'
import { SampleBoards } from './boards/sample'
import { describeBuiltins } from './agent/tools'
import { openPermissionPane } from './computer/host'
import { globalRulesDir } from './agent/rules'
import { languageServers, OnboardingService, scanFolder } from './onboarding'
import { findOnPath, PATH_SERVERS } from './agent/lsp'
import { installServer, uninstallServer, type InstallableServer } from './agent/lsp-install'

const maskSettings = (st: Settings): Settings => ({ ...st, mcpClients: st.mcpClients.map((c) => mapClient(c, masker)) })
const maskProvider = (p: Provider): Provider => ({ ...p, headers: mapSecrets(p.headers, masker) })

function restoreSettings(s: Services, patch: Partial<Settings>): Partial<Settings> {
  if (!patch.mcpClients) return patch
  const saved = s.settings.get().mcpClients
  const presets = MCP_PRESETS
  const known = (c: McpClientConfig) => [saved.find((x) => x.id === c.id), presets.find((p) => p.name === c.name)].filter((x): x is NonNullable<typeof x> => !!x)
  return { ...patch, mcpClients: patch.mcpClients.map((c) => restoreClient(c, known(c))) }
}

function serverFor(id: string): InstallableServer {
  const key = (Object.keys(PATH_SERVERS) as InstallableServer[]).find((k) => PATH_SERVERS[k].language === id)
  if (!key) throw new Error('Cloth installs language servers for Go, Rust, C/C++ and Java; this language’s server ships with Cloth or has none yet')
  return key
}

const formattersDir = (s: Services) => join(s.ctx.dataDir, 'formatters')

export function createApi(s: Services): ClothApi {
  const sample = new SampleBoards(s.ctx)
  const onboarding = new OnboardingService(s)
  if (process.type === 'browser') {
    watchSending(s)
    startAppearance(s.settings, () => s.ctx.emit('settings', { type: 'changed' }))
  }
  return {
    app: {
      info: async () => ({
        version: app.getVersion(),
        dataDir: s.ctx.dataDir,
        configDir: s.ctx.configDir,
        skillsDir: s.ctx.skillsDir,
        rulesDir: globalRulesDir(s.ctx.configDir),
        configProblems: s.settings.files.listProblems(),
        platform: process.platform,
        canOpenAtLogin: loginItemsAvailable(),
        electron: process.versions.electron,
        node: process.versions.node
      }),
      pickPaths: async ({ directory, multiple, title, filters }) => {
        const win = BrowserWindow.getFocusedWindow()
        const props: ('openFile' | 'openDirectory' | 'multiSelections')[] = [directory ? 'openDirectory' : 'openFile']
        if (multiple) props.push('multiSelections')
        const opts = { title, properties: props, ...(filters?.length && !directory ? { filters } : {}) }
        const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
        return res.canceled ? [] : res.filePaths
      },
      pickAttachments: async () => {
        const win = BrowserWindow.getFocusedWindow()
        const props: ('openFile' | 'openDirectory' | 'multiSelections')[] = process.platform === 'darwin' ? ['openFile', 'openDirectory', 'multiSelections'] : ['openFile', 'multiSelections']
        const opts = { title: 'Attach files', properties: props }
        const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
        return res.canceled ? [] : readPickedFiles(res.filePaths)
      },
      certificateInfo: async (path) => certificateInfo(path),
      showInFolder: async (path) => shell.showItemInFolder(path),
      openPath: async (path) => {
        await shell.openPath(path)
      },
      openExternal: async (url) => {
        if (/^https?:\/\//.test(url)) await shell.openExternal(url)
      },
      openPrivacySettings: async (kind) => openPermissionPane(kind === 'accessibility' ? 'accessibility' : 'screen'),
      reset: async (opts) => {
        scheduleReset(s.ctx.dataDir, { keepModels: opts?.keepModels === true })
        setTimeout(() => {
          app.relaunch()
          app.quit()
        }, 300)
      }
    },
    settings: {
      get: async () => maskSettings(s.settings.get()),
      update: async (patch) => maskSettings(s.settings.update(restoreSettings(s, patch)))
    },
    backup: backupApi(s),
    privacy: privacyApi(s),
    network: {
      check: () => checkNetwork(),
      useSystemCertificate: async (fingerprint) => maskSettings(s.settings.update({ webCaCertPath: saveSystemCertificate(fingerprint, s.ctx.dataDir) }))
    },
    providers: {
      presets: async () => s.providers.presets(),
      list: async () => s.providers.list().map(maskProvider),
      create: async (input) => maskProvider(s.providers.create(input)),
      update: async (id, input) => maskProvider(s.providers.update(id, input)),
      remove: async (id) => s.providers.remove(id),
      test: (id) => s.providers.test(id),
      check: (input) => s.providers.check(input),
      refreshModels: async (id) => maskProvider(await s.providers.refreshModels(id)),
      setModels: async (id, models) => maskProvider(s.providers.setModels(id, models)),
      ping: async (ref) => {
        const started = Date.now()
        try {
          const { text } = await s.providers.complete(ref, { prompt: 'Reply with the single word: pong', maxTokens: 64, temperature: 0 })
          return { ok: true, text: text.trim(), latencyMs: Date.now() - started }
        } catch (err) {
          return { ok: false, text: err instanceof Error ? err.message : String(err), latencyMs: Date.now() - started }
        }
      },
      detect: () => s.providers.detect(),
      oauthProviders: () => s.providers.oauthProviders(),
      loginOAuth: async (providerId) => maskProvider(await s.providers.loginOAuth(providerId)),
      submitOAuthInput: async (promptId, value) => s.providers.submitOAuthInput(promptId, value),
      cancelOAuth: async (providerId) => s.providers.cancelOAuth(providerId),
      logoutOAuth: (providerId) => s.providers.logoutOAuth(providerId)
    },
    lemonade: {
      status: async () => s.lemonade.status(),
      refreshStatus: () => s.lemonade.refreshStatus(),
      config: async () => s.lemonade.config(),
      configure: async (patch) => s.lemonade.configure(patch),
      install: () => s.lemonade.install(),
      installInfo: () => s.lemonade.installInfo(),
      cancelInstall: async () => s.lemonade.cancelInstall(),
      start: () => s.lemonade.start(),
      stop: () => s.lemonade.stop(),
      logs: async () => s.lemonade.logsOf(),
      systemInfo: () => s.lemonade.systemInfo(),
      models: (showAll) => s.lemonade.models(showAll),
      pull: (input) => s.lemonade.pull(input),
      addImageModel: (input) => s.lemonade.addImageModel(input),
      addHubModel: (input) => s.lemonade.addHubModel(input),
      registerLocalGguf: (input) => s.lemonade.registerLocalGguf(input),
      cancelPull: async (modelName) => s.lemonade.cancelPull(modelName),
      load: (input) => s.lemonade.load(input),
      unload: (modelName) => s.lemonade.unload(modelName),
      deleteModel: (modelName) => s.lemonade.deleteModel(modelName)
    },
    rag: {
      collections: async () => s.rag.listCollections(),
      createCollection: async (input) => s.rag.createCollection(input),
      updateCollection: async (id, patch) => s.rag.updateCollection(id, patch),
      deleteCollection: async (id) => s.rag.deleteCollection(id),
      documents: async (id) => s.rag.listDocuments(id),
      syncSource: (id, source) => s.rag.syncSource(id, source),
      chunks: async (docId) => s.rag.getChunks(docId),
      deleteDocument: async (id) => s.rag.deleteDocument(id),
      reindexDocument: (id) => s.rag.reindexDocument(id),
      ingestPaths: (id, paths) => s.rag.ingestPaths(id, paths),
      ingestUrl: (input) => s.rag.ingestUrl(input),
      ingestText: (id, title, text) => s.rag.ingestText(id, title, text),
      embedMissing: (id) => s.rag.embedMissing(id),
      search: (input) => s.rag.search(input),
      ask: (input) => s.rag.ask(input),
      freshness: (id) => checkFreshness(s.ctx, id),
      updateChanged: (id) => updateChanged(s.ctx, s.rag, id),
      turnOnMeaning: (ref) => turnOnMeaning(s, ref),
      loadExamples: () => s.examples.load()
    },
    tools: {
      draft: async (description) => s.custom.draft(description),
      usedBy: async () => toolUsers(s),
      builtins: async () => describeBuiltins(),
      list: async () => s.custom.list(),
      create: async (input) => s.custom.create(input),
      update: async (id, input) => s.custom.update(id, input),
      setEnabled: async (id, enabled) => s.custom.setEnabled(id, enabled),
      approve: async (id, seen) => s.custom.approve(id, seen),
      remove: async (id) => s.custom.remove(id),
      test: (tool, args) => s.custom.test(tool, args)
    },
    web: {
      status: async () => s.web.status(),
      search: (query, opts) => s.web.search(query, opts),
      startSearxng: async () => {
        await s.web.searxng.ensure(s.settings.get().webCaCertPath)
        return s.web.status()
      },
      stopSearxng: async () => {
        await s.web.searxng.stop()
        return s.web.status()
      }
    },
    skills: {
      list: () => s.skills.list(),
      get: (name) => s.skills.get(name),
      create: (input) => s.skills.create(input),
      update: (name, input) => s.skills.update(name, input),
      remove: (name) => s.skills.remove(name),
      readFile: (name, path) => s.skills.readFile(name, path),
      writeFile: (name, path, content) => s.skills.writeFile(name, path, content),
      generate: (input) => s.skills.generate(input),
      discover: (extra) => s.skills.discover(extra),
      importFrom: (path, overwrite) => s.skills.importFrom(path, overwrite),
      exportTo: (name, target) => s.skills.exportTo(name, target),
      knownSources: async () => s.skills.knownSources(),
      registrySearch: (q) => s.registry.search(q),
      registryPreview: (id) => s.registry.preview(id),
      registryInstall: (id, overwrite) => s.registry.install(id, { overwrite }),
      registryCheckUpdate: (name) => s.registry.checkUpdate(name),
      registryUpdateDiff: (name) => s.registry.updateDiff(name),
      registryStatus: (name) => s.registry.status(name),
      registryAudits: (name, refresh) => s.registry.audits(name, { refresh }),
      registryLinkCandidates: (name) => s.registry.linkCandidates(name),
      registryLink: (name, id) => s.registry.link(name, id),
      registryUnlink: (name) => s.registry.unlink(name),
      registryUpdate: (name) => s.registry.update(name),
      insight: (name) => s.skillInsights.insight(name),
      usageAll: async () => s.skillInsights.usageAll(),
      groups: () => s.registry.groups(),
      saveTriggers: async (name, triggers) => s.skillInsights.saveTriggers(name, triggers),
      draftTriggers: (name, model) => s.skillInsights.draftTriggers(name, model),
      runTriggers: (name, model) => s.skillInsights.runTriggers(name, model),
      markReviewed: (name, reviewed) => s.skillInsights.markReviewed(name, reviewed),
      tryInChat: async (name) => {
        await s.skills.get(name)
        const chat = s.chat.create({})
        return s.chat.update(chat.id, { title: `Try ${name}`, skillsAlways: [name] })
      },
      dir: async () => s.ctx.skillsDir
    },
    panel: {
      root: async (id) => s.panel.root(id),
      list: (id, dir) => s.panel.list(id, dir),
      searchFiles: (id, query, includeDirs, limit) => s.panel.searchFiles(id, query, includeDirs, limit),
      read: (id, path) => s.panel.read(id, path),
      watchFiles: async (id) => s.panel.watchFiles(id),
      unwatchFiles: async (id) => s.panel.unwatchFiles(id),
      open: async (id, path) => {
        const err = await shell.openPath(s.panel.absolute(id, path))
        if (err) throw new Error(err)
      },
      reveal: async (id, path) => shell.showItemInFolder(s.panel.absolute(id, path)),
      terminals: async (id) => s.panel.terminals.list(id),
      openTerminal: (id, size) => s.panel.openTerminal(id, size),
      terminalBuffer: async (id) => s.panel.terminals.buffer(id),
      writeTerminal: async (id, data) => s.panel.terminals.write(id, data),
      resizeTerminal: async (id, cols, rows) => s.panel.terminals.resize(id, cols, rows),
      closeTerminal: async (id) => s.panel.terminals.kill(id),
      stopTerminal: async (id) => s.panel.terminals.stop(id),
      gitStatus: (id, repo) => s.panel.gitStatus(id, repo),
      gitRepos: (id) => s.panel.gitRepos(id),
      builds: (id) => s.panel.builds(id),
      openspec: async (id) => {
        const folder = s.chat.get(id).workspace
        if (!folder) return { initialised: false, changes: null, specs: null, error: 'This chat has no folder.' }
        if (!existsSync(join(folder, 'openspec'))) return { initialised: false, changes: null, specs: null, error: null }
        const [changes, specs] = await Promise.all([runOpenSpec(folder, ['list', '--json'], undefined, 30_000), runOpenSpec(folder, ['list', '--specs', '--json'], undefined, 30_000)])
        const parse = (r: { code: number | null; stdout: string }) => {
          try {
            return r.code === 0 ? JSON.parse(r.stdout) : null
          } catch {
            return null
          }
        }
        const failed = [changes, specs].find((r) => r.code !== 0)
        return { initialised: true, changes: parse(changes), specs: parse(specs), error: failed ? (failed.stderr || failed.stdout).trim().slice(0, 400) || 'openspec failed' : null }
      },
      gitInit: (id) => s.panel.gitInit(id),
      gitDiff: (id, path, staged, repo) => s.panel.gitDiff(id, path, staged, repo),
      gitStage: (id, paths, repo) => s.panel.gitStage(id, paths, repo),
      gitUnstage: (id, paths, repo) => s.panel.gitUnstage(id, paths, repo),
      gitDiscard: (id, paths, repo) => s.panel.gitDiscard(id, paths, repo),
      gitCommit: (id, message, all, repo) => s.panel.gitCommit(id, message, all, repo),
      gitLog: (id, repo) => s.panel.gitLog(id, repo),
      gitPush: (id, repo) => s.panel.gitPush(id, repo),
      gitPull: (id, repo) => s.panel.gitPull(id, repo),
      gitBranches: (id, repo) => s.panel.gitBranches(id, repo),
      gitWorktrees: (id, repo) => s.panel.gitWorktrees(id, repo),
      gitSwitch: (id, name, remote, repo) => s.panel.gitSwitch(id, name, remote, repo),
      gitCreateBranch: (id, name, repo) => s.panel.gitCreateBranch(id, name, repo),
      commitMessage: (id, all, repo) => s.panel.commitMessage(id, all, repo)
    },
    chat: {
      list: async () => s.chat.list(),
      create: async (config) => s.chat.create(config),
      sharedSkills: async () => s.chat.sharedSkills(),
      setSharedSkills: async (names, mode) => s.chat.setSharedSkills(names, mode),
      reorder: async (ids, clear) => s.chat.reorder(ids, clear),
      pin: async (id, on) => s.chat.pin(id, on),
      update: async (id, patch, opts) => {
        const share = opts?.local ? false : true
        const next = s.chat.update(id, s.chat.rememberPicks(id, patch), { share })
        if (patch.model) s.chat.refreshLimits(id, patch.model, true)
        return next
      },
      saveAsDefault: async (id) => s.chat.saveAsDefault(id),
      exportChats: async (ids, name) => {
        if (!ids.length) throw new Error('Pick a chat to export')
        const chats = ids.map((id) => ({ session: s.chat.get(id), messages: s.chat.messages(id) }))
        const safe = name.replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'chat'
        const win = BrowserWindow.getFocusedWindow()
        const opts = {
          title: ids.length === 1 ? 'Export chat' : `Export ${ids.length} chats`,
          defaultPath: `${safe}.json`,
          filters: [
            { name: 'JSON (everything, for keeping or tools)', extensions: ['json'] },
            { name: 'Markdown (readable)', extensions: ['md'] }
          ]
        }
        const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
        if (res.canceled || !res.filePath) return null
        const names = (key: 'agentId' | 'projectId', find: (id: string) => { name: string } | null) =>
          Object.fromEntries(chats.flatMap(({ session }) => (session[key] ? [[session[key], find(session[key]!)?.name ?? session[key]]] : [])))
        const text = /\.md$/i.test(res.filePath)
          ? chatsMarkdown(chats, { agents: names('agentId', (id) => s.agents.find(id)), projects: names('projectId', (id) => s.projects.find(id)) })
          : chatsJson(chats, app.getVersion())
        await writeFile(res.filePath, text, 'utf8')
        return res.filePath
      },
      setActive: async (id) => s.chat.setActiveDesktop(id),
      active: async () => s.chat.activeDesktop(),
      remove: async (id) => {
        s.panel.terminals.killSession(id)
        s.panel.unwatchFiles(id, true)
        s.chat.remove(id)
      },
      messages: async (id) => s.chat.messages(id),
      send: (id, text, skills, attachments, agents) => s.chat.send(id, text, skills ?? [], attachments ?? [], agents ?? []),
      resend: (id, messageId) => s.chat.resend(id, messageId),
      abort: async (id) => s.chat.abort(id),
      nudge: (id, input) => s.chat.nudge(id, input),
      unnudge: async (id, nudgeId) => s.chat.unnudge(id, nudgeId),
      nudges: async (id) => s.chat.nudges(id),
      rewind: async (id, messageId) => s.chat.rewind(id, messageId),
      fork: async (id, upToMessageId) => s.chat.fork(id, upToMessageId),
      running: async () => s.chat.runningIds(),
      allAttention: async () => s.chat.allAttention(),
      pendingApprovals: async (id) => s.chat.pendingApprovals(id),
      resolveApproval: async (approvalId, decision, reason) => s.chat.resolveApproval(approvalId, decision, reason),
      pendingQuestions: async (id) => s.chat.pendingQuestions(id),
      answerQuestion: async (questionId, answer) => s.chat.answerQuestion(questionId, answer),
      stuckOffer: async (id) => s.chat.stronger.get(id),
      askStronger: (id, offerId, model) => s.chat.stronger.ask(id, offerId, model),
      dismissStuck: async (id) => s.chat.stronger.dismiss(id),
      undoChange: (id, toolCallId, force) => s.chat.undoChange(id, toolCallId, force),
      retitle: (id) => s.chat.retitle(id, { force: true }),
      sideAsk: (id, question, history) => s.chat.sideAsk(id, question, history),
      compact: (id, instructions) => s.chat.compact(id, { instructions, splitTurns: true }),
      stripToolResults: async (id) => s.chat.stripToolResults(id),
      contextUsage: (id) => s.chat.contextUsage(id),
      setup: (id) => s.chat.setup(id),
      useAgent: async (id, agentId) => s.chat.useAgent(id, agentId),
      approvePlan: (id, mode) => s.chat.approvePlan(id, mode),
      startWorkflow: (id, idea, squadId) => s.chat.startWorkflow(id, idea, squadId),
      advanceWorkflow: (id) => s.chat.advanceWorkflow(id),
      setWorkflowAutonomous: async (id, on) => s.chat.setWorkflowAutonomous(id, on),
      stopWorkflow: async (id) => s.chat.stopWorkflow(id),
      searchSessions: async (query, opts) => s.sessionSearch.search(query, opts),
      blackboard: async (sessionId) => s.runtime.blackboard.read(sessionId)
    },
    agents: {
      activity: async () => s.agents.activity(),
      list: async () => s.agents.list(),
      create: async (input) => s.agents.create(input ?? {}),
      update: async (id, patch) => s.agents.update(id, patch),
      duplicate: async (id) => s.agents.duplicate(id),
      memory: async (id) => s.agents.readMemory(id),
      setMemory: async (id, text) => s.agents.writeMemory(id, text),
      remove: async (id) => s.agents.remove(id),
      history: async (id) => s.agents.history(id),
      deleted: async () => s.agents.deleted(),
      packChoices: (id) => s.agentPacks.choices(id),
      packSave: async (id, include) => {
        const opts = { title: 'Share this agent', defaultPath: `${s.agents.get(id).name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'agent'}.${AGENT_PACK_EXT}`, filters: [{ name: 'Cloth agent', extensions: [AGENT_PACK_EXT] }] }
        const win = BrowserWindow.getFocusedWindow()
        const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
        return res.canceled || !res.filePath ? null : s.agentPacks.write(id, include, res.filePath)
      },
      packPreview: (file) => s.agentPacks.preview(file),
      packAdd: (token) => s.agentPacks.add(token),
      rollback: async (id, version, note) => s.agents.rollback(id, version, { source: 'app', note: note ?? null }),
      setup: (id) => s.chat.agentSetup(id),
      draft: (description, model, thinking) => s.agents.draft(description, model, thinking),
      generate: (input) => s.agents.generate(input),
      rewrite: (instructions, request, model, thinking) => s.agents.rewrite(instructions, request, model, thinking)
    },
    updates: {
      status: async () => s.updates.get(),
      check: () => s.updates.check(),
      download: () => s.updates.download(),
      install: async () => s.updates.install()
    },
    deps: {
      list: () => s.deps.list(),
      refresh: () => s.deps.refresh()
    },
    onboarding: {
      scanFolder: (path) => scanFolder(path),
      languageServers: async (ids) => languageServers(ids, s.lsp.serversDir),
      installLanguageServer: async (id) => {
        const key = serverFor(id)
        await s.lsp.stopServer(key)
        await installServer(s.lsp.serversDir, key, {
          findOnPath,
          onProgress: (text, fraction) => s.ctx.emit('languageServers', { id, text, fraction })
        })
        return languageServers([id], s.lsp.serversDir)[0]
      },
      removeLanguageServer: async (id) => {
        const key = serverFor(id)
        await s.lsp.stopServer(key)
        await uninstallServer(s.lsp.serversDir, key)
        return languageServers([id], s.lsp.serversDir)[0]
      },
      formatters: async () => formatterStatuses(formattersDir(s)),
      installFormatter: async (id) => {
        if (!(INSTALLABLE as string[]).includes(id)) throw new Error('Cloth installs Ruff, Biome, golangci-lint and google-java-format; this one ships with Cloth or comes with its language')
        await installFormatter(formattersDir(s), id as InstallableFormatter, { onProgress: (text, fraction) => s.ctx.emit('formatters', { id, text, fraction }) })
        return formatterStatuses(formattersDir(s))
      },
      removeFormatter: async (id) => {
        if ((INSTALLABLE as string[]).includes(id)) await uninstallFormatter(formattersDir(s), id as InstallableFormatter)
        return formatterStatuses(formattersDir(s))
      },
      importSources: () => onboarding.sources(),
      importItems: (sel) => onboarding.importItems(sel),
      bestPractices: (input) => onboarding.bestPractices(input)
    },
    boards: {
      overview: async () => s.boards.overview(),
      sample: async () => sample.state(),
      playSample: async (action) => sample.play(action),
      restoreSample: async () => sample.restore(),
      connect: (input) => s.boardHub.connect(input),
      disconnect: () => s.boardHub.disconnect(),
      open: (kind, id) => s.boardHub.open(kind, id),
      saveSettings: async (projectId, patch) => s.boards.saveSettings(projectId, patch),
      sync: async () => {
        await s.boards.sync()
        return s.boards.overview()
      },
      createTicket: (input) => s.boards.createTicket(input),
      handToAgents: async (id, agents) => s.boards.handToAgents(id, agents),
      pause: async (id) => s.boards.pause(id),
      resume: async (id) => s.boards.resume(id),
      stopAgents: async (id) => s.boards.stopAgents(id),
      docs: async (id) => s.boards.docs(id),
      changes: (id) => s.boards.changes(id),
      answer: async (id, answers) => s.boards.answer(id, answers),
      sendBack: async (id, note) => s.boards.sendBack(id, note),
      fixChecks: async (id) => s.boards.fixChecks(id),
      answerFeedback: async (id) => s.boards.answerFeedback(id),
      details: async (id) => s.boards.details(id),
      editDetails: async (id, edit) => s.boards.editDetails(id, edit),
      github: async () => s.boards.github(),
      createProject: (name, key) => s.boards.createProject(name, key),
      renameProject: (id, name) => s.boards.renameProject(id, name),
      setProjectKey: (id, key) => s.boards.setProjectKey(id, key),
      deleteProject: (id) => s.boards.deleteProject(id),
      setGoal: (id, goal) => s.boards.setGoal(id, goal),
      applyChanges: (id) => s.boards.applyChanges(id),
      finish: (id) => s.boards.finish(id),
      closeTicket: (id) => s.boards.closeTicket(id),
      deleteTicket: (id) => s.boards.deleteTicket(id),
      links: async () => s.boardHub.links(),
      linkChatProject: (id) => s.boards.linkChatProject(id),
      unlinkChatProject: async (id) => s.boards.unlinkChatProject(id)
    },
    runs: {
      list: async () => s.runs.list(),
      status: async () => s.runs.status(),
      create: async (input) => s.runs.create(input),
      update: async (id, patch) => s.runs.update(id, patch),
      remove: (id) => s.runs.remove(id),
      start: (id) => s.runs.start(id),
      stop: (id) => s.runs.stop(id),
      logs: async (id) => s.runs.logsOf(id),
      devices: (id) => s.runs.devices(id),
      detect: async () => s.runs.detect(),
      runtimeOptions: () => s.runs.runtimeOptions(),
      downloadRuntime: (id, backend) => s.runs.downloadRuntime(id, backend),
      modelDownloadInfo: (id) => s.runs.modelDownloadInfo(id),
      downloadModel: (id) => s.runs.downloadModel(id),
      applyPreset: async (id) => s.runs.applyPreset(id),
      cancelDownload: async (id) => s.runs.cancelDownload(id),
      modelMeta: async (id) => s.runs.modelMeta(id),
      hardware: (refresh) => s.runs.hardware(refresh),
      engines: async () => s.runs.engines(),
      checkEngines: () => s.runs.checkEngines(),
      installEngine: (flavour, backend) => s.runs.installEngine(flavour, backend),
      useEngine: async (flavour, backend) => s.runs.useEngine(flavour, backend),
      setEngineAutoCheck: async (on) => s.runs.setEngineAutoCheck(on),
      removeEngine: (path) => s.runs.removeEngine(path),
      usage: async () => s.runs.usage(),
      localModelFiles: async () => s.runs.localModelFiles(),
      saveLog: (id) => s.runs.saveLog(id),
      searchModels: (query) => s.runs.searchModels(query),
      hubFiles: (repo, params) => s.runs.hubFiles(repo, params),
      addHubModel: (input) => s.runs.addHubModel(input),
      setUpImageModel: (id) => s.runs.setUpImageModel(id),
      featured: async () => s.runs.featuredModels(),
      addLocalFile: (input) => s.runs.addLocalFile(input),
      migrateToLemonade: () => s.runs.migrateStandardRunnersToLemonade(),
      migratedNotice: async () => s.runs.migratedNotice(),
      dismissMigratedNotice: async () => s.runs.dismissMigratedNotice()
    },
    containers: {
      status: (force) => s.containers.status(force),
      changes: async (sessionId) => s.containers.changes(sessionId, s.chat.get(sessionId).workspace),
      apply: async (sessionId, paths) => s.containers.apply(sessionId, paths, s.chat.get(sessionId).workspace),
      discard: async (sessionId, paths) => s.containers.discard(sessionId, paths, s.chat.get(sessionId).workspace),
      reset: (sessionId) => s.containers.reset(sessionId),
      ports: async (sessionId) => s.ports.list(sessionId)
    },
    design: {
      list: async () => s.designs.list(),
      create: async (draft) => s.designs.create(draft ?? {}),
      update: async (id, patch) => s.designs.update(id, patch),
      duplicate: async (id) => s.designs.duplicate(id),
      remove: async (id) => s.designs.remove(id),
      generate: (input) => s.designs.generate(input),
      looks: (input) => s.designs.looks(input),
      readFolder: (folder) => readLookFromFolder(folder),
      projects: (designId) => s.designs.projectSync(designId),
      projectDiff: (designId, projectId, path) => s.designs.projectDiff(designId, projectId, path),
      writeProject: (designId, projectId, paths) => s.designs.writeProject(designId, projectId, paths),
      export: (id, folder) => s.designs.export(id, folder)
    },
    projects: {
      list: async () => s.projects.list(),
      create: async (input) => s.projects.create(input),
      update: async (id, patch) => s.projects.update(id, patch),
      branch: async (id) => {
        const folder = s.projects.list().find((p) => p.id === id)?.folder
        return folder ? currentBranch(folder) : null
      },
      remove: async (id, opts) => s.projects.remove(id, opts ?? {})
    },
    squads: {
      list: async () => s.squads.list(),
      create: async (input) => s.squads.create(input),
      rename: async (id, name) => s.squads.rename(id, name),
      addRole: async (id, role) => s.squads.addRole(id, role),
      removeRole: async (id, role, del) => s.squads.removeRole(id, role, del),
      remove: async (id, del) => s.squads.remove(id, del),
      talk: async (id, workspace, idea) => {
        const squad = s.squads.get(id)
        if (!idea.trim()) throw new Error('Pitch the feature first')
        const chat = s.chat.create({ workspace })
        s.chat.update(chat.id, { title: `${squad.name}: ${idea.trim().slice(0, 50)}` })
        void s.chat.startWorkflow(chat.id, idea, id).catch((err) => s.ctx.log('squads', `couldn't start ${squad.name}: ${err instanceof Error ? err.message : String(err)}`))
        return s.chat.get(chat.id)
      },
      ritual: async (id, ritual, workspace) => {
        const squad = s.squads.get(id)
        const r = SQUAD_RITUALS[ritual]
        if (!r) throw new Error('Unknown ceremony')
        const prompt = squadPrompt(s.ctx.kv, s.agents, id, null) ?? ''
        const made = s.chat.create({ workspace, systemPrompt: prompt })
        const chat = s.chat.update(made.id, { title: `${squad.name}: ${r.label}` })
        return { chat, message: r.message(squad.name) }
      }
    },
    worktrees: {
      start: (id) => s.worktrees.start(id),
      status: (id) => s.worktrees.status(id),
      finish: (id, action, message) => s.worktrees.finish(id, action, message),
      switch: (id, path) => s.worktrees.switch(id, path)
    },
    plans: {
      list: async () => listPlans(join(s.ctx.configDir, PLANS_DIR)),
      read: async (file) => readPlan(join(s.ctx.configDir, PLANS_DIR), file),
      reveal: async (file) => {
        const dir = join(s.ctx.configDir, PLANS_DIR)
        mkdirSync(dir, { recursive: true })
        if (file && /^[\w.-]+\.md$/i.test(file)) shell.showItemInFolder(join(dir, file))
        else await shell.openPath(dir)
      }
    },
    workflows: {
      createAutomation: async (input) => s.workflows.createAutomation(input),
      draftAutomation: (description) => s.workflows.draftAutomation(description),
      saveAutomation: async (id, input) => s.workflows.saveAutomation(id, input),
      watchState: async (id) => s.workflows.watchState(id),
      retiredWatches: async () => s.workflows.retiredWatches(),
      dismissRetiredWatches: async () => s.workflows.dismissRetiredWatches(),
      checkNow: (id) => s.workflows.checkNow(id),
      runMissed: async (id) => s.workflows.runMissed(id),
      skipMissed: async (id) => s.workflows.skipMissed(id),
      overview: async () => s.workflows.overview(),
      list: async () => s.workflows.list(),
      get: async (id) => s.workflows.get(id),
      remove: async (id) => s.workflows.remove(id),
      run: async (id, input) => s.workflows.startRun(id, input, 'manual'),
      cancel: async (runId) => s.workflows.cancel(runId),
      runs: async (id) => s.workflows.runs(id),
      validateCron: async (expr) => validateCron(expr),
      exportPreview: (id) => s.exporter.preview(id),
      exportStart: async (input) => s.exporter.start(input),
      exportCancel: async (exportId) => s.exporter.cancel(exportId),
      resumeRun: (runId, decision) => s.workflows.resumeRun(runId, decision),
      triggerWebhook: async (id, payload, opts) => s.workflows.triggerWebhook(id, payload, opts)
    },
    memories: {
      list: async (scope, scopeId, limit) => s.memories.list(scope, scopeId, limit),
      search: async (opts) => s.memories.withOrigin(s.memories.search(opts)),
      recent: async (since) => s.memories.withOrigin(s.memories.savedByCloth(since)),
      count: async () => s.memories.count(),
      update: async (id, patch) => s.memories.withOrigin([s.memories.update(id, patch)])[0],
      save: async (input) => s.memories.save(input),
      delete: async (id) => s.memories.delete(id)
    },
    agentCheck: {
      results: async () => s.agentCheck.results(),
      active: async () => s.agentCheck.active(),
      run: (model) => s.agentCheck.run(model),
      cancel: async (model) => s.agentCheck.cancel(model)
    },
    evals: {
      sets: async () => s.evals.sets(),
      saveSet: async (input) => s.evals.saveSet(input),
      removeSet: async (id) => s.evals.removeSet(id),
      cancel: async () => s.evals.cancel(),
      history: async () => s.evals.history(),
      runSuite: (input) => s.evals.runSuite(input),
      compareModels: (input) => s.evals.compareModels(input)
    },
    dashboard: {
      stats: (range) => s.dashboard.stats(range),
      clearUsage: async () => {
        s.ctx.db.exec('DELETE FROM usage_events')
      }
    },
    images: {
      defaultModel: async () => s.images.defaultModel(),
      generate: async (input) => {
        const img = await s.providers.usage.run({ source: 'other' }, () => s.images.generate(input))
        return { id: img.id, status: 'complete', prompt: img.prompt, revisedPrompt: img.revisedPrompt, size: img.size, width: img.width, height: img.height, model: img.model }
      },
      open: async (id) => {
        const f = await s.images.file(id)
        if (f) await shell.openPath(f.file)
      },
      saveAs: async (id) => {
        const f = await s.images.file(id)
        if (!f) throw new Error('Image not found')
        const ext = f.file.split('.').pop() ?? 'png'
        const win = BrowserWindow.getFocusedWindow()
        const opts = { title: 'Save image', defaultPath: `cloth-image.${ext}`, filters: [{ name: 'Image', extensions: [ext] }] }
        const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
        if (res.canceled || !res.filePath) return null
        await copyFile(f.file, res.filePath)
        return res.filePath
      }
    },
    mcp: {
      status: async () => s.mcp.status(),
      callTool: (id, tool, args) => timedRun(() => s.mcpClients.call(id, tool, args)),
      restart: () => s.mcp.restart(),
      connectApp: async (input) => s.mcp.connectApp(input),
      disconnectApp: async (id) => s.mcp.disconnectApp(id),
      setAppAccess: async (id, can) => s.mcp.setAppAccess(id, can),
      clients: async () => s.mcpClients.status(),
      clientPresets: async () => MCP_PRESETS.map((p) => mapClient(p, masker)),
      registrySearch: (query) => searchMcpRegistry(query),
      startClient: (id) => s.mcpClients.start(id),
      stopClient: (id) => s.mcpClients.stop(id),
      signInClient: (id) => s.mcpClients.signIn(id),
      signOutClient: (id) => s.mcpClients.signOut(id),
      externalCalls: async () => s.mcpClients.calls()
    },
    swatches: {
      list: async () => s.swatches.list(),
      content: async (id, version) => s.swatches.content(id, version),
      updateContent: async (id, content) => s.swatches.publish({ id, content }),
      versions: async (id) => s.swatches.listVersions(id),
      links: async (id) => s.swatches.links(id),
      newLink: async (id) => s.swatches.newLink(id),
      rename: async (id, title) => s.swatches.rename(id, title),
      remove: async (id) => s.swatches.remove(id),
      status: async () => s.swatches.status(),
      saveAs: async (id, version) => {
        const sw = s.swatches.get(id)
        const win = BrowserWindow.getFocusedWindow()
        const opts = { title: 'Save swatch', defaultPath: swatchFileName(sw) }
        const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
        if (res.canceled || !res.filePath) return false
        await writeFile(res.filePath, s.swatches.content(id, version))
        return true
      },
      exportPng: async (id, version) => {
        const sw = s.swatches.get(id)
        const win = BrowserWindow.getFocusedWindow()
        const base = swatchFileName({ title: sw.title, format: 'html' }).replace(/\.html$/, '')
        const opts = { title: 'Export swatch as PNG', defaultPath: `${base}.png`, filters: [{ name: 'PNG Image', extensions: ['png'] }] }
        const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
        if (res.canceled || !res.filePath) return false
        const png = await s.swatches.renderSwatchPng(id, version)
        await writeFile(res.filePath, png)
        return true
      },
      mockup: async (id, version) => s.swatches.mockup(id, version),
      cover: async (id) => s.swatches.cover(id),
      thumbs: async (id, version) => s.swatches.thumbs(id, version),
      exportBoards: async (id, opts) => {
        const info = s.swatches.mockup(id, opts.version)
        const names = opts.names.filter((n) => info.boards.some((b) => b.name === n))
        if (!names.length) throw new Error('Pick a board to export')
        const win = BrowserWindow.getFocusedWindow()
        const base = swatchFileName({ title: s.swatches.get(id).title, format: 'html' }).replace(/\.html$/, '')
        let files: { name: string; path: string }[]
        if (names.length === 1) {
          const o = { title: 'Export board', defaultPath: `${base}-${names[0]}.png`, filters: [{ name: 'PNG image', extensions: ['png'] }] }
          const res = win ? await dialog.showSaveDialog(win, o) : await dialog.showSaveDialog(o)
          if (res.canceled || !res.filePath) return false
          files = [{ name: names[0], path: res.filePath }]
        } else {
          const o = { title: 'Export boards to a folder', properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] }
          const res = win ? await dialog.showOpenDialog(win, o) : await dialog.showOpenDialog(o)
          if (res.canceled || !res.filePaths[0]) return false
          files = names.map((n) => ({ name: n, path: join(res.filePaths[0], `${base}-${n}.png`) }))
        }
        for (const f of files) {
          const { png } = await s.swatches.snapshot(id, f.name, { version: opts.version, tweaks: opts.tweaks?.[f.name] })
          await writeFile(f.path, png)
        }
        return true
      }
    },
    remote: {
      status: async () => s.remote.status(),
      pair: () => s.remote.pair(),
      connectEditor: async () => {
        const pairing = await s.remote.pair('editor')
        await shell.openExternal(editorLink(pairing.link)).catch(warned('opening VS Code'))
        return pairing
      },
      copyToEditor: async (withKeys) => {
        const pairing = await s.remote.pair('copy', withKeys === true)
        const link = copyCode(pairing.link)
        await shell.openExternal(copyLink(link)).catch(warned('opening VS Code'))
        return { ...pairing, link }
      },
      cancelPairing: async (id) => s.remote.cancelPairing(id),
      revoke: async (id) => s.remote.revoke(id),
      rename: async (id, name) => s.remote.rename(id, name),
      roots: () => s.remote.roots(),
      listDir: (path) => s.remote.listDir(path),
      imageData: async (id) => s.remote.imageData(await s.images.file(id))
    }
  }
}

async function toolUsers(s: Services): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  const add = (tool: string, who: string) => {
    const list = (out[tool] ??= [])
    if (!list.includes(who)) list.push(who)
  }
  const writes = new Set(['write', 'edit', 'ast_edit'])
  const shells = new Set(['bash', 'powershell'])
  const agents = s.agents.list()
  const setups = await Promise.all(agents.map((a) => s.chat.agentSetup(a.id).catch(warned(`reading the setup of agent ${a.name}`, null))))
  agents.forEach((a, i) => {
    for (const t of setups[i]?.tools ?? []) {
      if (!t.on || (a.fileAccess === 'read' && writes.has(t.name)) || (!a.shell && shells.has(t.name))) continue
      add(t.name, a.name)
    }
  })
  const configs = s.settings.get().mcpClients
  const status = s.mcpClients.status()
  for (const wf of s.workflows.list()) {
    const a = wf.automation
    if (!a) continue
    for (const t of a.tools) add(t, wf.name)
    if (a.collectionIds.length) add('rag_search', wf.name)
    if (a.skills.length) add('skill_use', wf.name)
    for (const sv of a.servers) {
      const config = configs.find((c) => c.id === sv.id)
      if (!config) continue
      for (const n of sv.tools ?? status.find((x) => x.id === sv.id)?.tools.map((t) => t.name) ?? []) add(mcpToolName(config.name, n), wf.name)
    }
  }
  return out
}

async function timedRun(fn: () => Promise<string>): Promise<ToolRunResult> {
  const started = Date.now()
  try {
    return { ok: true, output: await fn(), durationMs: Date.now() - started }
  } catch (err) {
    return { ok: false, output: '', error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - started }
  }
}
