export type SettingsTab = 'general' | 'models' | 'privacy' | 'phone' | 'usage' | 'advanced'

export type SettingsSectionId =
  | 'look'
  | 'running'
  | 'backup'
  | 'models'
  | 'spending'
  | 'subagents'
  | 'privacy'
  | 'phone'
  | 'usage'
  | 'chat'
  | 'knowledge'
  | 'design'
  | 'coding'
  | 'languages'
  | 'web'
  | 'network'
  | 'swatches'
  | 'mcp'
  | 'deps'
  | 'about'

export interface SettingsSection {
  id: SettingsSectionId
  tab: SettingsTab
  name: string
  words: string
  blurb?: string
  desktopOnly?: boolean
}

export const SETTINGS_TABS: readonly { id: SettingsTab; name: string }[] = [
  { id: 'general', name: 'General' },
  { id: 'models', name: 'Models' },
  { id: 'privacy', name: 'Privacy' },
  { id: 'phone', name: 'Phone' },
  { id: 'usage', name: 'Usage' },
  { id: 'advanced', name: 'Advanced' }
]

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { id: 'look', tab: 'general', name: 'Look', words: 'theme light dark appearance text size font zoom bigger smaller' },
  { id: 'running', tab: 'general', name: 'Running', words: 'keep running background close window tray menu bar open at login start missed automations catch up asleep', desktopOnly: true },
  { id: 'backup', tab: 'general', name: 'Backup', words: 'back up restore move to a new computer export import file password copy transfer', desktopOnly: true },
  { id: 'models', tab: 'models', name: 'Models', blurb: 'Which model does each job. Add or edit providers on the Models page.', words: 'default model embedding image llm provider 3d toolkit trellis hunyuan mmaudio ace-step hugging face hf token gltf terrain audio' },
  { id: 'spending', tab: 'models', name: 'Spending limits', words: 'spend budget guardrail cost limit daily warning money price' },
  { id: 'subagents', tab: 'models', name: 'Subagents', blurb: 'Helpers a chat can hand parts of a task to, what they may do, and the reasoning levels they run at.', words: 'task delegate reader writer operator access reasoning tier parallel turns agent' },
  { id: 'privacy', tab: 'privacy', name: 'Privacy', words: 'sent out left this computer log cloud ask before sending internet connections history' },
  { id: 'phone', tab: 'phone', name: 'Phone', blurb: 'Chat with Cloth from the Android app.', words: 'mobile android pair qr remote tailscale wifi', desktopOnly: true },
  { id: 'usage', tab: 'usage', name: 'Usage', words: 'dashboard cost spend tokens stats' },
  { id: 'chat', tab: 'advanced', name: 'Chat', blurb: 'How chats are named, output density, archived chats, how long ones stay within the model’s limit, and how agents tidy code.', words: 'format formatter lint linter prettier eslint biome ruff black gofmt golangci rustfmt clippy clang-format google-java-format compact normal verbose output density summarise summarize context window title name rename ai titles background theme shader animation flow waves strength archived archive unarchive threads' },
  { id: 'knowledge', tab: 'advanced', name: 'Knowledge', blurb: 'How documents are split before they’re indexed. Changes apply to documents added afterwards.', words: 'chunk chunking overlap rag index' },
  { id: 'design', tab: 'advanced', name: 'Design systems', blurb: 'Palettes, type and shape that projects follow.', words: 'design system palette colours colors fonts tokens tailwind shadcn DESIGN.md' },
  { id: 'coding', tab: 'advanced', name: 'Coding rules', blurb: 'Rule checks on the code agents write.', words: 'style conventions lint ast-grep sgconfig agents.md claude.md preferences rules' },
  { id: 'languages', tab: 'advanced', name: 'Languages', blurb: 'The languages you work in, and the language servers that give agents go to definition, references and type errors.', words: 'lsp language server code intelligence gopls rust-analyzer clangd jdtls pyright typescript go rust c++ java install', desktopOnly: true },
  { id: 'web', tab: 'advanced', name: 'Web search', blurb: 'Where chats look things up when web search is on.', words: 'searxng obscura web_fetch internet results' },
  { id: 'network', tab: 'advanced', name: 'Network', blurb: 'How Cloth reaches sites over HTTPS, and certificates it trusts on networks that inspect it.', words: 'certificate cert ca pem crt ssl tls https proxy corporate company antivirus norton zscaler trust store' },
  { id: 'swatches', tab: 'advanced', name: 'Swatches', blurb: 'Where the pages chats publish are served, and who can open them.', words: 'swatch port server network share link lan wifi page', desktopOnly: true },
  { id: 'mcp', tab: 'advanced', name: 'MCP server', blurb: 'Lets other apps, like your editor, use Cloth’s skills and knowledge.', words: 'mcp port server claude cursor' },
  { id: 'deps', tab: 'advanced', name: 'Dependencies', blurb: 'Programs Cloth ships with, the ones it uses from this computer, and what each one is for.', words: 'git github gh docker rancher nerdctl container engine node python bash powershell obscura searxng openspec installed programs tools requirements', desktopOnly: true },
  { id: 'about', tab: 'advanced', name: 'Data & about', blurb: 'Where Cloth keeps its data, and which version you have.', words: 'data folder version database update updates github release setup onboarding first run welcome import reset delete everything' }
]

export function matchingSections(sections: readonly SettingsSection[], query: string): SettingsSection[] {
  const wanted = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return sections.filter((s) => {
    const text = `${s.name} ${s.blurb ?? ''} ${s.words}`.toLowerCase()
    return wanted.every((w) => text.includes(w))
  })
}

export function sectionById(id: string | null): SettingsSection {
  return SETTINGS_SECTIONS.find((s) => s.id === id) ?? SETTINGS_SECTIONS[0]
}
