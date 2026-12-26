import type { Settings } from '@shared/types'
import { activeTheme, NO_THEME } from '@shared/chat-themes'

export type SettingsTab = 'general' | 'chats' | 'models' | 'helpers' | 'privacy' | 'phone' | 'code' | 'web' | 'programs' | 'data'

export type SettingsView = 'archived' | 'levels' | 'helperRules' | 'sent' | 'pair' | 'languages' | 'formatters' | 'trySearch' | 'restore' | 'move'

export const SETTINGS_TABS: readonly { id: SettingsTab; name: string }[] = [
  { id: 'general', name: 'General' },
  { id: 'chats', name: 'Chats' },
  { id: 'models', name: 'Models and spending' },
  { id: 'helpers', name: 'Helper agents' },
  { id: 'privacy', name: 'Privacy' },
  { id: 'phone', name: 'Phone' },
  { id: 'code', name: 'Code' },
  { id: 'web', name: 'Web and network' },
  { id: 'programs', name: 'Programs Cloth uses' },
  { id: 'data', name: 'Backup and updates' }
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
  restore: { tab: 'data', name: 'Restore Cloth' },
  move: { tab: 'data', name: 'Move to a new computer' }
}

interface RowShape {
  id: string
  tab: SettingsTab
  name: string
  hint?: string
  words: string
  more?: boolean
  track?: string
  desktopOnly?: boolean
  when?(s: Settings): boolean
}

