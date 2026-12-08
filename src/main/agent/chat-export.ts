import type { ChatSession, UiMessage } from '@shared/types'

/** One chat as exported: its settings and every message, tool calls and their results included. */
export interface ExportedChat {
  session: ChatSession
  messages: UiMessage[]
}

/** The complete record: everything Cloth keeps for these chats, as JSON. */
export function chatsJson(chats: ExportedChat[], version: string, now = Date.now()): string {
  return JSON.stringify({ format: 'cloth.chats', version: 1, app: version, exportedAt: new Date(now).toISOString(), chats }, null, 2)
}

const when = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
/** A fence longer than any run of backticks in the text, so the text can't close it. */
const fence = (text: string, lang = '') => {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((r) => r.length))
  const f = '`'.repeat(longest + 1)
  return `${f}${lang}\n${text}\n${f}`
}
const details = (summary: string, body: string) => `<details>\n<summary>${summary}</summary>\n\n${body}\n\n</details>`
const pretty = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2) ?? '')

function settings(s: ChatSession, agentName?: string, projectName?: string): string {
  const rows: [string, string][] = [
    ['Model', s.model ? `${s.model.modelId} (${s.model.providerId})` : 'None'],
    ['Agent', agentName ?? (s.agentId ? s.agentId : 'Default')],
    ['Project', projectName ?? (s.projectId ?? 'None')],
    ['Folder', s.worktree?.origin ?? s.workspace ?? 'None'],
    ...(s.worktree ? ([['Branch', s.worktree.branch]] as [string, string][]) : []),
    ['Runs in', s.container ? 'Linux container' : 'This computer'],
    ['Permissions', `${s.permissions}, ${s.fileAccess === 'write' ? 'can change files' : 'reads files only'}`],
    ['Started', when(s.createdAt)],
    ['Last active', when(s.updatedAt)],
    ...(s.archivedAt ? ([['Archived', when(s.archivedAt)]] as [string, string][]) : [])
  ]
  const table = ['| Setting | Value |', '| --- | --- |', ...rows.map(([k, v]) => `| ${k} | ${v.replace(/\|/g, '\\|')} |`)].join('\n')
  return s.systemPrompt.trim() ? `${table}\n\n**Instructions**\n\n${fence(s.systemPrompt.trim())}` : table
}

function message(m: UiMessage): string {
  const head = `### ${m.role === 'user' ? 'You' : m.model || 'Assistant'} · ${when(m.createdAt)}${m.archived ? ' (summarised away)' : ''}`
  const parts: string[] = [head]
  if (m.summary) parts.push(details('Summary of the earlier conversation', m.summary))
  if (m.skills?.length) parts.push(`Skills: ${m.skills.map((n) => `/${n}`).join(', ')}`)
  if (m.agents?.length) parts.push(`Agents: ${m.agents.map((n) => `@${n}`).join(', ')}`)
  if (m.attachments?.length) parts.push(`Attached: ${m.attachments.map((a) => (a.kind === 'file' ? a.name : 'an image')).join(', ')}`)
  for (const b of m.blocks) {
    if (b.type === 'text' && b.text.trim()) parts.push(b.text.trim())
    else if (b.type === 'thinking' && b.text.trim()) parts.push(details('Thinking', b.text.trim()))
    else if (b.type === 'tool') {
      const t = b.trace
      const took = t.durationMs != null ? `, ${(t.durationMs / 1000).toFixed(1)}s` : ''
      const body = [`**Input**\n\n${fence(pretty(t.args), 'json')}`, `**Result**\n\n${fence(t.result || '(none)')}`]
      if (t.changes?.length) body.push(`**Files changed:** ${t.changes.map((c) => c.path).join(', ')}`)
      parts.push(details(`Tool: ${t.name} (${t.status}${took})`, body.join('\n\n')))
    }
  }
  if (m.error) parts.push(`> **Error:** ${m.error}`)
  if (m.usage) parts.push(`_${m.usage.input + (m.usage.cached ?? 0)} tokens in, ${m.usage.output} out${m.usage.cost ? `, $${m.usage.cost.toFixed(4)}` : ''}_`)
  return parts.join('\n\n')
}

/** A readable copy: each chat's settings, then the conversation with thinking and tool calls folded away. */
export function chatsMarkdown(chats: ExportedChat[], names: { agents?: Record<string, string>; projects?: Record<string, string> } = {}): string {
  return chats
    .map(({ session: s, messages }) => {
      const usage = messages.reduce((n, m) => ({ cost: n.cost + (m.usage?.cost ?? 0), tokens: n.tokens + (m.usage ? m.usage.input + (m.usage.cached ?? 0) + m.usage.output : 0) }), { cost: 0, tokens: 0 })
      const total = `_${messages.length} message${messages.length === 1 ? '' : 's'}, ${usage.tokens.toLocaleString('en-US')} tokens${usage.cost ? `, $${usage.cost.toFixed(4)}` : ''}_`
      const convo = messages.length ? messages.map(message).join('\n\n---\n\n') : '_No messages yet._'
      return `# ${s.title}\n\n${settings(s, s.agentId ? names.agents?.[s.agentId] : undefined, s.projectId ? names.projects?.[s.projectId] : undefined)}\n\n${total}\n\n## Conversation\n\n${convo}`
    })
    .join('\n\n\n')
}
