export type ToolPackId = 'core' | 'code' | 'web' | 'knowledge' | 'plans' | 'pages' | 'setup' | '3d' | 'audio'

export interface ToolPack {
  id: ToolPackId
  title: string
  description: string
  use: string
  always?: boolean
  chatsOnly?: boolean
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
    description: 'Search by structure, check types, review changes. Loaded when a chat has a folder',
    use: 'search and change code by structure, find symbols, check types, see git changes, read the terminal',
    asks: /\b(callers? of|(who|what) calls|(every|all|find) (the )?(callers?|usages?|references?)\b|where\b[^.\n]{0,40}\bis\b[^.\n]{0,40}\b(used|called|defined)|git diff|(uncommitted|unstaged|staged) (changes|work|files)|(since|in) (the|my) last commit|(what|which files) (have i|did i|has|have) changed|type ?errors?)\b/i,
    tools: ['ast_grep', 'ast_edit', 'code_search', 'lsp', 'git_diff', 'merge_confidence', 'terminal_read', 'run_script']
  },
  {
    id: 'web',
    title: 'Web',
    description: 'Search and read pages. Loaded when a task needs it',
    use: 'search the web and read pages',
    asks: /https?:\/\/(?!localhost|127\.0\.0\.1)|\b(the web|the internet|search online|look (it up )?online|google (for|it)|who won|the weather|(the|latest|recent|today['’]s) news|(latest|newest) (stable )?(version|release)|(current|today['’]s|latest) (price|weather|exchange rate|score)s?|(price|exchange rate) of)\b/i,
    tools: ['web_search', 'web_fetch']
  },
  {
    id: 'knowledge',
    title: 'Knowledge and memory',
    description: 'Search your documents, past chats and memories. Loaded when a task needs it',
    use: "search and add to the user's indexed documents, memories and past chats",
    asks: /\b(knowledge base|my (documents|docs|notes)|(past|earlier|last|previous|other) (chats?|conversations?)|in (our|another) (chats?|conversations?)|what did we (decide|agree|say|discuss)|remember (that|this|my|to))\b/i,
    tools: ['rag_search', 'rag_index', 'memory_save', 'memory_recall', 'session_list', 'session_read', 'session_search']
  },
  {
    id: 'plans',
    title: 'Plans, tickets and agents',
    description: 'Loaded in Plan, Build and by /openspec and /squads',
    use: 'keep a todo list for work of three or more steps, hand jobs to subagents',
    asks: /<agent-mention |\b(sub-?agents?|to-?do list|in parallel|delegate (this|it|them|these|the work)|(give|hand|send|split)\b[^.\n]{0,60}\b(helpers|agents))\b/i,
    tools: ['todo_write', 'present_plan', 'ask_questions', 'finish_stage', 'openspec', 'openspec_step', 'task', 'blackboard_write', 'blackboard_read']
  },
  {
    id: 'pages',
    title: 'Swatches and mockups',
    description: 'Live pages, mockups and images. Loaded when you ask for one',
    use: 'make a page, app, diagram, mockup or image the user can open, and look at it',
    asks: /\b(swatch(es)?|mock-?ups?|landing page|web ?page|dashboard|prototype|wireframe|infographic|(draw|paint|sketch|illustrate) (me |us )?(an?|the|some)|(make|create|generate|design)\b[^.\n]{0,30}\b(image|picture|illustration|logo|icon|poster))\b/i,
    tools: ['publish_swatch', 'look_at_swatch', 'publish_mockup', 'look_at_mockup', 'generate_image']
  },
  {
    id: 'setup',
    title: 'Cloth setup',
    description: 'Make skills, tools, agents, automations and themes from a chat. Loaded when you ask',
    use: 'make skills, tools, agents and automations, add MCP servers and model providers, change the chat theme',
    asks: /\b(make|create|add|set up|write|build)\b[^.\n]{0,40}\b(skill|automation|custom tool|saved agent|mcp server|model provider|chat theme|agent (that|which|who|to|for))\b|\b(every|each) (mon|tues|wednes|thurs|fri|satur|sun|week)day\b|\b(every|each) (day|morning|evening|night|week|month|hour) at \d|^\s*(every|each) (\d+ )?(day|morning|evening|night|week|month|hour|minute)s?\b|\bremind me (to|every|at|on|in|tomorrow)\b/im,
    tools: ['skill_create', 'tool_create', 'agent_create', 'automation_create', 'mcp_server_add', 'provider_add', 'chat_theme', 'mcp_resource', 'mcp_prompt']
  },
  {
    id: '3d',
    title: '3D and games',
    description: 'Models, levels, textures and lighting. Loaded when a task needs it',
    use: 'build and check 3D models, levels, terrain, textures and lighting',
    chatsOnly: true,
    asks: /\b(3d|three\.?js|webgl|glb|gltf|low[- ]?poly|heightmap|(make|create|generate|build|model|design|sculpt)\b[^.\n]{0,30}\b(terrain|figurine))\b/i,
    tools: ['sculta_eval', 'sculta_inspect', 'sculta_tx', 'sculta_export', 'terrain_generate', 'pbr_bake', 'polyhaven_search', 'polyhaven_download', 'gltf_inspect', 'gltf_optimize', 'gen3d_from_image', 'texture_generate', 'level_layout', 'decal_place', 'light_bake', 'reflection_capture', 'walk_test']
  },
  {
    id: 'audio',
    title: 'Audio',
    description: 'Make sound effects and music. Loaded when a task needs it',
    use: 'make sound effects and music',
    chatsOnly: true,
    asks: /\b(sound effects?|sfx|music|audio|soundtrack|jingle|(compose|make|create|generate|write)\b[^.\n]{0,30}\b(tune|melody))\b/i,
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
  return settings?.toolPacks?.[id] !== false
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
