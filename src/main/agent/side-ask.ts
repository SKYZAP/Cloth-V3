import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ModelRef } from '@shared/types'
import type { ProviderService } from '../providers/providers'
import { hidden } from './chat-text'

export function buildTitleExcerpt(raw: AgentMessage[]): { text: string; turns: number } | null {
  const said = (m: AgentMessage) => {
    const c = (m as { content?: unknown }).content
    const parts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b) => b?.type === 'text' && !hidden(String(b.text))).map((b) => String(b.text)) : []
    return parts.join('\n').replace(/\s+/g, ' ').trim()
  }
  const users = raw.filter((m) => m.role === 'user').map(said).filter(Boolean)
  if (!users.length) return null
  const reply = raw.filter((m) => m.role === 'assistant').map(said).find(Boolean) ?? ''
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)
  const text = [
    ...users.slice(0, 2).map((u) => `User: ${clip(u, 700)}`),
    reply ? `Assistant: ${clip(reply, 700)}` : '',
    ...(users.length > 2 ? users.slice(-2).map((u) => `User (later): ${clip(u, 400)}`) : [])
  ]
    .filter(Boolean)
    .join('\n\n')
  return { text, turns: users.length }
}

export async function runSideAsk(input: {
  providers: ProviderService
  model: ModelRef
  workspace: string | null
  rawMessages: AgentMessage[]
  question: string
  history: { role: 'user' | 'assistant'; text: string }[]
}): Promise<string> {
  const q = input.question.trim()
  if (!q) throw new Error('Enter a question first')
  const said = (m: AgentMessage) => {
    const c = (m as { content?: unknown }).content
    const parts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b) => b?.type === 'text' && !hidden(String(b.text))).map((b) => String(b.text)) : []
    return parts.join('\n').trim()
  }
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)
  const recent = input.rawMessages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${clip(said(m), 900)}`)
    .filter((line) => !line.endsWith(': '))
  const prior = input.history.slice(-6).map((h) => `${h.role === 'user' ? 'Side question' : 'Side answer'}: ${clip(h.text, 600)}`)
  const context = [
    input.workspace ? `Workspace: ${input.workspace}` : '',
    recent.length ? `Recent thread excerpt:\n${recent.join('\n\n')}` : '',
    prior.length ? `Earlier side chat:\n${prior.join('\n')}` : ''
  ]
    .filter(Boolean)
    .join('\n\n')
  const { text } = await input.providers.complete(input.model, {
    system: 'You are answering a quick tangential side question alongside an active coding thread. Be concise, direct, and accurate. Do not claim to have edited files.',
    prompt: context ? `${context}\n\nQuestion: ${q}` : q,
    maxTokens: 900,
    temperature: 0.2,
    thinking: 'off'
  })
  return text.trim() || '(No response)'
}
