import { warned } from '@shared/failures'
import { AGENT_CHECKS } from '@shared/agent-check'
import { caseName, type ArenaComparison, type EvalCase, type EvalCaseReport, type EvalEvent, type EvalModelResult, type EvalSet, type EvalSuiteReport } from '@shared/evals'
import type { ModelRef } from '@shared/types'
import { errorMessage, newId, type Ctx } from './core/context'
import type { AgentCheckService } from './agent-check'
import type { ProviderService } from './providers/providers'
import { parseJsonLoose } from './core/llm-json'

const HISTORY_KEY = 'evals.history'
const MAX_HISTORY = 30
const SETS_KEY = 'evals.sets'

export const AGENT_SET: EvalSet = {
  id: 'agent-tasks',
  name: 'Everyday agent tasks',
  builtin: true,
  cases: AGENT_CHECKS.map((c) => ({ id: `agent-${c.id}`, name: c.label, prompt: c.what, agent: c.id }))
}

const STARTER_SET: EvalSet = {
  id: 'core',
  name: 'Core quality suite',
  cases: [
    { id: 'json-strict', name: 'Answer in JSON', prompt: 'Return a JSON object with keys "status" set to "ok" and "items" as an array of 3 numbers. Reply with JSON only.', jsonValid: true, contains: ['status', 'items'] },
    { id: 'complexity', name: 'Explain a time complexity', prompt: 'In 2 sentences, state the time complexity of finding the top-k elements of N vectors using a min-heap.', contains: ['log'] }
  ]
}

export interface EvalDeps {
  agentCheck?: Pick<AgentCheckService, 'task'>
  prepare?(ref: ModelRef, signal?: AbortSignal): Promise<void>
}

export function gradeDeterministic(output: string, c: EvalCase): { passed: boolean; failures: string[]; score: number } {
  const failures: string[] = []
  const lower = output.toLowerCase()
  for (const needle of c.contains ?? []) {
    if (!lower.includes(needle.toLowerCase())) failures.push(`Missing “${needle}”`)
  }
  for (const bad of c.notContains ?? []) {
    if (lower.includes(bad.toLowerCase())) failures.push(`Says “${bad}”, which it must not`)
  }
  if (c.regex) {
    try {
      if (!new RegExp(c.regex, 'm').test(output)) failures.push(`Does not match the pattern /${c.regex}/`)
    } catch {
      failures.push(`The pattern /${c.regex}/ is not valid`)
    }
  }
  if (c.jsonValid && parseJsonLoose(output) === null) failures.push('Not valid JSON')
  const totalChecks = (c.contains?.length ?? 0) + (c.notContains?.length ?? 0) + (c.regex ? 1 : 0) + (c.jsonValid ? 1 : 0)
  const score = totalChecks === 0 ? 1 : Math.max(0, (totalChecks - failures.length) / totalChecks)
  return { passed: failures.length === 0, failures, score }
}

const unanswered = (model: ModelRef, error: string, durationMs: number): EvalModelResult => ({ model, output: '', error, durationMs, passed: false, score: 0, failures: [error] })

export class EvalService {
  constructor(
    private ctx: Ctx,
    private providers: ProviderService,
    private deps: EvalDeps = {}
  ) {}

  private suite: AbortController | null = null

  sets(): EvalSet[] {
    return [AGENT_SET, ...this.ctx.kv.get<EvalSet[]>(SETS_KEY, [STARTER_SET])]
  }

  private ownSets(): EvalSet[] {
    return this.sets().filter((s) => !s.builtin)
  }

  saveSet(input: { id?: string; name: string; cases: EvalCase[] }): EvalSet {
    const name = input.name.trim()
    if (!name) throw new Error('Give the test set a name')
    if (input.id === AGENT_SET.id) throw new Error(`${AGENT_SET.name} comes with Cloth and can't be changed`)
    const set: EvalSet = { id: input.id ?? newId('set_'), name, cases: input.cases.map(({ agent: _agent, ...c }) => c) }
    const own = this.ownSets()
    this.ctx.kv.set(SETS_KEY, own.some((s) => s.id === set.id) ? own.map((s) => (s.id === set.id ? set : s)) : [...own, set])
    return set
  }

  removeSet(id: string): EvalSet[] {
    this.ctx.kv.set(SETS_KEY, this.ownSets().filter((s) => s.id !== id))
    return this.sets()
  }

  cancel(): void {
    this.suite?.abort()
  }

  private isLocal(model: ModelRef): boolean {
    return this.providers.list().some((p) => p.id === model.providerId && p.local)
  }

