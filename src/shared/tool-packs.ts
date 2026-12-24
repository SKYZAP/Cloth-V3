export type ToolPackId = 'core' | 'code' | 'web' | 'knowledge' | 'plans' | 'pages' | 'setup' | '3d' | 'audio'

export interface ToolPack {
  id: ToolPackId
  title: string
  description: string
  use: string
  always?: boolean
  optional?: boolean
  asks?: RegExp
  tools: readonly string[]
}

export const TOOL_PACKS: readonly ToolPack[] = [
  {
    id: 'core',
    title: 'Core',
    description: 'Read, search, edit, run and ask',
    use: '',
    always: true,
    tools: ['read', 'ls', 'find', 'grep', 'write', 'edit', 'bash', 'powershell', 'shell_output', 'shell_stop', 'ask_user', 'skill_list', 'skill_use', 'remember', 'work_in_worktree', 'computer', 'mcp_discover', 'load_tools']
  },
  {
    id: 'code',
    title: 'Code',
    description: 'Search by structure, check types, review changes. Loaded when a task needs it',
    use: 'search and change code by structure, find symbols, check types, see git changes, read the terminal',
    tools: ['ast_grep', 'ast_edit', 'code_search', 'lsp', 'git_diff', 'merge_confidence', 'terminal_read', 'run_script']
  },
  {
    id: 'web',
    title: 'Web',
    description: 'Search and read pages. Loaded when a task needs it',
    use: 'search the web and read pages',
    asks: /https?:\/\/(?!localhost|127\.0\.0\.1)|\b(the web|the internet|search online|look online|google (for|it))\b/i,
    tools: ['web_search', 'web_fetch']
  },
  {
    id: 'knowledge',
    title: 'Knowledge and memory',
    description: 'Search your documents, past chats and memories. Loaded when a task needs it',
    use: "search and add to the user's indexed documents, memories and past chats",
    asks: /\b(knowledge base|my (documents|docs|notes)|past chats?|earlier chats?|remember (that|this|my|to))\b/i,
    tools: ['rag_search', 'rag_index', 'memory_save', 'memory_recall', 'session_list', 'session_read', 'session_search']
  },
  {
    id: 'plans',
    title: 'Plans, tickets and agents',
    description: 'Loaded in Plan, Build and by /openspec and /squads',
    use: 'keep a todo list for work of three or more steps, hand jobs to subagents',
    asks: /<agent-mention |\b(sub-?agents?|todo list|in parallel)\b/i,
    tools: ['todo_write', 'present_plan', 'ask_questions', 'finish_stage', 'openspec', 'openspec_step', 'task', 'blackboard_write', 'blackboard_read']
  },
  {
    id: 'pages',
    title: 'Swatches and mockups',
    description: 'Live pages, mockups and images. Loaded when you ask for one',
    use: 'make a page, app, diagram, mockup or image the user can open, and look at it',
    asks: /\b(swatch(es)?|mock-?ups?|landing page|web ?page|dashboard|prototype|(draw|paint|sketch|illustrate) (me |us )?(an?|the|some)|(make|create|generate|design)\b[^.\n]{0,30}\b(image|picture|illustration|logo|icon|poster))\b/i,
    tools: ['publish_swatch', 'look_at_swatch', 'publish_mockup', 'look_at_mockup', 'generate_image']
  },
  {
    id: 'setup',
    title: 'Cloth setup',
    description: 'Make skills, tools, agents, automations and themes from a chat. Loaded when you ask',
    use: 'make skills, tools, agents and automations, add MCP servers and model providers, change the chat theme',
    asks: /\b(make|create|add|set up|write|build)\b[^.\n]{0,40}\b(skill|automation|custom tool|saved agent|mcp server|model provider|chat theme)\b/i,
    tools: ['skill_create', 'tool_create', 'agent_create', 'automation_create', 'mcp_server_add', 'provider_add', 'chat_theme', 'mcp_resource', 'mcp_prompt']
  },
  {
    id: '3d',
    title: '3D and games',
    description: 'Models, levels, textures and lighting. Turn on for work that needs it',
    use: 'build and check 3D models, levels, terrain, textures and lighting',
    optional: true,
    asks: /\b(3d|three\.?js|webgl|glb|gltf)\b/i,
    tools: ['sculta_eval', 'sculta_inspect', 'sculta_tx', 'sculta_export', 'terrain_generate', 'pbr_bake', 'polyhaven_search', 'polyhaven_download', 'gltf_inspect', 'gltf_optimize', 'gen3d_from_image', 'texture_generate', 'level_layout', 'decal_place', 'light_bake', 'reflection_capture', 'walk_test']
  },
  {
    id: 'audio',
    title: 'Audio',
    description: 'Make sound effects and music. Turn on for work that needs it',
    use: 'make sound effects and music',
    optional: true,
    asks: /\b(sound effects?|music|audio)\b/i,
    tools: ['audio_synth', 'gen_audio_ai']
  }
]

const PACK_OF = new Map(TOOL_PACKS.flatMap((p) => p.tools.map((t) => [t, p.id] as const)))

export function packOf(tool: string): ToolPackId | null {
  return PACK_OF.get(tool) ?? null
}

export function packOn(settings: { toolPacks?: Record<string, boolean> } | null | undefined, id: string): boolean {
  const pack = TOOL_PACKS.find((p) => p.id === id)
  if (!pack) return false
  if (pack.always) return true
  const chosen = settings?.toolPacks?.[id]
  return pack.optional ? chosen === true : chosen !== false
}

export function packsAskedFor(text: string): Set<ToolPackId> {
  const found = packsNamedIn(text)
  for (const p of TOOL_PACKS) if (p.asks?.test(text)) found.add(p.id)
  return found
}

export function packsNamedIn(text: string): Set<ToolPackId> {
  const found = new Set<ToolPackId>()
  for (const word of text.match(/\b[a-z0-9]+(?:_[a-z0-9]+)+\b/g) ?? []) {
    const id = PACK_OF.get(word)
    if (id) found.add(id)
  }
  return found
}
