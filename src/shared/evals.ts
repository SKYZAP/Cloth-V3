import type { AgentCheckId } from './agent-check'
import type { ModelRef } from './types'

export interface EvalCase {
  id: string
  name?: string
  agent?: AgentCheckId
  prompt: string
  system?: string
  contains?: string[]
  notContains?: string[]
  regex?: string
  jsonValid?: boolean
  rubric?: string
}

export interface EvalSet {
  id: string
  name: string
  cases: EvalCase[]
  builtin?: boolean
}

export type EvalEvent =
  | { type: 'started'; caseId: string; model: ModelRef }
  | { type: 'result'; caseId: string; result: EvalModelResult }

export const caseName = (c: Pick<EvalCase, 'name' | 'prompt' | 'id'>) => c.name?.trim() || c.prompt.trim().split('\n')[0].slice(0, 60) || c.id

const quoted = (list: string[]) => list.map((s) => `“${s}”`).join(', ')

export function whatIsChecked(c: EvalCase): string {
  if (c.agent) return c.prompt
  const parts = [
    c.contains?.length && `includes ${quoted(c.contains)}`,
    c.notContains?.length && `leaves out ${quoted(c.notContains)}`,
    c.regex && `matches the pattern /${c.regex}/`,
    c.jsonValid && 'is valid JSON',
    c.rubric && 'gets at least 6 of 10 from the judge'
  ].filter((x): x is string => !!x)
  return parts.length ? `The answer ${parts.join(', ')}.` : 'Only that the model answers.'
}

export function problemOf(r: EvalModelResult): string | null {
  return r.passed ? null : r.error || r.failures[0] || 'Failed'
}

export interface EvalModelResult {
  model: ModelRef
  output: string
  error: string | null
  durationMs: number
  passed: boolean
  score: number
  failures: string[]
  judgeNotes?: string
}

export interface EvalCaseReport {
  caseId: string
  name?: string
  prompt: string
  results: EvalModelResult[]
}

export interface EvalSuiteReport {
  id: string
  name: string
  startedAt: number
  finishedAt: number
  models: ModelRef[]
  cases: EvalCaseReport[]
  summary: { model: ModelRef; passed: number; total: number; avgScore: number; avgMs: number }[]
}

export interface ArenaComparison {
  id: string
  prompt: string
  startedAt: number
  finishedAt: number
  entries: { model: ModelRef; output: string; error: string | null; durationMs: number; rank?: number; rationale?: string }[]
  winner?: ModelRef | null
}
