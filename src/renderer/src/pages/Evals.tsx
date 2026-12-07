import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { CheckCircle, Flask, Play, Plus, Scales, Trash, Trophy, WarningCircle } from '@phosphor-icons/react'
import type { ModelRef } from '@shared/types'
import type { ArenaComparison, EvalCase, EvalSuiteReport } from '../../../main/evals'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Spinner, Textarea } from '@/components/ui'

interface ModelOption {
  key: string
  ref: ModelRef
  label: string
  provider: string
  local?: boolean
}

const DEFAULT_CASES: EvalCase[] = [
  { id: 'json-strict', prompt: 'Return a JSON object with keys "status" set to "ok" and "items" as an array of 3 numbers. Reply with JSON only.', jsonValid: true, contains: ['status', 'items'] },
  { id: 'complexity', prompt: 'In 2 sentences, state the time complexity of finding the top-k elements of N vectors using a min-heap.', contains: ['log'] }
]

export function EvalsPage() {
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
          local: p.local
        })
      }
    }
    return out
  }, [providers])

  const [tab, setTab] = useState<'arena' | 'suite'>('arena')
  const [modelFilter, setModelFilter] = useState('')
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [judgeKey, setJudgeKey] = useState<string>('')
  const [prompt, setPrompt] = useState('Write a concise TypeScript helper that deduplicates an array of objects by a key selector while preserving original order, and state its Big-O complexity.')
  const [system, setSystem] = useState('')
  const [runningArena, setRunningArena] = useState(false)
  const [arena, setArena] = useState<ArenaComparison | null>(null)

  const [suiteName, setSuiteName] = useState('Core quality suite')
  const [cases, setCases] = useState<EvalCase[]>(DEFAULT_CASES)
  const [runningSuite, setRunningSuite] = useState(false)
  const [history, setHistory] = useState<EvalSuiteReport[]>([])

  useEffect(() => {
    void api.evals.history().then(setHistory, () => undefined)
  }, [])

  useEffect(() => {
    if (!selectedKeys.length && models.length) {
      const defKey = settings?.defaultModel ? `${settings.defaultModel.providerId}::${settings.defaultModel.modelId}` : ''
      const ordered = defKey && models.some((m) => m.key === defKey) ? [defKey, ...models.filter((m) => m.key !== defKey).map((m) => m.key)] : models.map((m) => m.key)
      setSelectedKeys(ordered.slice(0, Math.min(2, ordered.length)))
    }
  }, [models, selectedKeys.length, settings?.defaultModel])

  const selectedModels = useMemo(() => selectedKeys.map((k) => models.find((m) => m.key === k)).filter((m): m is ModelOption => !!m), [selectedKeys, models])
  const visibleModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase()
    const filtered = q ? models.filter((m) => m.label.toLowerCase().includes(q) || m.ref.modelId.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q)) : models
    const picked = selectedModels.filter((m) => !filtered.some((f) => f.key === m.key))
    return [...picked, ...filtered].slice(0, 24)
  }, [models, modelFilter, selectedModels])
  const judgeModel = useMemo(() => models.find((m) => m.key === judgeKey)?.ref ?? null, [judgeKey, models])

  const toggleModel = (key: string) => {
    setSelectedKeys((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : cur.length < 4 ? [...cur, key] : cur))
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
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="mx-auto max-w-[1160px] space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-title font-semibold tracking-tight text-fg">Model Arena &amp; Eval Harness</h1>
            <p className="mt-0.5 text-ui text-dim">Compare cloud and local models side-by-side or run deterministic &amp; LLM-judged assertion suites.</p>
          </div>
          <div className="inline-flex rounded-[9px] border border-line bg-panel p-0.5">
            <button
              type="button"
              onClick={() => setTab('arena')}
              className={clsx('flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-caption font-medium transition', tab === 'arena' ? 'bg-elev-2 text-fg' : 'text-dim hover:text-fg')}
            >
              <Scales size={14} /> Side-by-Side Arena
            </button>
            <button
              type="button"
              onClick={() => setTab('suite')}
              className={clsx('flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-caption font-medium transition', tab === 'suite' ? 'bg-elev-2 text-fg' : 'text-dim hover:text-fg')}
            >
              <Flask size={14} /> Eval Suites ({history.length})
            </button>
          </div>
        </div>

        {/* Model selection bar */}
        <div className="rounded-[12px] border border-line bg-panel p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="text-ui font-medium text-fg">Models under test ({selectedModels.length}/4)</div>
              {models.length > 16 && (
                <Input
                  value={modelFilter}
                  onChange={(e) => setModelFilter(e.target.value)}
                  placeholder={`Filter ${models.length} models…`}
                  className="h-7 w-44 text-caption"
                />
              )}
            </div>
            <label className="flex items-center gap-2 text-caption text-dim">
              Blind judge (optional)
              <select
                value={judgeKey}
                onChange={(e) => setJudgeKey(e.target.value)}
                className="rounded-[7px] border border-line bg-card px-2 py-1 text-caption text-fg outline-none focus:border-crimson-hi"
              >
                <option value="">None</option>
                {models.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label} ({m.provider})
                  </option>
                ))}
              </select>
            </label>
          </div>
          {models.length === 0 ? (
            <p className="mt-2 text-caption text-dim">Add a Cloud provider or start a Local model first to run comparisons.</p>
          ) : (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {visibleModels.map((m) => {
                const on = selectedKeys.includes(m.key)
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => toggleModel(m.key)}
                    className={clsx(
                      'rounded-full border px-2.5 py-1 text-caption transition',
                      on ? 'border-crimson-line bg-crimson-soft text-crimson-text' : 'border-line bg-card text-muted hover:border-line-strong hover:text-fg'
                    )}
                  >
                    {m.label} <span className="text-dim">· {m.local ? 'local' : m.provider}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {tab === 'arena' ? (
          <div className="space-y-4">
            <div className="rounded-[12px] border border-line bg-panel p-4 space-y-3">
              <div className="grid gap-2">
                <label className="text-caption font-medium text-muted">Prompt</label>
                <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} placeholder="Enter a prompt to run concurrently across selected models…" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Input value={system} onChange={(e) => setSystem(e.target.value)} placeholder="Optional system prompt…" className="max-w-md" />
                <Button variant="primary" disabled={runningArena || selectedModels.length < 2 || !prompt.trim()} onClick={runArena}>
                  {runningArena ? <Spinner /> : <Play size={14} weight="fill" />}
                  {runningArena ? 'Running comparison…' : `Compare ${selectedModels.length} models`}
                </Button>
              </div>
              {selectedModels.length < 2 && <p className="text-caption text-warn">Pick at least 2 models above for a side-by-side comparison.</p>}
            </div>

            {arena && (
              <div className={clsx('grid gap-3.5', arena.entries.length >= 3 ? 'grid-cols-1 lg:grid-cols-3' : 'grid-cols-1 lg:grid-cols-2')}>
                {arena.entries.map((entry) => {
                  const key = `${entry.model.providerId}::${entry.model.modelId}`
                  const meta = models.find((m) => m.key === key)
                  const isWinner = arena.winner?.providerId === entry.model.providerId && arena.winner?.modelId === entry.model.modelId
                  return (
                    <div
                      key={key}
                      className={clsx(
                        'flex flex-col gap-2.5 rounded-[12px] border bg-card p-4',
                        isWinner ? 'border-ok/40 ring-1 ring-ok/15' : 'border-line'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-ui font-semibold text-fg">{meta?.label ?? entry.model.modelId}</div>
                          <div className="text-caption text-dim">{meta?.provider ?? entry.model.providerId}</div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="rounded-full border border-line bg-elev px-2 py-0.5 font-mono text-micro text-muted">
                            {(entry.durationMs / 1000).toFixed(2)}s
                          </span>
                          {isWinner && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-ok/40 bg-ok/10 px-2 py-0.5 text-micro font-semibold text-ok">
                              <Trophy size={11} weight="fill" /> Winner
                            </span>
                          )}
                          {!isWinner && entry.rank && (
                            <span className="rounded-full border border-line bg-elev-2 px-2 py-0.5 font-mono text-micro text-dim">#{entry.rank}</span>
                          )}
                        </div>
                      </div>
                      {entry.error ? (
                        <div className="rounded-[8px] border border-danger-line bg-danger-soft p-3 text-caption text-danger-hi">{entry.error}</div>
                      ) : (
                        <pre className="max-h-[360px] overflow-auto whitespace-pre-wrap rounded-[8px] border border-line bg-panel p-3 font-mono text-caption text-muted">
                          {entry.output}
                        </pre>
                      )}
                      {entry.rationale && <div className="text-caption text-ok">Judge: {entry.rationale}</div>}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-[12px] border border-line bg-panel p-4 space-y-3">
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
                  <div key={c.id + idx} className="rounded-[10px] border border-line bg-card p-3 space-y-2">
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
              <div className="rounded-[12px] border border-line bg-panel p-4 space-y-3">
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
  )
}