const ROWS = [
  { id: 'theme', tab: 'general', name: 'Theme', words: 'look light dark system appearance colours', track: 'theme' },
  { id: 'textSize', tab: 'general', name: 'Text size', words: 'look font zoom bigger smaller', track: 'textSize', desktopOnly: true },
  { id: 'keepRunning', tab: 'general', name: 'Keep running when I close the window', hint: 'Needed for automations and your phone', words: 'background tray menu bar quit', track: 'keepRunning', desktopOnly: true },
  { id: 'openAtLogin', tab: 'general', name: 'Open Cloth when I log in', words: 'start startup boot', track: 'openAtLogin', desktopOnly: true },
  { id: 'missedRuns', tab: 'general', name: 'Catch up on missed automations', words: 'schedule asleep closed', track: 'missedRuns', desktopOnly: true },

  { id: 'aiTitles', tab: 'chats', name: 'Name chats with AI', words: 'title rename', track: 'aiTitles' },
  { id: 'titleModel', tab: 'chats', name: 'Model that names them', words: 'title', when: (s: Settings) => s.aiTitles },
  { id: 'autoCompact', tab: 'chats', name: 'Summarise long chats', hint: 'Keeps a long chat within what the model remembers', words: 'summarize compact context window', track: 'autoCompact' },
  { id: 'density', tab: 'chats', name: 'Detail shown for each step', words: 'output density compact normal verbose tool' },
  { id: 'chatTheme', tab: 'chats', name: 'Background', hint: 'Ask a chat to make you a new one', words: 'theme shader animation flow waves', track: 'chatTheme' },
  { id: 'chatThemeStrength', tab: 'chats', name: 'Background strength', words: 'theme', track: 'chatThemeStrength', when: (s: Settings) => s.chatTheme !== NO_THEME && !!activeTheme(s.chatTheme, s.chatThemes) },
  { id: 'ownThemes', tab: 'chats', name: 'Your backgrounds', words: 'theme delete', when: (s: Settings) => s.chatThemes.length > 0 },
  { id: 'archived', tab: 'chats', name: 'Archived chats', words: 'archive unarchive threads' },
  { id: 'mainFolder', tab: 'chats', name: 'Folder new chats start in', words: 'main workspace directory', more: true, desktopOnly: true },
  { id: 'chunkSize', tab: 'chats', name: 'Document piece size', hint: 'For knowledge you add from now on', words: 'chunk chunking rag index', more: true, track: 'chunkSize' },
  { id: 'chunkOverlap', tab: 'chats', name: 'Overlap between pieces', words: 'chunk chunking rag index', more: true, track: 'chunkOverlap' },

  { id: 'defaultModel', tab: 'models', name: 'Chats', words: 'default model llm provider' },
  { id: 'imageModel', tab: 'models', name: 'Images', words: 'default model picture' },
  { id: 'embeddingModel', tab: 'models', name: 'Search', hint: 'Finds things in your documents by meaning', words: 'default model embedding knowledge' },
  { id: 'dailyLimit', tab: 'models', name: 'Warn me each day at', words: 'spend spending budget cost limit money price', track: 'dailyLimit' },
  { id: 'runLimit', tab: 'models', name: 'Pause a chat at', hint: 'Build stops and tells you', words: 'spend spending budget cost limit money price', track: 'runLimit' },
  { id: 'usage', tab: 'models', name: 'Usage and cost', words: 'dashboard tokens stats spend' },
  { id: 'hfToken', tab: 'models', name: 'Hugging Face token', hint: 'For models that need one, and faster free 3D and audio', words: 'hf gated 3d', more: true },
  { id: 'local3d', tab: 'models', name: 'Local 3D server', hint: 'Empty uses a free online one', words: 'toolkit trellis hunyuan gltf address endpoint', more: true },
  { id: 'localAudio', tab: 'models', name: 'Local audio server', hint: 'Empty uses a free online one', words: 'toolkit mmaudio ace-step sound music address endpoint', more: true },

  { id: 'helpersOn', tab: 'helpers', name: 'Use helpers in new chats', words: 'subagents delegate task', track: 'subagents.enabledByDefault' },
  { id: 'helperModel', tab: 'helpers', name: 'Model', words: 'subagents' },
  { id: 'helperAccess', tab: 'helpers', name: 'They may', hint: 'Never more than the chat itself may do', words: 'subagents permissions access reader writer operator', track: 'subagents.maxAccess' },
  { id: 'helperThinking', tab: 'helpers', name: 'Thinking', words: 'subagents reasoning effort', track: 'subagents.thinking' },
  { id: 'savedAgents', tab: 'helpers', name: 'Saved agents', words: 'subagents library' },
  { id: 'reviewModel', tab: 'helpers', name: 'Model that checks work', hint: 'A different make of model catches more', words: 'subagents review verifier build', more: true },
  { id: 'helperSteps', tab: 'helpers', name: 'Steps each', words: 'subagents turns limit', more: true, track: 'subagents.maxTurns' },
  { id: 'helperParallel', tab: 'helpers', name: 'Running at once', words: 'subagents parallel limit', more: true, track: 'subagents.maxParallel' },
  { id: 'levels', tab: 'helpers', name: 'Reasoning levels', words: 'subagents tier light medium careful heavy', more: true },
  { id: 'helperRules', tab: 'helpers', name: 'Rules helpers follow', words: 'subagents instructions', more: true },

  { id: 'askBeforeSending', tab: 'privacy', name: 'Before anything is sent out', hint: 'For chats. Automations and boards don’t ask', words: 'cloud internet approve', track: 'askBeforeSending' },
  { id: 'sent', tab: 'privacy', name: 'What left this computer', words: 'sent out log cloud internet connections history' },

  { id: 'remoteEnabled', tab: 'phone', name: 'Allow phones to connect', words: 'mobile android remote', desktopOnly: true },
  { id: 'remoteKeepAwake', tab: 'phone', name: 'Stay awake while a phone is connected', words: 'mobile android sleep', desktopOnly: true },
  { id: 'phones', tab: 'phone', name: 'Paired phones', words: 'mobile android pair unpair qr code tailscale wifi', desktopOnly: true },
  { id: 'remotePort', tab: 'phone', name: 'Port for phones', hint: 'Paired phones need a new code if you change it', words: 'mobile android', more: true, desktopOnly: true },

  { id: 'codeWhen', tab: 'code', name: 'When code changes', words: 'format formatter lint linter prettier eslint', track: 'codeChecks.when' },
  { id: 'codeFix', tab: 'code', name: 'Fix small problems', words: 'format lint', track: 'codeChecks.fix', when: (s: Settings) => s.codeChecks.when !== 'off' },
  { id: 'codeNoSetup', tab: 'code', name: 'Folders with no setup of their own', words: 'format lint defaults', track: 'codeChecks.noSetup', when: (s: Settings) => s.codeChecks.when !== 'off' },
  { id: 'formatters', tab: 'code', name: 'Formatters and linters', words: 'prettier eslint biome ruff black gofmt golangci rustfmt clippy clang-format google-java-format', track: 'codeChecks.off' },
  { id: 'languages', tab: 'code', name: 'Languages', words: 'lsp language server code intelligence gopls rust-analyzer clangd jdtls pyright typescript go rust c++ java python install', desktopOnly: true },
  { id: 'codeRules', tab: 'code', name: 'Coding rules', words: 'style conventions lint ast-grep sgconfig agents.md', desktopOnly: true },
  { id: 'design', tab: 'code', name: 'Design systems', words: 'palette colours colors fonts tokens tailwind shadcn design.md' },

  { id: 'webEngine', tab: 'web', name: 'Web search', words: 'searxng obscura web_fetch internet engine' },
  { id: 'webResults', tab: 'web', name: 'Results per search', words: 'web' },
  { id: 'trySearch', tab: 'web', name: 'Try a search', words: 'web test' },
  { id: 'webAllowPrivate', tab: 'web', name: 'Let chats open pages on this network', words: 'localhost private web_fetch' },
  { id: 'swatchNetwork', tab: 'web', name: 'Share pages on my network', hint: 'Only people with the link can open one', words: 'swatches swatch share link lan wifi', track: 'swatchNetwork', desktopOnly: true },
  { id: 'connection', tab: 'web', name: 'Check the connection', words: 'https proxy antivirus inspect network certificate' },
  { id: 'searxngUrl', tab: 'web', name: 'Your own SearXNG', hint: 'Its address. Empty uses the one in Cloth', words: 'web search server external', more: true },
  { id: 'searxngRun', tab: 'web', name: 'SearXNG', words: 'web search server start stop', more: true, desktopOnly: true, when: (s: Settings) => s.webEngine === 'searxng' && !s.searxngUrl },
  { id: 'obscuraPath', tab: 'web', name: 'Your own Obscura', hint: 'Its program file. Empty uses the one in Cloth', words: 'web search binary custom', more: true, desktopOnly: true },
  { id: 'certificate', tab: 'web', name: 'Extra certificate', hint: 'For company networks', words: 'cert ca pem crt ssl tls https proxy corporate antivirus norton zscaler trust', more: true },
  { id: 'swatchPort', tab: 'web', name: 'Port for pages', hint: 'Old links stop working if you change it', words: 'swatches swatch server', more: true, track: 'swatchPort', desktopOnly: true },
  { id: 'mcpPort', tab: 'web', name: 'Port for other apps', hint: 'Where your editor and other apps reach Cloth', words: 'mcp server claude cursor', more: true, track: 'mcpPort' },

  { id: 'programs', tab: 'programs', name: 'On this computer', words: 'dependencies git github gh docker rancher node python bash powershell installed tools requirements', desktopOnly: true },
  { id: 'containers', tab: 'programs', name: 'Container chats run on', words: 'docker rancher nerdctl engine', desktopOnly: true },
  { id: 'checkPrograms', tab: 'programs', name: 'Check again', words: 'dependencies refresh', desktopOnly: true },
  { id: 'bundled', tab: 'programs', name: 'Comes with Cloth', words: 'dependencies obscura searxng openspec', more: true, desktopOnly: true },

  { id: 'backup', tab: 'data', name: 'Back up Cloth', words: 'backup save copy', desktopOnly: true },
  { id: 'restore', tab: 'data', name: 'Restore a backup', words: 'backup import file password', desktopOnly: true },
  { id: 'undoRestore', tab: 'data', name: 'Go back to before the restore', words: 'backup undo', desktopOnly: true },
  { id: 'move', tab: 'data', name: 'Move to a new computer', hint: 'One file with a password. API keys are left out', words: 'backup export transfer', desktopOnly: true },
  { id: 'updates', tab: 'data', name: 'Updates', words: 'version release github new', desktopOnly: true },
  { id: 'configDir', tab: 'data', name: 'Settings folder', hint: 'Settings, connections and agents, as files you can edit', words: 'config data settings.json mcp.json agents.md' },
  { id: 'dataDir', tab: 'data', name: 'Data folder', hint: 'Chats, usage and downloads', words: 'database storage', more: true },
  { id: 'skillsDir', tab: 'data', name: 'Skills folder', hint: 'Shared with other apps that use skills', words: 'data', more: true },
  { id: 'setup', tab: 'data', name: 'First-run setup', words: 'onboarding welcome', more: true, desktopOnly: true },
  { id: 'importApps', tab: 'data', name: 'Bring things in from other coding apps', words: 'import rules skills connections claude cursor codex', more: true, desktopOnly: true },
  { id: 'version', tab: 'data', name: 'Version', words: 'about electron node', more: true },
  { id: 'reset', tab: 'data', name: 'Reset Cloth', hint: 'Asks you to confirm first', words: 'delete everything erase', more: true, desktopOnly: true }
] as const satisfies readonly RowShape[]

export type SettingsRowId = (typeof ROWS)[number]['id']

export interface SettingsRow extends RowShape {
  id: SettingsRowId
}

export const SETTINGS_ROWS: readonly SettingsRow[] = ROWS

export const tabName = (id: SettingsTab): string => SETTINGS_TABS.find((t) => t.id === id)!.name

export const settingsRow = (id: SettingsRowId): SettingsRow => SETTINGS_ROWS.find((r) => r.id === id)!

export const isSettingsTab = (id: string | null): id is SettingsTab => SETTINGS_TABS.some((t) => t.id === id)

export function rowsHere(s: Settings, phone: boolean): SettingsRow[] {
  return SETTINGS_ROWS.filter((r) => !(phone && r.desktopOnly) && (!r.when || r.when(s)))
}

export function matchingRows(rows: readonly SettingsRow[], query: string): SettingsRow[] {
  const split = (text: string) => text.toLowerCase().split(/[\s,.’'/()]+/).filter(Boolean)
  const wanted = split(query)
  return rows.filter((r) => {
    const text = split(`${tabName(r.tab)} ${r.name} ${r.hint ?? ''} ${r.words}`)
    return wanted.every((w) => text.some((t) => t.startsWith(w)))
  })
}
