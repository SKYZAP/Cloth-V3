import type { Settings } from '@shared/types'
import { activeTheme, NO_THEME } from '@shared/chat-themes'

export type SettingsTab = 'general' | 'chats' | 'models' | 'helpers' | 'privacy' | 'phone' | 'code' | 'web' | 'mcp' | 'programs' | 'data'

export type SettingsView = 'archived' | 'levels' | 'helperRules' | 'sent' | 'pair' | 'languages' | 'formatters' | 'trySearch' | 'mcpServer' | 'mcpAdd' | 'mcpJson' | 'mcpConnect' | 'mcpApp' | 'mcpExposed' | 'mcpActivity' | 'mcpWaiting' | 'mcpToolNew' | 'mcpToolMaker' | 'restore' | 'move'

export const SETTINGS_TABS: readonly { id: SettingsTab; name: string }[] = [
  { id: 'general', name: 'General' },
  { id: 'chats', name: 'Chats' },
  { id: 'models', name: 'Models and spending' },
  { id: 'helpers', name: 'Helper agents' },
  { id: 'privacy', name: 'Privacy' },
  { id: 'phone', name: 'Phone' },
  { id: 'code', name: 'Code' },
  { id: 'web', name: 'Web and network' },
  { id: 'mcp', name: 'MCP' },
  { id: 'programs', name: 'Programs Cloth uses' },
  { id: 'data', name: 'Data and updates' }
]

export const SETTINGS_TAB_GROUPS: readonly { name: string; tabs: readonly SettingsTab[] }[] = [
  { name: 'Core', tabs: ['general', 'chats', 'models', 'helpers'] },
  { name: 'Workspace & tools', tabs: ['code', 'web', 'mcp', 'phone'] },
  { name: 'System', tabs: ['privacy', 'programs', 'data'] }
]

export const SETTINGS_VIEWS: Record<SettingsView, { tab: SettingsTab; name: string }> = {
  archived: { tab: 'chats', name: 'Archived chats' },
  levels: { tab: 'helpers', name: 'Reasoning levels' },
  helperRules: { tab: 'helpers', name: 'Rules helpers follow' },
  sent: { tab: 'privacy', name: 'What left this computer' },
  pair: { tab: 'phone', name: 'Pair a phone' },
  languages: { tab: 'code', name: 'Languages' },
  formatters: { tab: 'code', name: 'Formatters and linters' },
  trySearch: { tab: 'web', name: 'Try a search' },
  mcpServer: { tab: 'mcp', name: 'Server' },
  mcpAdd: { tab: 'mcp', name: 'Add server' },
  mcpJson: { tab: 'mcp', name: 'mcp.json' },
  mcpConnect: { tab: 'mcp', name: 'Connect an app' },
  mcpApp: { tab: 'mcp', name: 'Connected app' },
  mcpExposed: { tab: 'mcp', name: 'Exposed tools' },
  mcpActivity: { tab: 'mcp', name: 'Tool call activity' },
  mcpWaiting: { tab: 'mcp', name: 'Check tool' },
  mcpToolNew: { tab: 'mcp', name: 'Make a tool' },
  mcpToolMaker: { tab: 'mcp', name: 'Tool editor' },
  restore: { tab: 'data', name: 'Restore Cloth' },
  move: { tab: 'data', name: 'Move to a new computer' }
}

interface RowShape {
  id: string
  tab: SettingsTab
  section?: string
  name: string
  hint?: string
  words: string
  track?: string
  desktopOnly?: boolean
  when?(s: Settings): boolean
}

