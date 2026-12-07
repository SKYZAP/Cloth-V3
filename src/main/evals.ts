import type { ModelRef } from '@shared/types'
import { errorMessage, newId, type Ctx } from './core/context'
import type { ProviderService } from './providers/providers'
import { parseJsonLoose } from './core/llm-json'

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

const HISTORY_KEY = 'evals.history'
const MAX_HISTORY = 30

/** Deterministic assertions over a model's response text. */
export function gradeDeterministic(output: string, c: EvalCase): { passed: boolean; failures: string[]; score: number } {
  const failures: string[] = []
  const lower = output.toLowerCase()
  for (const needle of c.contains ?? []) {
    if (!lower.includes(needle.toLowerCase())) failures.push(`Missing expected substring: "${needle}"`)
  }
  for (const bad of c.notContains ?? []) {
    if (lower.includes(bad.toLowerCase())) failures.push(`Contained forbidden substring: "${bad}"`)
  }
  if (c.regex) {
    try {
      if (!new RegExp(c.regex, 'm').test(output)) failures.push(`Did not match regex /${c.regex}/`)
    } catch {
      failures.push(`Invalid regex /${c.regex}/`)
    }
  }
  if (c.jsonValid && parseJsonLoose(output) === null) failures.push('Output was not valid JSON')
  const totalChecks = (c.contains?.length ?? 0) + (c.notContains?.length ?? 0) + (c.regex ? 1 : 0) + (c.jsonValid ? 1 : 0)
  const score = totalChecks === 0 ? 1 : Math.max(0, (totalChecks - failures.length) / totalChecks)
  return { passed: failures.length === 0, failures, score }
}

/**
 * Built-in Eval Suite & Side-by-Side Model Arena Runner.
 * Evaluates prompts and assertions across multiple models concurrently with optional LLM-as-judge scoring.
 */
export class EvalService {
  constructor(
    private ctx: Ctx,
    private providers: ProviderService
  ) {}

  history(): EvalSuiteReport[] {
    return this.ctx.kv.get<EvalSuiteReport[]>(HISTORY_KEY, [])
  }

  private saveReport(report: EvalSuiteReport): void {
    const prev = this.history()
    this.ctx.kv.set(HISTORY_KEY, [report, ...prev].slice(0, MAX_HISTORY))
  }

  async runSuite(input: {
    name: string
    models: ModelRef[]
    cases: EvalCase[]
    judgeModel?: ModelRef | null
    temperature?: number
    maxTokens?: number
    signal?: AbortSignal
  }): Promise<EvalSuiteReport> {
    if (!input.models.length) throw new Error('Select at least one model to evaluate')
    if (!input.cases.length) throw new Error('Provide at least one eval case')
    const startedAt = Date.now()
    const caseReports: EvalCaseReport[] = []

    for (const c of input.cases) {
      const results = await Promise.all(
        input.models.map(async (model): Promise<EvalModelResult> => {
          const t0 = Date.now()
          try {
            const { text } = await this.providers.complete(model, {
              system: c.system,
              prompt: c.prompt,
              temperature: input.temperature ?? 0,
              maxTokens: input.maxTokens ?? 1024,
              signal: input.signal
            })
            const det = gradeDeterministic(text, c)
            let score = det.score
            let judgeNotes: string | undefined
            let passed = det.passed

            if (c.rubric && input.judgeModel) {
              const judged = await this.judge(input.judgeModel, c.prompt, text, c.rubric, input.signal).catch(() => null)
              if (judged) {
                score = (det.score + judged.score / 10) / 2
                judgeNotes = judged.notes
                if (judged.score < 6) passed = false
              }
            }
            return { model, output: text, error: null, durationMs: Date.now() - t0, passed, score: Number(score.toFixed(3)), failures: det.failures, ...(judgeNotes ? { judgeNotes } : {}) }
          } catch (err) {
            return { model, output: '', error: errorMessage(err), durationMs: Date.now() - t0, passed: false, score: 0, failures: [errorMessage(err)] }
          }
        })
      )
      caseReports.push({ caseId: c.id, prompt: c.prompt, results })
    }

    const summary = input.models.map((model, idx) => {
      const items = caseReports.map((cr) => cr.results[idx])
      const passed = items.filter((r) => r.passed).length
      const avgScore = items.length ? Number((items.reduce((s, r) => s + r.score, 0) / items.length).toFixed(3)) : 0
      const avgMs = items.length ? Math.round(items.reduce((s, r) => s + r.durationMs, 0) / items.length) : 0
      return { model, passed, total: items.length, avgScore, avgMs }
    })

    const report: EvalSuiteReport = { id: newId('ev_'), name: input.name.trim() || 'Eval suite', startedAt, finishedAt: Date.now(), models: input.models, cases: caseReports, summary }
    this.saveReport(report)
    return report
  }

