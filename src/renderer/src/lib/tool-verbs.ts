import type { ToolTrace as Trace } from '@shared/types'
import { todosOf } from './activity'

export function summarize(t: Trace): string {
  const a = (t.args ?? {}) as Record<string, unknown>
  if (t.name === 'rag_search') return `“${a.query ?? ''}”${Array.isArray(a.collections) && a.collections.length ? ` · ${a.collections.join(', ')}` : ''}`
  if (t.name === 'web_search') return `“${a.query ?? ''}”`
  if (t.name === 'web_fetch') return String(a.url ?? '')
  if (t.name === 'skill_use') return `${a.name ?? ''}${a.file ? ` / ${a.file}` : ''}`
  if (['read_file', 'list_dir', 'read', 'ls', 'write', 'edit'].includes(t.name)) return String(a.path ?? '.')
  if (t.name === 'find') return `${a.pattern ?? ''}${a.path ? ` in ${a.path}` : ''}`
  if (t.name === 'bash' || t.name === 'powershell') return `$ ${String(a.command ?? '').split('\n')[0]}${a.run_in_background ? ' (in the background)' : ''}`
  if (t.name === 'shell_output' || t.name === 'shell_stop') return String(a.id ?? '')
  if (t.name === 'todo_write') {
    const todos = todosOf(t.args)
    const current = todos.find((x) => x.status === 'in_progress')
    return `${todos.filter((x) => x.status === 'completed').length}/${todos.length} done${current ? ` · ${current.content}` : ''}`
  }
  if (t.name === 'task') return String(a.description ?? '')
  if (t.name === 'work_in_worktree') return String(a.reason ?? '')
  if (t.name === 'agent_mention') return String(a.name ?? '')
  if (t.name === 'generate_image') return String(a.prompt ?? '')
  if (t.name === 'look_at_mockup') return `${a.board ?? ''}${a.width ? ` at ${a.width} px` : ''}`
  if (t.name === 'computer') {
    const at = Array.isArray(a.coordinate) ? ` [${a.coordinate.join(', ')}]` : ''
    const from = Array.isArray(a.start_coordinate) ? ` from [${a.start_coordinate.join(', ')}]` : ''
    const text = typeof a.text === 'string' ? ` “${a.text.length > 40 ? `${a.text.slice(0, 40)}…` : a.text}”` : ''
    return `${String(a.action ?? '').replace(/_/g, ' ')}${from}${at}${a.scroll_direction ? ` ${a.scroll_direction}` : ''}${text}`
  }
  if (t.name === 'ask_user') return String(a.question ?? '')
  if (t.name === 'mcp_discover') return [a.server, a.query].filter(Boolean).join(' · ')
  if (t.name === 'load_tools') return Array.isArray(a.packs) ? a.packs.join(', ') : ''
  if (t.name === 'rag_index') return `→ ${a.collection ?? ''}${a.title ? ` · ${a.title}` : Array.isArray(a.urls) && a.urls.length ? ` · ${a.urls[0]}` : ''}`
  if (t.name === 'skill_create' || t.name === 'tool_create') return String(a.name ?? '')
  if (t.name === 'lsp') return [a.action, a.symbol ?? a.query, a.newName ? `→ ${a.newName}` : '', a.path ? `· ${a.path}${a.line ? `:${a.line}` : ''}` : ''].filter(Boolean).join(' ')
  if (t.name === 'ast_grep') return `${a.pattern ?? ''}${a.path ? ` in ${a.path}` : ''}`
  if (t.name === 'ast_edit') return `${a.pattern ?? ''} → ${a.rewrite ?? ''}`
  if (t.name === 'grep') return `/${a.pattern ?? ''}/ ${a.path ?? ''}`
  const s = JSON.stringify(a)
  return s === '{}' ? '' : s.slice(0, 80)
}

const VERBS: Record<string, string> = {
  look_at_mockup: 'Looked at',
  look_at_swatch: 'Inspected render',
  walk_test: 'Walk-tested',
  texture_generate: 'Made textures in',
  level_layout: 'Laid out level in',
  decal_place: 'Placed decals on',
  light_bake: 'Baked light for',
  reflection_capture: 'Captured reflections in',
  publish_mockup: 'Published mockup',
  sculta_eval: 'Modeled 3D',
  sculta_inspect: 'Inspected 3D',
  sculta_tx: 'Snapshot 3D',
  sculta_export: 'Exported 3D',
  read: 'Read',
  read_file: 'Read',
  ls: 'Listed',
  list_dir: 'Listed',
  grep: 'Searched',
  find: 'Searched',
  ast_grep: 'Searched',
  lsp: 'Looked up',
  write: 'Wrote',
  edit: 'Edited',
  ast_edit: 'Rewrote',
  bash: 'Ran',
  powershell: 'Ran',
  web_search: 'Searched',
  web_fetch: 'Fetched',
  rag_search: 'Searched',
  rag_index: 'Saved',
  skill_list: 'Listed skills',
  skill_use: 'Used skill',
  skill_create: 'Created skill',
  tool_create: 'Created tool',
  agent_mention: 'Handed to',
  ask_user: 'Asked',
  git_diff: 'Read the changes',
  computer: 'Used computer',
  mcp_discover: 'Discovered tools',
  load_tools: 'Loaded tools'
}

