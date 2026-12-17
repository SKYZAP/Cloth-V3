export const AGENT_TOKEN = /(^|\s)@([a-z0-9][a-z0-9-]*)(?=\s|$)/gi

export function agentSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function mentionedAgents(text: string, known: ReadonlySet<string>): string[] {
  const out: string[] = []
  for (const m of text.matchAll(AGENT_TOKEN)) {
    const slug = m[2].toLowerCase()
    if (known.has(slug) && !out.includes(slug)) out.push(slug)
  }
  return out
}

export function mentionAt(value: string, caret: number): { query: string; start: number; end: number } | null {
  const m = /(^|\s)@([a-z0-9-]*)$/i.exec(value.slice(0, caret))
  if (!m) return null
  const rest = /^[a-z0-9-]*/i.exec(value.slice(caret))?.[0] ?? ''
  return { query: m[2].toLowerCase(), start: caret - m[2].length - 1, end: caret + rest.length }
}
