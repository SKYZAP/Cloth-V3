import { create } from 'zustand'
import { caseName, type EvalModelResult, type EvalSet, type EvalSuiteReport } from '@shared/evals'
import type { ModelRef, Provider } from '@shared/types'
import { api, onEvent } from '@/lib/api'
import { message } from '../run/shared'
import type { ArenaModel } from './ArenaBoxes'
import { isLocalUrl } from './rows'

export const modelKey = (m: ModelRef) => `${m.providerId}::${m.modelId}`
export const cellKey = (caseId: string, m: ModelRef) => `${caseId}|${modelKey(m)}`

export function testableModels(providers: Provider[]): ArenaModel[] {
  return providers
    .filter((p) => p.enabled)
    .flatMap((p) =>
      p.models
        .filter((m) => !m.embedding && !m.image)
        .map((m) => ({ key: `${p.id}::${m.id}`, ref: { providerId: p.id, modelId: m.id }, label: m.name || m.id, provider: p.name, local: p.local || isLocalUrl(p.baseUrl) }))
    )
}

interface TestsState {
  slots: (string | null)[] | null
  judge: string
  running: { setId: string; models: ModelRef[]; cells: Record<string, EvalModelResult | 'working'> } | null
  error: string | null
  changed: Record<string, number>
}

export const useTests = create<TestsState>(() => ({ slots: null, judge: '', running: null, error: null, changed: {} }))

export const markChanged = (caseId: string) => useTests.setState((s) => ({ changed: { ...s.changed, [caseId]: Date.now() } }))

let listening = false
function listen(): void {
  if (listening) return
  listening = true
  onEvent('evals', (e) =>
    useTests.setState((s) => {
      if (!s.running) return s
      const key = e.type === 'started' ? cellKey(e.caseId, e.model) : cellKey(e.caseId, e.result.model)
      return { running: { ...s.running, cells: { ...s.running.cells, [key]: e.type === 'started' ? 'working' : e.result } } }
    })
  )
}

export async function runTests(set: EvalSet, models: ModelRef[], judgeModel: ModelRef | null): Promise<EvalSuiteReport | null> {
  if (useTests.getState().running) return null
  listen()
  useTests.setState({ running: { setId: set.id, models, cells: {} }, error: null })
  try {
    return await api.evals.runSuite({ name: set.name, models, cases: set.cases.map((c) => ({ ...c, name: caseName(c) })), judgeModel })
  } catch (err) {
    if (!/cancel/i.test(message(err))) useTests.setState({ error: message(err) })
    return null
  } finally {
    useTests.setState({ running: null })
  }
}
