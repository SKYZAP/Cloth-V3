import { create } from 'zustand'
import { checkKey, type AgentCheckId, type AgentCheckReport, type AgentCheckResult } from '@shared/agent-check'
import type { ModelRef } from '@shared/types'
import { api, onEvent } from '@/lib/api'
import { message } from '../run/shared'

export interface RunningCheck {
  current: AgentCheckId | null
  results: AgentCheckResult[]
}

interface AgentCheckState {
  reports: Record<string, AgentCheckReport>
  running: Record<string, RunningCheck>
  errors: Record<string, string>
}

export const useAgentCheck = create<AgentCheckState>(() => ({ reports: {}, running: {}, errors: {} }))

const omit = <T,>(from: Record<string, T>, key: string) => Object.fromEntries(Object.entries(from).filter(([k]) => k !== key))

let started = false
export function ensureAgentCheck(): void {
  if (started) return
  started = true
  void Promise.all([api.agentCheck.results(), api.agentCheck.active()]).then(
    ([reports, active]) => useAgentCheck.setState((s) => ({ reports: { ...reports, ...s.reports }, running: { ...Object.fromEntries(active.map((k) => [k, { current: null, results: [] }])), ...s.running } })),
    () => (started = false)
  )
  onEvent('agentCheck', (e) => {
    const key = checkKey(e.model)
    useAgentCheck.setState((s) => {
      const now = s.running[key] ?? { current: null, results: [] }
      switch (e.type) {
        case 'preparing':
          return { running: { ...s.running, [key]: { current: null, results: [] } }, errors: omit(s.errors, key) }
        case 'started':
          return { running: { ...s.running, [key]: { ...now, current: e.id } } }
        case 'result':
          return { running: { ...s.running, [key]: { current: null, results: [...now.results, e.result] } } }
        case 'finished':
          return { running: omit(s.running, key), reports: { ...s.reports, [key]: e.report } }
        case 'stopped':
          return { running: omit(s.running, key), errors: e.error ? { ...s.errors, [key]: e.error } : s.errors }
      }
    })
  })
}

export async function runAgentCheck(model: ModelRef): Promise<AgentCheckReport | null> {
  ensureAgentCheck()
  try {
    return await api.agentCheck.run(model)
  } catch (err) {
    if (!/cancel/i.test(message(err))) useAgentCheck.setState((s) => ({ errors: { ...s.errors, [checkKey(model)]: message(err) } }))
    return null
  }
}
