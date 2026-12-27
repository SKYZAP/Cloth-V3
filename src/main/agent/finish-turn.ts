import type { Agent, AgentMessage } from '@earendil-works/pi-agent-core'
import type { UserMessage } from '@earendil-works/pi-ai'
import { CHECK_CLOSE, CHECK_OPEN, hidden, PLAN_OPEN } from './chat-text'
import { cutOffEmpty, silentEmptyReply } from './compaction'
import type { ToolDetails, ToolScope } from './tools'

const MAX_LISTED = 30
const CUE = /\b(prints?|printed|repl(?:y|ies)|respond(?:s|ed)?|outputs?|messages?|errors?|says?|shows?|displays?|starting with|ends? with|reads?)\b[^`"“”]{0,60}$/i
const FLAG = /(^|[\s[])--?[a-z]/i
const CODE = /^(npm|npx|node|git|cd|const|let|var|import|export|function|return|await)\b|=>|;$|^[\w.]+\(/
const PLACEHOLDER = /<[\w -]+>|\{\w+\}|%[sd]/

const said = (m: UserMessage): string =>
  typeof m.content === 'string' ? m.content : m.content.flatMap((c) => (c.type === 'text' && !hidden(c.text) ? [c.text] : [])).join('\n')

export function exactTexts(request: string): string[] {
  const found = new Set<string>()
  for (const line of request.replace(/```[\s\S]*?```/g, '').split('\n')) {
    for (const m of line.matchAll(/`([^`]+)`|"([^"]+)"|“([^”]+)”/g)) {
      const text = m[1] ?? m[2] ?? m[3]
      const wordy = /\S\s/.test(text) && /\p{L}/u.test(text) && text.length <= 200
      if (!wordy || FLAG.test(text) || CODE.test(text)) continue
      const cued = CUE.test(line.slice(0, m.index))
      if (cued || (m[1] && (PLACEHOLDER.test(text) || /^[^\p{L}]*\p{Lu}/u.test(text)))) found.add(text)
    }
  }
  return [...found]
}

export function checkMessage(texts: string[]): UserMessage {
  const more = texts.length - MAX_LISTED
  const body = [
    'Before you finish: the request spells out exact texts, and passing tests don’t prove them, because the tests can expect the same wrong text.',
    'Run the program now the way its user would, not through the tests, in a temporary folder when it saves files. Trigger each text below, errors included, and compare every character that comes out with the request: anything extra, such as a prefix, is a difference too.',
    ...texts.slice(0, MAX_LISTED).map((t) => `- ${t}`),
    ...(more > 0 ? [`- and ${more} more in the request`] : []),
    'Fix each difference, in the tests too. If a text can’t be triggered here, run the closest part that produces it. Don’t repeat your summary: say in a sentence or two what you ran, what you fixed and what you couldn’t check.'
  ].join('\n')
  return { role: 'user', content: [{ type: 'text', text: `${CHECK_OPEN}\n${body}\n${CHECK_CLOSE}` }], timestamp: Date.now() }
}

function comparesOutput(scope: ToolScope): boolean {
  const guided = [scope.workflow?.()?.stage, scope.openspec?.()?.step].some((at) => at && at !== 'done')
  return !!scope.workspace && !!scope.shell && scope.fileAccess === 'write' && !scope.commandAllow?.length && !scope.depth && !guided
}

function requestText(message: UserMessage, messages: AgentMessage[]): string {
  const users = messages.filter((m): m is UserMessage => m.role === 'user')
  const approved = typeof message.content !== 'string' && message.content.some((c) => c.type === 'text' && c.text.startsWith(PLAN_OPEN))
  return [message, ...users.filter((m) => m !== message && (approved || m.timestamp >= message.timestamp))].map(said).join('\n')
}

export function finishTurns(agent: Pick<Agent, 'steer' | 'state' | 'hasQueuedMessages'>, message: UserMessage, scope: ToolScope, log: (what: string) => void): NonNullable<Agent['finishTurn']> {
  let emptyRetries = 0
  let changed = false
  let checked = false
  return ({ message: reply, toolResults }) => {
    changed ||= toolResults.some((r) => !r.isError && !!(r.details as ToolDetails | undefined)?.changes?.length)
    const isCutOff = cutOffEmpty(reply)
    const isSilent = !isCutOff && silentEmptyReply(reply)
    if (isCutOff || isSilent) {
      const limit = isCutOff ? 1 : 2
      if (emptyRetries >= limit) return
      emptyRetries += 1
      log(`empty assistant stop (${reply.stopReason}); continuing (${emptyRetries}/${limit})`)
      if (isSilent && emptyRetries >= 2) {
        const text = 'Your previous step ended without a visible reply. Summarize concisely what you completed and what (if anything) remains, or finish the remaining step.'
        agent.steer({ role: 'user', content: [{ type: 'text', text }], timestamp: Date.now() })
      }
      return { action: 'continue' }
    }
    if (checked || !changed || reply.stopReason !== 'stop' || reply.content.some((c) => c.type === 'toolCall')) return
    if (agent.hasQueuedMessages() || !comparesOutput(scope)) return
    const texts = exactTexts(requestText(message, agent.state.messages))
    if (!texts.length) return
    checked = true
    log(`comparing what the program prints with ${texts.length} exact texts from the request`)
    agent.steer(checkMessage(texts))
    return { action: 'continue' }
  }
}