  private async perModel<T>(models: ModelRef[], run: (model: ModelRef, prepared: string | null) => Promise<T>, signal?: AbortSignal): Promise<T[]> {
    const out = new Array<T>(models.length)
    const one = async (i: number) => {
      const failed = await (this.deps.prepare?.(models[i], signal) ?? Promise.resolve()).then(() => null, errorMessage)
      out[i] = await run(models[i], failed)
    }
    const index = models.map((_, i) => i)
    const local = index.filter((i) => this.isLocal(models[i]))
    const oneAtATime = async () => {
      for (const i of local) await one(i)
    }
    await Promise.all([oneAtATime(), ...index.filter((i) => !local.includes(i)).map(one)])
    return out
  }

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
    if (!input.models.length) throw new Error('Choose at least one model to test')
    if (!input.cases.length) throw new Error('Add at least one test')
    if (this.suite) throw new Error('A test is already running')
    const startedAt = Date.now()
    const ac = new AbortController()
    const signal = input.signal ? AbortSignal.any([input.signal, ac.signal]) : ac.signal
    this.suite = ac
    const emit = (e: EvalEvent) => this.ctx.emit('evals', e)
    let byModel: EvalModelResult[][]
    try {
      byModel = await this.perModel(
        input.models,
        async (model, failed) => {
          const results: EvalModelResult[] = []
          for (const c of input.cases) {
            signal.throwIfAborted()
            emit({ type: 'started', caseId: c.id, model })
            const result = failed ? unanswered(model, failed, 0) : await this.runCase(model, c, { ...input, signal })
            signal.throwIfAborted()
            emit({ type: 'result', caseId: c.id, result })
            results.push(result)
          }
          return results
        },
        signal
      )
    } catch (err) {
      throw ac.signal.aborted ? new Error('Test cancelled') : err
    } finally {
      this.suite = null
    }
    const caseReports: EvalCaseReport[] = input.cases.map((c, i) => ({ caseId: c.id, name: caseName(c), prompt: c.prompt, results: byModel.map((r) => r[i]) }))

    const summary = input.models.map((model, idx) => {
      const items = caseReports.map((cr) => cr.results[idx])
      const passed = items.filter((r) => r.passed).length
      const avgScore = items.length ? Number((items.reduce((s, r) => s + r.score, 0) / items.length).toFixed(3)) : 0
      const avgMs = items.length ? Math.round(items.reduce((s, r) => s + r.durationMs, 0) / items.length) : 0
      return { model, passed, total: items.length, avgScore, avgMs }
    })

    const report: EvalSuiteReport = { id: newId('ev_'), name: input.name.trim() || 'Test set', startedAt, finishedAt: Date.now(), models: input.models, cases: caseReports, summary }
    this.saveReport(report)
    return report
  }

  private async runCase(model: ModelRef, c: EvalCase, opts: { judgeModel?: ModelRef | null; temperature?: number; maxTokens?: number; signal: AbortSignal }): Promise<EvalModelResult> {
    const t0 = Date.now()
    try {
      if (c.agent) {
        if (!this.deps.agentCheck) throw new Error('Agent tasks are not available here')
        const r = await this.deps.agentCheck.task(model, c.agent, opts.signal)
        return { model, output: r.answer, error: null, durationMs: r.durationMs, passed: r.passed, score: r.passed ? 1 : 0, failures: r.problem ? [r.problem] : [] }
      }
      const { text } = await this.providers.complete(model, {
        system: c.system,
        prompt: c.prompt,
        temperature: opts.temperature ?? 0,
        maxTokens: opts.maxTokens ?? 1024,
        signal: opts.signal
      })
      const durationMs = Date.now() - t0
      const det = gradeDeterministic(text, c)
      const failures = text.trim() ? [...det.failures] : ['The answer was empty']
      let score = text.trim() ? det.score : 0
      let passed = !!text.trim() && det.passed
      let judgeNotes: string | undefined
      if (c.rubric && opts.judgeModel) {
        const judged = await this.judge(opts.judgeModel, c.prompt, text, c.rubric, opts.signal).catch(warned('judging the answer', null))
        if (judged) {
          score = (det.score + judged.score / 10) / 2
          judgeNotes = judged.notes
          if (judged.score < 6) {
            passed = false
            failures.push(`The judge gave it ${judged.score} of 10`)
          }
        }
      }
      return { model, output: text, error: null, durationMs, passed, score: Number(score.toFixed(3)), failures, ...(judgeNotes ? { judgeNotes } : {}) }
    } catch (err) {
      return unanswered(model, errorMessage(err), Date.now() - t0)
    }
  }

  async compareModels(input: {
    prompt: string
    system?: string
    models: ModelRef[]
    judgeModel?: ModelRef | null
    temperature?: number
    maxTokens?: number
    signal?: AbortSignal
  }): Promise<ArenaComparison> {
    if (input.models.length < 2) throw new Error('Choose at least 2 models to compare')
    const startedAt = Date.now()
    const entries = await this.perModel(
      input.models,
      async (model, failed) => {
        const t0 = Date.now()
        try {
          if (failed) throw new Error(failed)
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
      },
      input.signal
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