const ROWS = [
  { id: 'theme', tab: 'general', section: 'Appearance', name: 'Theme', words: 'look light dark mode system appearance colours', track: 'theme' },
  { id: 'textSize', tab: 'general', section: 'Appearance', name: 'Text size', words: 'look font zoom bigger smaller', track: 'textSize', desktopOnly: true },
  { id: 'keepRunning', tab: 'general', section: 'Startup & background', name: 'Keep running when I close the window', hint: 'Needed for automations and your phone', words: 'background tray menu bar quit', track: 'keepRunning', desktopOnly: true },
  { id: 'openAtLogin', tab: 'general', section: 'Startup & background', name: 'Open Cloth when I log in', words: 'start startup boot login', track: 'openAtLogin', desktopOnly: true },
  { id: 'missedRuns', tab: 'general', section: 'Startup & background', name: 'Catch up on missed automations', words: 'schedule asleep closed', track: 'missedRuns', desktopOnly: true },

  { id: 'mainFolder', tab: 'chats', section: 'Defaults & behavior', name: 'Folder new chats start in', words: 'main workspace directory', desktopOnly: true },
  { id: 'aiTitles', tab: 'chats', section: 'Defaults & behavior', name: 'Name chats with AI', words: 'title rename', track: 'aiTitles' },
  { id: 'titleModel', tab: 'chats', section: 'Defaults & behavior', name: 'Model that names them', words: 'title', when: (s: Settings) => s.aiTitles },
  { id: 'autoCompact', tab: 'chats', section: 'Defaults & behavior', name: 'Summarise long chats', hint: 'Keeps a long chat within what the model remembers', words: 'summarize compact context window', track: 'autoCompact' },
  { id: 'density', tab: 'chats', section: 'Defaults & behavior', name: 'Detail shown for each step', words: 'output density compact normal verbose tool' },
  { id: 'chatTheme', tab: 'chats', section: 'Appearance', name: 'Chat background', hint: 'Ask a chat to make you a new one', words: 'theme shader animation flow waves', track: 'chatTheme' },
  { id: 'chatThemeStrength', tab: 'chats', section: 'Appearance', name: 'Chat background strength', words: 'theme', track: 'chatThemeStrength', when: (s: Settings) => s.chatTheme !== NO_THEME && !!activeTheme(s.chatTheme, s.chatThemes) },
  { id: 'ownThemes', tab: 'chats', section: 'Appearance', name: 'Your chat backgrounds', words: 'theme delete', when: (s: Settings) => s.chatThemes.length > 0 },
  { id: 'archived', tab: 'chats', section: 'History', name: 'Archived chats', words: 'archive unarchive threads' },

  { id: 'defaultModel', tab: 'models', section: 'Default models', name: 'Chat model', words: 'default model llm provider chats' },
  { id: 'imageModel', tab: 'models', section: 'Default models', name: 'Image model', words: 'default model picture images' },
  { id: 'embeddingModel', tab: 'models', section: 'Default models', name: 'Document search model', hint: 'Finds things in your documents by meaning', words: 'default model embedding knowledge rag documents search' },
  { id: 'chunkSize', tab: 'models', section: 'Document indexing', name: 'Document piece size', hint: 'For knowledge you add from now on', words: 'chunk chunking rag index knowledge', track: 'chunkSize' },
  { id: 'chunkOverlap', tab: 'models', section: 'Document indexing', name: 'Overlap between pieces', words: 'chunk chunking rag index knowledge', track: 'chunkOverlap' },
  { id: 'dailyLimit', tab: 'models', section: 'Spending', name: 'Warn me each day at', words: 'spend spending budget cost limit money price', track: 'dailyLimit' },
  { id: 'runLimit', tab: 'models', section: 'Spending', name: 'Pause a chat at', hint: 'Build stops and tells you', words: 'spend spending budget cost limit money price', track: 'runLimit' },
  { id: 'usage', tab: 'models', section: 'Spending', name: 'Usage and cost', words: 'dashboard tokens stats spend' },
  { id: 'hfToken', tab: 'models', section: 'Local media & Hugging Face', name: 'Hugging Face token', hint: 'For models that need one, and faster free 3D and audio', words: 'hf gated 3d api key token' },
  { id: 'local3d', tab: 'models', section: 'Local media & Hugging Face', name: 'Local 3D server', hint: 'Empty uses a free online one', words: 'toolkit trellis hunyuan gltf address endpoint' },
  { id: 'localAudio', tab: 'models', section: 'Local media & Hugging Face', name: 'Local audio server', hint: 'Empty uses a free online one', words: 'toolkit mmaudio ace-step sound music address endpoint' },

  { id: 'helpersOn', tab: 'helpers', section: 'Defaults', name: 'Use helpers in new chats', words: 'subagents delegate task', track: 'subagents.enabledByDefault' },
  { id: 'helperModel', tab: 'helpers', section: 'Defaults', name: 'Helper model', words: 'subagents' },
  { id: 'helperAccess', tab: 'helpers', section: 'Defaults', name: 'Helper permissions', hint: 'Never more than the chat itself may do', words: 'subagents permissions access reader writer operator they may', track: 'subagents.maxAccess' },
  { id: 'helperThinking', tab: 'helpers', section: 'Defaults', name: 'Helper thinking', words: 'subagents reasoning effort', track: 'subagents.thinking' },
  { id: 'reviewModel', tab: 'helpers', section: 'Limits & review', name: 'Model that checks work', hint: 'A different make of model catches more', words: 'subagents review verifier build' },
  { id: 'helperSteps', tab: 'helpers', section: 'Limits & review', name: 'Max steps per helper', words: 'subagents turns limit', track: 'subagents.maxTurns' },
  { id: 'helperParallel', tab: 'helpers', section: 'Limits & review', name: 'Helpers running at once', words: 'subagents parallel limit', track: 'subagents.maxParallel' },
  { id: 'savedAgents', tab: 'helpers', section: 'Agents, levels & rules', name: 'Saved agents', words: 'subagents library' },
  { id: 'levels', tab: 'helpers', section: 'Agents, levels & rules', name: 'Reasoning levels', words: 'subagents tier light medium careful heavy' },
  { id: 'helperRules', tab: 'helpers', section: 'Agents, levels & rules', name: 'Rules helpers follow', words: 'subagents instructions' },

  { id: 'askBeforeSending', tab: 'privacy', name: 'Before anything is sent out', hint: 'For chats. Automations and boards don’t ask', words: 'cloud internet approve', track: 'askBeforeSending' },
  { id: 'sent', tab: 'privacy', name: 'What left this computer', words: 'sent out log cloud internet connections history' },

  { id: 'remoteEnabled', tab: 'phone', section: 'Connection', name: 'Allow phones to connect', words: 'mobile android remote', track: 'remoteEnabled', desktopOnly: true },
  { id: 'phones', tab: 'phone', section: 'Connection', name: 'Paired phones', words: 'mobile android pair unpair qr code tailscale wifi', desktopOnly: true },
  { id: 'remoteKeepAwake', tab: 'phone', section: 'Connection', name: 'Stay awake while a phone is connected', words: 'mobile android sleep', track: 'remoteKeepAwake', desktopOnly: true },
  { id: 'remotePort', tab: 'phone', section: 'Connection', name: 'Port for phones', hint: 'Paired phones need a new code if you change it', words: 'mobile android', track: 'remotePort', desktopOnly: true },

  { id: 'editors', tab: 'code', section: 'Editor', name: 'VS Code', hint: 'Chat with Cloth beside your code. Works on this computer only', words: 'vscode visual studio code editor extension ide connect pair cursor', desktopOnly: true },
  { id: 'editorSettings', tab: 'code', section: 'Editor', name: 'Copy settings to VS Code', hint: 'To use Cloth in VS Code without this app', words: 'vscode visual studio code import export models keys agents', desktopOnly: true },

  { id: 'codeWhen', tab: 'code', section: 'Formatting & checks', name: 'When code changes', words: 'format formatter lint linter prettier eslint', track: 'codeChecks.when' },
  { id: 'codeFix', tab: 'code', section: 'Formatting & checks', name: 'Fix small problems', words: 'format lint', track: 'codeChecks.fix', when: (s: Settings) => s.codeChecks.when !== 'off' },
  { id: 'codeNoSetup', tab: 'code', section: 'Formatting & checks', name: 'Folders with no setup of their own', words: 'format lint defaults', track: 'codeChecks.noSetup', when: (s: Settings) => s.codeChecks.when !== 'off' },
  { id: 'formatters', tab: 'code', section: 'Formatting & checks', name: 'Formatters and linters', words: 'prettier eslint biome ruff black gofmt golangci rustfmt clippy clang-format google-java-format', track: 'codeChecks.off' },
  { id: 'languages', tab: 'code', section: 'Intelligence & style', name: 'Languages', words: 'lsp language server code intelligence gopls rust-analyzer clangd jdtls pyright typescript go rust c++ java python install', desktopOnly: true },
  { id: 'codeRules', tab: 'code', section: 'Intelligence & style', name: 'Coding rules', words: 'style conventions lint ast-grep sgconfig agents.md', desktopOnly: true },
  { id: 'design', tab: 'code', section: 'Intelligence & style', name: 'Design systems', words: 'palette colours colors fonts tokens tailwind shadcn design.md library' },

  { id: 'webEngine', tab: 'web', section: 'Web search', name: 'Web search', words: 'searxng obscura web_fetch internet engine', track: 'webEngine' },
  { id: 'webResults', tab: 'web', section: 'Web search', name: 'Results per search', words: 'web', track: 'webResults' },
  { id: 'trySearch', tab: 'web', section: 'Web search', name: 'Try a search', words: 'web test' },
  { id: 'searxngUrl', tab: 'web', section: 'Web search', name: 'Your own SearXNG', hint: 'Its address. Empty uses the one in Cloth', words: 'web search server external' },
  { id: 'searxngRun', tab: 'web', section: 'Web search', name: 'SearXNG', words: 'web search server start stop', desktopOnly: true, when: (s: Settings) => s.webEngine === 'searxng' && !s.searxngUrl },
  { id: 'obscuraPath', tab: 'web', section: 'Web search', name: 'Your own Obscura', hint: 'Its program file. Empty uses the one in Cloth', words: 'web search binary custom', desktopOnly: true },
  { id: 'connection', tab: 'web', section: 'Connection & trust', name: 'Check the connection', words: 'https proxy antivirus inspect network certificate' },
  { id: 'certificate', tab: 'web', section: 'Connection & trust', name: 'Extra certificate', hint: 'For company networks', words: 'cert ca pem crt ssl tls https proxy corporate antivirus norton zscaler trust' },
  { id: 'webAllowPrivate', tab: 'web', section: 'Connection & trust', name: 'Let chats open pages on this network', words: 'localhost private web_fetch', track: 'webAllowPrivate' },
  { id: 'swatchNetwork', tab: 'web', section: 'Shared pages', name: 'Share pages on my network', hint: 'Only people with the link can open one', words: 'swatches swatch share link lan wifi', track: 'swatchNetwork', desktopOnly: true },
  { id: 'swatchPort', tab: 'web', section: 'Shared pages', name: 'Port for pages', hint: 'Old links stop working if you change it', words: 'swatches swatch server', track: 'swatchPort', desktopOnly: true },

  { id: 'mcpServers', tab: 'mcp', section: 'Connected servers', name: 'External MCP servers', hint: 'Connect external tools to Cloth over stdio or HTTP', words: 'extensions connections servers clients stdio http oauth json add' },
  { id: 'mcpEnabled', tab: 'mcp', section: 'Share Cloth with other apps', name: 'Share Cloth locally', hint: 'Let editors and other apps use Cloth’s tools', words: 'share other apps claude cursor server extensions', track: 'mcpEnabled' },
  { id: 'mcpPort', tab: 'mcp', section: 'Share Cloth with other apps', name: 'Local port', hint: 'Where your editor and other apps reach Cloth', words: 'mcp server claude cursor extensions connections', track: 'mcpPort' },
  { id: 'mcpApps', tab: 'mcp', section: 'Share Cloth with other apps', name: 'Connected apps', hint: 'Apps with a key to use Cloth', words: 'claude code cursor connect key access permissions extensions' },
  { id: 'mcpExposed', tab: 'mcp', section: 'Share Cloth with other apps', name: 'Exposed Cloth tools', hint: 'Tools other apps can call when sharing is on', words: 'share tools abilities skills knowledge workflows extensions' },
  { id: 'mcpCustomTools', tab: 'mcp', section: 'Custom tools & activity', name: 'Tools you made', hint: 'Custom HTTP, script, command and prompt tools', words: 'custom tools tool maker javascript command prompt extensions' },
  { id: 'mcpActivity', tab: 'mcp', section: 'Custom tools & activity', name: 'Tool call activity', hint: 'Recent calls from chats and other apps', words: 'log history calls errors extensions' },

  { id: 'programs', tab: 'programs', section: 'On this computer', name: 'On this computer', words: 'dependencies git github gh docker rancher node python bash powershell installed tools requirements', desktopOnly: true },
  { id: 'checkPrograms', tab: 'programs', section: 'On this computer', name: 'Check again', words: 'dependencies refresh', desktopOnly: true },
  { id: 'bundled', tab: 'programs', section: 'Comes with Cloth', name: 'Comes with Cloth', words: 'dependencies obscura searxng openspec', desktopOnly: true },
  { id: 'containers', tab: 'programs', section: 'Containers', name: 'Container chats run on', words: 'docker rancher nerdctl engine', track: 'containerRuntime', desktopOnly: true },

  { id: 'backup', tab: 'data', section: 'Backups', name: 'Back up Cloth', words: 'backup save copy', desktopOnly: true },
  { id: 'restore', tab: 'data', section: 'Backups', name: 'Restore a backup', words: 'backup import file password', desktopOnly: true },
  { id: 'undoRestore', tab: 'data', section: 'Backups', name: 'Go back to before the restore', words: 'backup undo', desktopOnly: true },
  { id: 'move', tab: 'data', section: 'Backups', name: 'Move to a new computer', hint: 'One file with a password. API keys are left out', words: 'backup export transfer', desktopOnly: true },
  { id: 'configDir', tab: 'data', section: 'Folders', name: 'Settings folder', hint: 'Settings, connections and agents, as files you can edit', words: 'config data settings.json mcp.json agents.md' },
  { id: 'dataDir', tab: 'data', section: 'Folders', name: 'Data folder', hint: 'Chats, usage and downloads', words: 'database storage' },
  { id: 'skillsDir', tab: 'data', section: 'Folders', name: 'Skills folder', hint: 'Shared with other apps that use skills', words: 'data' },
  { id: 'setup', tab: 'data', section: 'Setup & import', name: 'First-run setup', words: 'onboarding welcome', desktopOnly: true },
  { id: 'importApps', tab: 'data', section: 'Setup & import', name: 'Bring things in from other coding apps', words: 'import rules skills connections claude cursor codex', desktopOnly: true },
  { id: 'updates', tab: 'data', section: 'About & reset', name: 'Updates', words: 'version release github new', desktopOnly: true },
  { id: 'version', tab: 'data', section: 'About & reset', name: 'Version', words: 'about electron node' },
  { id: 'reset', tab: 'data', section: 'About & reset', name: 'Reset Cloth', hint: 'Asks you to confirm first', words: 'delete everything erase wipe factory', desktopOnly: true }
] as const satisfies readonly RowShape[]

