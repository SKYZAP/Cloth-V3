export const SKILL_TOKEN = /(^|\s)\/([a-z0-9][a-z0-9-]*)(?=\s|$)/gi

export function invokedSkills(text: string, known: ReadonlySet<string>): string[] {
  const out: string[] = []
  for (const m of text.matchAll(SKILL_TOKEN)) {
    const name = m[2].toLowerCase()
    if (known.has(name) && !out.includes(name)) out.push(name)
  }
  return out
}

export function unknownSkills(text: string, known: ReadonlySet<string>): string[] {
  return [...text.matchAll(SKILL_TOKEN)].map((m) => m[2]).filter((n) => !known.has(n.toLowerCase())).map((n) => `/${n}`)
}

export function slashAt(value: string, caret: number): { query: string; start: number; end: number } | null {
  const m = /(^|\s)\/([a-z0-9-]*)$/i.exec(value.slice(0, caret))
  if (!m) return null
  const rest = /^[a-z0-9-]*/i.exec(value.slice(caret))?.[0] ?? ''
  return { query: m[2].toLowerCase(), start: caret - m[2].length - 1, end: caret + rest.length }
}

export type SlashGroup = 'ways' | 'chat' | 'skills'

export const SLASH_GROUPS: { id: SlashGroup; name: string }[] = [
  { id: 'ways', name: 'Ways to work' },
  { id: 'chat', name: 'This chat' },
  { id: 'skills', name: 'Skills' }
]

export interface SlashCommand {
  name: string
  group: Exclude<SlashGroup, 'skills'>
  description: string
  badge?: string
}

export const SLASH_COMMANDS = [
  { name: 'plan', group: 'ways', description: 'Look first and write a plan. Changes nothing' },
  { name: 'openspec', group: 'ways', description: 'Short proposal and task list, then build it on a branch' },
  { name: 'squads', group: 'ways', description: 'A team of agents takes a feature from idea to review', badge: 'Experimental' },
  { name: 'undo', group: 'chat', description: 'Undo the last file change' },
  { name: 'compact', group: 'chat', description: 'Shorten earlier messages to free up space' },
  { name: 'strip', group: 'chat', description: 'Drop long tool results from the context' },
  { name: 'fork', group: 'chat', description: 'Copy this chat into a new one' },
  { name: 'worktree', group: 'chat', description: 'Work on a separate copy of the repository' },
  { name: 'model', group: 'chat', description: 'Switch the model' },
  { name: 'terminal', group: 'chat', description: 'Open or close the terminal' },
  { name: 'export', group: 'chat', description: 'Copy this chat as Markdown' },
  { name: 'new', group: 'chat', description: 'Start a new chat in this project' }
] as const satisfies readonly SlashCommand[]

export type SlashName = (typeof SLASH_COMMANDS)[number]['name']

const ALIASES: Record<string, SlashName> = { clear: 'new', squad: 'squads' }

const rank = (name: string, q: string) => (name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3)

export function matchCommands<T extends SlashCommand>(query: string, commands: readonly T[]): T[] {
  const q = query.toLowerCase()
  if (!q) return [...commands]
  const alias = Object.entries(ALIASES).filter(([a]) => a.startsWith(q)).map(([, name]) => name as string)
  const hit = commands.filter((c) => c.name.includes(q) || alias.includes(c.name) || c.description.toLowerCase().includes(q))
  return SLASH_GROUPS.flatMap((g) => hit.filter((c) => c.group === g.id).sort((a, b) => rank(a.name, q) - rank(b.name, q)))
}

export function leadingWay(text: string): { name: 'plan' | 'openspec' | 'squads'; rest: string } | null {
  const m = /^\s*\/(plan|openspec|squads)(?:\s+([\s\S]*))?$/i.exec(text)
  return m ? { name: m[1].toLowerCase() as 'plan' | 'openspec' | 'squads', rest: (m[2] ?? '').trim() } : null
}
