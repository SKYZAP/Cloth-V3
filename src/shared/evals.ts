import type { ModelRef } from './types'

export interface EvalCase {
  id: string
  prompt: string
  system?: string
  /** Substrings that must appear in the output (case-insensitive). */
  contains?: string[]
  /** Substrings that must NOT appear in the output (case-insensitive). */
  notContains?: string[]
  /** Regex pattern that must match. */
  regex?: string
  /** Require valid JSON in the reply. */
  jsonValid?: boolean
  /** Optional rubric for LLM-as-judge grading (0–10). */
  rubric?: string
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