export type SettingsRowId = (typeof ROWS)[number]['id']

export interface SettingsRow extends RowShape {
  id: SettingsRowId
}

export const SETTINGS_ROWS: readonly SettingsRow[] = ROWS

export const tabName = (id: SettingsTab): string => SETTINGS_TABS.find((t) => t.id === id)!.name

export const settingsRow = (id: SettingsRowId): SettingsRow => SETTINGS_ROWS.find((r) => r.id === id)!

export const isSettingsTab = (id: string | null): id is SettingsTab => SETTINGS_TABS.some((t) => t.id === id)

export function rowsHere(s: Settings, phone: boolean, available?: Partial<Record<SettingsRowId, boolean>>): SettingsRow[] {
  return SETTINGS_ROWS.filter((r) => !(phone && r.desktopOnly) && available?.[r.id] !== false && (!r.when || r.when(s)))
}

export function matchingRows(rows: readonly SettingsRow[], query: string): SettingsRow[] {
  const split = (text: string) => text.toLowerCase().split(/[\s,.’'/()]+/).filter(Boolean)
  const wanted = split(query)
  return rows.filter((r) => {
    const text = split(`${tabName(r.tab)} ${r.name} ${r.hint ?? ''} ${r.words}`)
    return wanted.every((w) => text.some((t) => t.startsWith(w)))
  })
}