export function toolVerb(t: Trace): { verb: string; target: string } {
  const [, server, ...tool] = t.name.split('__')
  const verb = VERBS[t.name] ?? (t.name.startsWith('mcp__') && tool.length ? `${server} ${tool.join(' ').replace(/_/g, ' ')}` : t.name.replace(/_/g, ' '))
  const target = t.name === 'bash' || t.name === 'powershell' ? String((t.args as { command?: unknown })?.command ?? '').split('\n')[0] : t.name.startsWith('mcp__') ? argValues(t.args) : summarize(t)
  return { verb, target }
}

const LIVE: Record<string, string> = {
  read: 'Reading',
  read_file: 'Reading',
  ls: 'Listing',
  list_dir: 'Listing',
  grep: 'Searching for',
  find: 'Looking for',
  ast_grep: 'Searching for',
  lsp: 'Looking up',
  write: 'Writing',
  edit: 'Editing',
  ast_edit: 'Rewriting',
  bash: 'Running',
  powershell: 'Running',
  shell_output: 'Checking on a command',
  shell_stop: 'Stopping a command',
  terminal_read: 'Reading the terminal',
  git_diff: 'Reading the changes',
  merge_confidence: 'Scoring the change',
  remember: 'Remembering',
  web_search: 'Searching the web for',
  web_fetch: 'Fetching',
  rag_search: 'Searching knowledge for',
  rag_collections: 'Listing knowledge',
  rag_index: 'Saving to knowledge',
  save_to_knowledge: 'Saving to knowledge',
  skill_list: 'Looking through skills',
  skill_use: 'Using the skill',
  skill_create: 'Creating the skill',
  tool_create: 'Creating the tool',
  task: 'Handing off',
  agent_mention: 'Asking',
  agent_create: 'Creating an agent',
  computer: 'Using the computer',
  generate_image: 'Making an image of',
  look_at_mockup: 'Looking at',
  look_at_swatch: 'Rendering preview of',
  walk_test: 'Walk-testing',
  texture_generate: 'Making textures in',
  level_layout: 'Laying out level in',
  decal_place: 'Placing decals on',
  light_bake: 'Baking light for',
  reflection_capture: 'Capturing reflections in',
  publish_mockup: 'Publishing a mockup',
  publish_swatch: 'Publishing a swatch',
  sculta_eval: 'Modeling 3D geometry',
  sculta_inspect: 'Inspecting 3D scene',
  sculta_tx: 'Managing 3D snapshot',
  sculta_export: 'Exporting 3D asset',
  make_slides: 'Making slides',
  todo_write: 'Updating the plan',
  present_plan: 'Writing the plan',
  ask_user: 'Asking you',
  ask_questions: 'Asking you',
  session_list: 'Looking through past chats',
  session_read: 'Reading a past chat',
  mcp_server_add: 'Adding an MCP server',
  provider_add: 'Adding a provider',
  automation_create: 'Creating an automation',
  mcp_discover: 'Finding tools in',
  load_tools: 'Loading tools',
  notify: 'Sending a notification',
  openspec_step: 'Updating the spec'
}

const NO_TARGET = new Set(['todo_write', 'present_plan', 'skill_list', 'rag_collections', 'session_list', 'shell_output', 'shell_stop', 'terminal_read', 'git_diff', 'merge_confidence'])

const cap = (s: string) => s && s[0].toUpperCase() + s.slice(1)

export function liveVerb(name: string): string {
  if (name.startsWith('mcp__')) return `Using ${name.split('__')[1] ?? 'a server'}`
  return LIVE[name] ?? cap(name.replace(/_/g, ' '))
}

export function liveStep(t: Trace): { verb: string; target: string } {
  const verb = liveVerb(t.name)
  if (NO_TARGET.has(t.name)) return { verb, target: '' }
  if (t.name.startsWith('mcp__')) {
    const tool = t.name.split('__').slice(2).join(' ').replace(/_/g, ' ')
    const args = argValues(t.args)
    return { verb, target: args ? `${tool} · ${args}` : tool }
  }
  if (t.name === 'bash' || t.name === 'powershell') return { verb, target: String((t.args as { command?: unknown })?.command ?? '').split('\n')[0] }
  const a = (t.args ?? {}) as Record<string, unknown>
  if (['read', 'read_file', 'ls', 'list_dir', 'write', 'edit'].includes(t.name)) return { verb, target: typeof a.path === 'string' ? a.path : '' }
  if (t.name === 'grep' || t.name === 'ast_grep') return { verb, target: typeof a.pattern === 'string' ? a.pattern : '' }
  if (t.name === 'web_search' || t.name === 'rag_search') return { verb, target: typeof a.query === 'string' && a.query ? `“${a.query}”` : '' }
  if (t.name === 'task') return { verb, target: typeof a.description === 'string' ? a.description : '' }
  if (t.name === 'agent_mention') return { verb, target: typeof a.name === 'string' ? a.name : '' }
  const s = summarize(t)
  return { verb, target: s.startsWith('{') ? '' : s }
}

function argValues(args: unknown): string {
  if (!args || typeof args !== 'object') return ''
  return Object.values(args as Record<string, unknown>)
    .filter((v) => (typeof v === 'string' && v.trim()) || typeof v === 'number')
    .map(String)
    .join(' · ')
}