  /** Run the exact same prompt across 2+ models side-by-side, with optional blind LLM judge ranking. */
  async compareModels(input: {
    prompt: string
    system?: string
    models: ModelRef[]
    judgeModel?: ModelRef | null
    temperature?: number
    maxTokens?: number
    signal?: AbortSignal
  }): Promise<ArenaComparison> {
    if (input.models.length < 2) throw new Error('Arena comparison requires at least 2 models')
    const startedAt = Date.now()
    const entries = await Promise.all(
      input.models.map(async (model) => {
        const t0 = Date.now()
        try {
          const { text } = await this.providers.complete(model, {
            system: input.system,
            prompt: input.prompt,
            temperature: input.temperature ?? 0.2,
            maxTokens: input.maxTokens ?? 1500,
            signal: input.signal
          })
          return { model, output: text, error: null as string | null, durationMs: Date.now() - t0 }
        } catch (err) {
          return { model, output: '', error: errorMessage(err), durationMs: Date.now() - t0 }
        }
      })
    )

    let winner: ModelRef | null = null
    if (input.judgeModel && entries.filter((e) => !e.error && e.output.trim()).length >= 2) {
      const labels = entries.map((e, i) => `### Candidate ${i + 1}\n${e.error ? `(error: ${e.error})` : e.output.slice(0, 3000)}`).join('\n\n')
      const { text } = await this.providers
        .complete(input.judgeModel, {
          system: 'You are an impartial model arena judge. Rank candidates from best (1) to worst. Reply ONLY with JSON: {"winnerIndex": 0, "rankings": [{"index": 0, "rank": 1, "rationale": "..."}]}.',
          prompt: `Prompt:\n${input.prompt}\n\n${labels}`,
          temperature: 0,
          maxTokens: 500,
          thinking: 'off',
          signal: input.signal
        })
        .catch(() => ({ text: '' }))
      const parsed = parseJsonLoose<{ winnerIndex?: number; rankings?: { index: number; rank: number; rationale?: string }[] }>(text)
      if (parsed) {
        if (typeof parsed.winnerIndex === 'number' && entries[parsed.winnerIndex]) winner = entries[parsed.winnerIndex].model
        for (const r of parsed.rankings ?? []) {
          const target = entries[r.index] as (typeof entries)[number] & { rank?: number; rationale?: string }
          if (target) {
            target.rank = r.rank
            if (r.rationale) target.rationale = r.rationale
          }
        }
      }
    }

    return { id: newId('arena_'), prompt: input.prompt, startedAt, finishedAt: Date.now(), entries, winner }
  }

  private async judge(judgeModel: ModelRef, prompt: string, output: string, rubric: string, signal?: AbortSignal): Promise<{ score: number; notes: string }> {
    const { text } = await this.providers.complete(judgeModel, {
      system: 'Grade the assistant response against the rubric from 0 to 10. Reply ONLY with JSON: {"score": 8, "notes": "one sentence"}.',
      prompt: `Prompt:\n${prompt}\n\nRubric:\n${rubric}\n\nResponse:\n${output.slice(0, 4000)}`,
      temperature: 0,
      maxTokens: 250,
      thinking: 'off',
      signal
    })
    const parsed = parseJsonLoose<{ score?: number; notes?: string }>(text)
    const score = Math.max(0, Math.min(10, Number(parsed?.score ?? 0)))
    return { score, notes: String(parsed?.notes ?? '').trim() }
  }
}
