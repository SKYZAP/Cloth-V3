import type { Agent, AgentMessage } from '@earendil-works/pi-agent-core'
import { cutOffEmpty, silentEmptyReply } from './compaction'

export type StuckKind = 'retrying' | 'failing' | 'looping' | 'silent'

export interface StuckSignal {
  kind: StuckKind
  times: number
  problem: string
}

const LIMIT = 3
const WAITS = new Set(['shell_output', 'terminal_read', 'shell_stop', 'todo_write', 'computer', 'ask_user'])
const NOT_ITS_FAULT = /^(The user declined|This chat is in Plan mode|This needs approval|The chat was stopped|Interrupted|Cancelled|Command aborted)/

const keyOf = (name: string, args: unknown) => `${name} ${JSON.stringify(args ?? null)}`

export class StuckWatch {
  private failed = new Map<string, number>()
  private last = { seen: '', times: 0 }
  private row = 0
  private found: { signal: StuckSignal; key: string } | null = null

  get signal(): StuckSignal | null {
    return this.found?.signal ?? null
  }

  step(name: string, args: unknown, isError: boolean, result: string): void {
    const key = keyOf(name, args)
    if (!isError) {
      this.row = 0
      this.failed.delete(key)
      if (WAITS.has(name)) return
      const seen = `${key}\n${result}`
      this.last = { seen, times: this.last.seen === seen ? this.last.times + 1 : 1 }
      if (this.last.times >= LIMIT) this.found = { signal: { kind: 'looping', times: this.last.times, problem: result }, key }
      else if (this.found?.signal.kind !== 'retrying' || this.found.key === key) this.found = null
      return
    }
    if (NOT_ITS_FAULT.test(result)) return
    this.row += 1
    this.last = { seen: '', times: 0 }
    const times = (this.failed.get(key) ?? 0) + 1
    this.failed.set(key, times)
    if (times >= LIMIT) this.found = { signal: { kind: 'retrying', times, problem: result }, key }
    else if (this.row >= LIMIT && this.found?.signal.kind !== 'retrying') this.found = { signal: { kind: 'failing', times: this.row, problem: result }, key: 'row' }
  }

  silent(): void {
    this.found ??= { signal: { kind: 'silent', times: 1, problem: '' }, key: 'silent' }
  }
}

export function stuckTitle(model: string, s: StuckSignal): string {
  if (s.kind === 'retrying') return `${model} has tried this ${s.times} times without fixing it`
  if (s.kind === 'failing') return `The last ${s.times} steps by ${model} all failed`
  if (s.kind === 'looping') return `${model} keeps repeating the same step`
  return `${model} stopped without an answer`
}

const textOf = (result: unknown): string => {
  const content = (result as { content?: { type: string; text?: string }[] } | undefined)?.content
  return Array.isArray(content) ? content.map((c) => (c.type === 'text' ? (c.text ?? '') : '')).join('\n') : ''
}

export function watchAgent(agent: Pick<Agent, 'subscribe'>, onStuck: (s: StuckSignal) => void): { ended(messages: AgentMessage[]): StuckSignal | null } {
  const watch = new StuckWatch()
  const args = new Map<string, unknown>()
  agent.subscribe((e) => {
    if (e.type === 'tool_execution_start') args.set(e.toolCallId, e.args)
    if (e.type !== 'tool_execution_end') return
    watch.step(e.toolName, args.get(e.toolCallId), e.isError, textOf(e.result))
    args.delete(e.toolCallId)
    if (watch.signal) onStuck(watch.signal)
  })
  return {
    ended(messages) {
      const last = messages.findLast((m) => m.role === 'assistant')
      if (silentEmptyReply(last) || cutOffEmpty(last)) watch.silent()
      return watch.signal
    }
  }
}
