import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { CheckCircle, Play, Plus, Trash, WarningCircle } from '@phosphor-icons/react'
import type { ArenaComparison, EvalCase, EvalSuiteReport } from '../../../main/evals'
import { api } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Spinner, Textarea } from '@/components/ui'
import { ModelsHeader } from './models/ModelsHeader'
import { useModelsUi } from './models/ui'
import { isLocalUrl } from './models/rows'
import { ArenaBoxes, JudgeButton, ModelPickerDialog, SLOT_LETTERS, type ArenaModel, type ArenaResult } from './models/ArenaBoxes'

type ModelOption = ArenaModel

export const DEFAULT_CASES: EvalCase[] = [
  { id: 'json-strict', prompt: 'Return a JSON object with keys "status" set to "ok" and "items" as an array of 3 numbers. Reply with JSON only.', jsonValid: true, contains: ['status', 'items'] },
  { id: 'complexity', prompt: 'In 2 sentences, state the time complexity of finding the top-k elements of N vectors using a min-heap.', contains: ['log'] }
]

/** Models › Arena (`view` 'arena') and Models › Evals ('suite'). */
export function EvalsPage({ view = 'arena' }: { view?: 'arena' | 'suite' }) {
  const providers = useApp((s) => s.providers)
  const settings = useApp((s) => s.settings)

  const models = useMemo<ModelOption[]>(() => {
    const out: ModelOption[] = []
    for (const p of providers) {
      if (!p.enabled) continue
      for (const m of p.models) {
        if (m.embedding || m.image) continue
        out.push({
          key: `${p.id}::${m.id}`,
          ref: { providerId: p.id, modelId: m.id },
          label: m.name || m.id,
          provider: p.name,
          local: p.local || isLocalUrl(p.baseUrl)
        })
      }
    }
    return out
  }, [providers])

  const tab = view
  /** Box A to D: a model key, or null for an empty box. */
  const [slots, setSlots] = useState<(string | null)[]>([])
  /** Which box the picker is choosing for, or the judge. */
  const [picking, setPicking] = useState<number | 'judge' | null>(null)
  const [judgeKey, setJudgeKey] = useState<string>('')
  const [prompt, setPrompt] = useState('Write a concise TypeScript helper that deduplicates an array of objects by a key selector while preserving original order, and state its Big-O complexity.')
  const [system, setSystem] = useState('')
  const [runningArena, setRunningArena] = useState(false)
  const [arena, setArena] = useState<ArenaComparison | null>(null)

  const [suiteName, setSuiteName] = useState('Core quality suite')
  const [cases, setCases] = useState<EvalCase[]>(DEFAULT_CASES)
  const [runningSuite, setRunningSuite] = useState(false)
  const [history, setHistory] = useCachedState<EvalSuiteReport[]>('evals:history', [])

  useEffect(() => {
    void api.evals.history().then(setHistory, () => undefined)
  }, [])

  // Compare in Arena (the Library) hands over the models to start with, once.
  useEffect(() => {
    const seed = useModelsUi.getState().arenaSeed
    if (!seed || !models.length) return
    useModelsUi.getState().setArenaSeed(null)
    const keys = seed.map((r) => `${r.providerId}::${r.modelId}`).filter((k) => models.some((m) => m.key === k))
    if (keys.length) setSlots(keys.length >= 2 ? keys.slice(0, 4) : [...keys, null])
  }, [models])

  useEffect(() => {
    if (!slots.length && models.length) {
      const defKey = settings?.defaultModel ? `${settings.defaultModel.providerId}::${settings.defaultModel.modelId}` : ''
      const ordered = defKey && models.some((m) => m.key === defKey) ? [defKey, ...models.filter((m) => m.key !== defKey).map((m) => m.key)] : models.map((m) => m.key)
      setSlots([ordered[0], ordered[1] ?? null])
    }
  }, [models, slots.length, settings?.defaultModel])

  const byKey = useMemo(() => new Map(models.map((m) => [m.key, m])), [models])
  const slotModels = useMemo(() => slots.map((k) => (k ? byKey.get(k) ?? null : null)), [slots, byKey])
  const selectedModels = useMemo(() => slotModels.filter((m): m is ModelOption => !!m), [slotModels])
  const judgeModel = useMemo(() => byKey.get(judgeKey)?.ref ?? null, [judgeKey, byKey])
  const results = useMemo(() => {
    if (!arena) return null
    const out = new Map<string, ArenaResult>()
    for (const e of arena.entries) out.set(`${e.model.providerId}::${e.model.modelId}`, e)
    return out
  }, [arena])
  const taken = useMemo(() => {
    const out = new Map<string, string>()
    slots.forEach((k, i) => k && i !== picking && out.set(k, SLOT_LETTERS[i]))
    return out
  }, [slots, picking])

  const pick = (key: string) => {
    if (picking === 'judge') setJudgeKey(key)
    else if (picking !== null) setSlots((cur) => cur.map((k, i) => (i === picking ? key : k)))
    setPicking(null)
  }
  const removeSlot = (i: number) => setSlots((cur) => (cur.length > 2 ? cur.filter((_, j) => j !== i) : cur.map((k, j) => (j === i ? null : k))))
  const addSlot = () => {
    setSlots((cur) => [...cur, null])
    setPicking(slots.length)
  }

  const runArena = async () => {
    if (selectedModels.length < 2 || !prompt.trim()) return
    setRunningArena(true)
    try {
      const res = await attempt(() =>
        api.evals.compareModels({
          prompt: prompt.trim(),
          system: system.trim() || undefined,
          models: selectedModels.map((m) => m.ref),
          judgeModel
        })
      )
      if (res) setArena(res)
    } finally {
      setRunningArena(false)
    }
  }

  const runSuite = async () => {
    if (!selectedModels.length || !cases.length) return
    setRunningSuite(true)
    try {
      const report = await attempt(() =>
        api.evals.runSuite({
          name: suiteName.trim() || 'Eval suite',
          models: selectedModels.map((m) => m.ref),
          cases,
          judgeModel
        })
      )
      if (report) setHistory((prev) => [report, ...prev])
    } finally {
      setRunningSuite(false)
    }
  }

  const addCase = () => {
    setCases((prev) => [...prev, { id: `case-${prev.length + 1}`, prompt: '', contains: [] }])
  }

  const updateCase = (idx: number, patch: Partial<EvalCase>) => {
    setCases((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)))
  }

  const removeCase = (idx: number) => {
    setCases((prev) => prev.filter((_, i) => i !== idx))
  }

  return (
    <div className="flex h-full flex-col">
      <ModelsHeader />
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
      <div className="mx-auto max-w-[1160px] space-y-5">
        <section aria-label="Models under test" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="m-0 text-section font-semibold">
              Models under test <span className="font-mono text-caption font-normal text-dim">{selectedModels.length} of 4</span>
            </h2>
            <span className="text-caption text-dim">Click a box to choose its model. Every box gets the same prompt.</span>
          </div>
          {models.length === 0 ? (
            <p className="m-0 rounded-xl border border-line bg-panel p-4 text-ui text-dim">Add a cloud provider or start a local model in the Library to compare models.</p>
          ) : (
            <ArenaBoxes slots={slotModels} results={tab === 'arena' ? results : null} judged={!!arena?.entries.some((e) => e.rank)} onChoose={setPicking} onRemove={removeSlot} onAdd={addSlot} />
          )}
        </section>
        <ModelPickerDialog
          open={picking !== null}
          title={picking === 'judge' ? 'Choose a judge' : `Choose a model for box ${typeof picking === 'number' ? SLOT_LETTERS[picking] : ''}`}
          models={models}
          current={picking === 'judge' ? judgeKey || null : picking !== null ? slots[picking] ?? null : null}
          taken={picking === 'judge' ? new Map() : taken}
          onPick={pick}
          onClose={() => setPicking(null)}
          onNone={
            picking === 'judge'
              ? () => {
                  setJudgeKey('')
                  setPicking(null)
                }
              : undefined
          }
        />

        {tab === 'arena' ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-line bg-panel p-4 space-y-3">
              <div className="grid gap-2">
                <label className="text-caption font-medium text-muted">Prompt</label>
                <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} placeholder="Enter a prompt to run concurrently across selected models…" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Input value={system} onChange={(e) => setSystem(e.target.value)} placeholder="Optional system prompt…" className="max-w-md flex-1" />
                <JudgeButton judge={byKey.get(judgeKey) ?? null} onClick={() => setPicking('judge')} />
                <Button variant="primary" disabled={runningArena || selectedModels.length < 2 || !prompt.trim()} onClick={runArena}>
                  {runningArena ? <Spinner /> : <Play size={14} weight="fill" />}
                  {runningArena ? 'Running comparison…' : `Compare ${selectedModels.length} models`}
                </Button>
              </div>
              {selectedModels.length < 2 && <p className="text-caption text-warn">Choose at least 2 models above to compare them.</p>}
            </div>

          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-line bg-panel p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Input value={suiteName} onChange={(e) => setSuiteName(e.target.value)} className="max-w-xs font-medium" placeholder="Suite name" />
                <div className="flex items-center gap-2">
                  <Button size="sm" onClick={addCase}>
                    <Plus size={13} /> Add case
                  </Button>
                  <Button variant="primary" size="sm" disabled={runningSuite || !selectedModels.length || !cases.length} onClick={runSuite}>
                    {runningSuite ? <Spinner /> : <Play size={13} weight="fill" />}
                    {runningSuite ? 'Running suite…' : 'Run suite'}
                  </Button>
                </div>
              </div>

              <div className="space-y-2.5">
                {cases.map((c, idx) => (
                  <div key={c.id + idx} className="rounded-card border border-line bg-card p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Input value={c.id} onChange={(e) => updateCase(idx, { id: e.target.value })} className="max-w-[180px] font-mono text-caption" placeholder="case-id" />
                      <div className="flex items-center gap-3 text-caption text-muted">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={!!c.jsonValid} onChange={(e) => updateCase(idx, { jsonValid: e.target.checked })} className="accent-crimson" />
                          Require valid JSON
                        </label>
                        <button type="button" onClick={() => removeCase(idx)} className="text-dim hover:text-danger-hi" aria-label="Remove case">
                          <Trash size={14} />
                        </button>
                      </div>
                    </div>
                    <Textarea value={c.prompt} onChange={(e) => updateCase(idx, { prompt: e.target.value })} rows={2} placeholder="Prompt for this test case…" />
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <Input
                        value={(c.contains ?? []).join(', ')}
                        onChange={(e) => updateCase(idx, { contains: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
                        placeholder="Must contain (comma-separated)…"
                        className="font-mono text-caption"
                      />
                      <Input
                        value={(c.notContains ?? []).join(', ')}
                        onChange={(e) => updateCase(idx, { notContains: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
                        placeholder="Must NOT contain (comma-separated)…"
                        className="font-mono text-caption"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {history.length > 0 && (
              <div className="rounded-xl border border-line bg-panel p-4 space-y-3">
                <div className="text-ui font-semibold text-fg">Recent Eval Runs</div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-caption">
                    <thead>
                      <tr className="border-b border-line text-micro uppercase tracking-wider text-dim">
                        <th className="py-2 pr-3">Suite</th>
                        <th className="py-2 pr-3">Model</th>
                        <th className="py-2 pr-3">Passed</th>
                        <th className="py-2 pr-3">Avg Score</th>
                        <th className="py-2 pr-3">Avg Latency</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.slice(0, 10).flatMap((rep) =>
                        rep.summary.map((s) => (
                          <tr key={`${rep.id}-${s.model.providerId}-${s.model.modelId}`} className="border-b border-line/50 last:border-0">
                            <td className="py-2 pr-3 font-medium text-fg">{rep.name}</td>
                            <td className="py-2 pr-3 font-mono text-muted">{s.model.modelId}</td>
                            <td className="py-2 pr-3">
                              <span className={clsx('inline-flex items-center gap-1 font-mono', s.passed === s.total ? 'text-ok' : 'text-warn')}>
                                {s.passed === s.total ? <CheckCircle size={13} /> : <WarningCircle size={13} />}
                                {s.passed}/{s.total}
                              </span>
                            </td>
                            <td className="py-2 pr-3 font-mono text-fg">{Math.round(s.avgScore * 100)}%</td>
                            <td className="py-2 pr-3 font-mono text-dim">{s.avgMs}ms</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
    </div>
  )
}
