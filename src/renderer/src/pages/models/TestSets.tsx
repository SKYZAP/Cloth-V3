import { useRef, useState } from 'react'
import clsx from 'clsx'
import { CheckCircle, Play, Plus, X, XCircle } from '@phosphor-icons/react'
import { caseName, problemOf, whatIsChecked, type EvalCase, type EvalModelResult, type EvalSet, type EvalSuiteReport } from '@shared/evals'
import type { ModelRef } from '@shared/types'
import { plural } from '@shared/text'
import { api, useAsync } from '@/lib/api'
import { attempt } from '@/lib/store'
import { Button, CopyButton, Field, IconButton, Input, Modal, Select, Spinner, confirmAction } from '@/components/ui'
import { JudgeButton, type ArenaModel } from './ArenaBoxes'
import { TestEditor } from './TestEditor'
import { ago } from './rows'
import { cellKey, markChanged, modelKey, runTests, useTests } from './tests'
import { Here, secondsText } from './words'

type Cell = EvalModelResult | 'working' | undefined
interface Row {
  id: string
  name: string
  what: string
  test: EvalCase | null
}

const newTest = (): EvalCase => ({ id: `test-${Date.now().toString(36)}`, prompt: '' })

export function TestSets({ models, chosen, judge, onAdd, onRemove, onJudge }: { models: ArenaModel[]; chosen: ArenaModel[]; judge: ArenaModel | null; onAdd(): void; onRemove(key: string): void; onJudge(): void }) {
  const { data: sets, setData: setSets, error: setsError } = useAsync(() => api.evals.sets(), [], 'evals:sets')
  const { data: history, setData: setHistory } = useAsync(() => api.evals.history(), [], 'evals:history')
  const running = useTests((s) => s.running)
  const error = useTests((s) => s.error)
  const changed = useTests((s) => s.changed)
  const [setId, setSetId] = useState<string | null>(null)
  const [viewing, setViewing] = useState<EvalSuiteReport | null>(null)
  const [editing, setEditing] = useState<EvalCase | null>(null)
  const [naming, setNaming] = useState<{ id?: string; name: string; cases: EvalCase[] } | null>(null)
  const [answer, setAnswer] = useState<{ test: string; result: EvalModelResult } | null>(null)
  const editorDirtyRef = useRef(false)
  const confirmDiscard = async () => {
    if (!editorDirtyRef.current) return true
    const ok = await confirmAction('You have unsaved changes to this test.', { title: 'Discard changes?', confirmLabel: 'Discard', danger: true })
    if (ok) editorDirtyRef.current = false
    return ok
  }

  const set = sets?.find((s) => s.id === (running?.setId ?? setId)) ?? sets?.[0] ?? null
  const report = viewing ?? (set && history?.find((r) => r.name === set.name)) ?? null
  const labelOf = (m: ModelRef) => models.find((x) => x.key === modelKey(m))?.label ?? m.modelId
  const placeOf = (m: ModelRef) => {
    const known = models.find((x) => x.key === modelKey(m))
    return known ? (known.local ? Here : known.provider) : null
  }

  const rows: Row[] = viewing ? viewing.cases.map((c) => ({ id: c.caseId, name: c.name ?? c.prompt.slice(0, 60), what: c.prompt, test: null })) : (set?.cases ?? []).map((c) => ({ id: c.id, name: caseName(c), what: whatIsChecked(c), test: c }))
  const columns: ModelRef[] = running ? running.models : viewing ? viewing.models : chosen.length ? chosen.map((m) => m.ref) : (report?.models ?? [])
  const cell = (row: Row, m: ModelRef): Cell => {
    if (running) return running.cells[cellKey(row.id, m)]
    if (!report || (!viewing && (changed[row.id] ?? 0) > report.startedAt)) return undefined
    return report.cases.find((c) => c.caseId === row.id)?.results.find((r) => modelKey(r.model) === modelKey(m))
  }
  const hasResults = !!running || rows.some((r) => columns.some((m) => cell(r, m)))
  const needsJudge = !!set?.cases.some((c) => c.rubric)

  const start = async () => {
    if (!set) return
    setViewing(null)
    setEditing(null)
    const done = await runTests(set, chosen.map((m) => m.ref), judge?.ref ?? null)
    if (done) setHistory((h) => [done, ...(h ?? [])])
  }
  const store = async (next: { id?: string; name: string; cases: EvalCase[] }) => {
    const saved = await attempt(() => api.evals.saveSet(next))
    if (!saved) return null
    setSets((s) => (s?.some((x) => x.id === saved.id) ? s.map((x) => (x.id === saved.id ? saved : x)) : [...(s ?? []), saved]))
    setSetId(saved.id)
    return saved
  }
  const saveTest = async (s: EvalSet, c: EvalCase) => {
    const known = s.cases.some((x) => x.id === c.id)
    if (!(await store({ ...s, cases: known ? s.cases.map((x) => (x.id === c.id ? c : x)) : [...s.cases, c] }))) return
    markChanged(c.id)
    setEditing(null)
  }
  const deleteTest = async (s: EvalSet, c: EvalCase) => {
    if (!(await confirmAction('Results from earlier runs are kept.', { title: `Delete “${caseName(c)}”?`, confirmLabel: 'Delete test', danger: true }))) return
    if (await store({ ...s, cases: s.cases.filter((x) => x.id !== c.id) })) setEditing(null)
  }
  const deleteSet = async (s: EvalSet) => {
    if (!(await confirmAction(`${plural(s.cases.length, 'test')} will be deleted. Results from earlier runs are kept.`, { title: `Delete “${s.name}”?`, confirmLabel: 'Delete set', danger: true }))) return
    const left = await attempt(() => api.evals.removeSet(s.id))
    if (left) {
      setSets(left)
      setSetId(null)
      setEditing(null)
    }
  }

  if (!sets) return setsError ? <p role="alert" className="text-ui text-danger-hi">{setsError}</p> : <p role="status" className="flex items-center gap-2 py-8 text-ui text-dim"><Spinner /> Loading the test sets…</p>
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Test set" className="w-[260px] mobile:w-full">
          <Select
            value={set?.id ?? ''}
            disabled={!!running}
            onChange={async (e) => {
              const next = e.target.value
              if (!(await confirmDiscard())) return
              setSetId(next)
              setViewing(null)
              setEditing(null)
            }}
          >
            {sets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <div role="group" aria-label="Models to test" className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {chosen.map((m) => (
            <span key={m.key} className="flex h-8 max-w-full items-center gap-1 rounded-full border border-line bg-panel pl-3 pr-1 text-ui text-fg">
              <span className="truncate" translate="no">{m.label}</span>
              <IconButton aria-label={`Remove ${m.label}`} disabled={!!running} onClick={() => onRemove(m.key)}>
                <X size={12} />
              </IconButton>
            </span>
          ))}
          {chosen.length < 4 && (
            <Button size="sm" variant="ghost" icon={<Plus size={13} />} disabled={!!running || !models.length} onClick={onAdd}>
              Add a model
            </Button>
          )}
        </div>
        {(needsJudge || judge) && <JudgeButton judge={judge} onClick={onJudge} />}
        {running ? (
          <Button onClick={() => void attempt(() => api.evals.cancel())}>Cancel</Button>
        ) : (
          <Button variant="primary" icon={<Play size={14} weight="fill" />} disabled={!chosen.length || !set?.cases.length} onClick={() => void start()}>
            Run {plural(set?.cases.length ?? 0, 'test')}
          </Button>
        )}
      </div>
      {!models.length && <p className="text-ui text-muted">There is no model to test yet. Download one in Local, or add a provider.</p>}
      {needsJudge && !judge && <p className="text-caption text-warn">Some tests ask for a judge. Without one, that part is skipped.</p>}
      {error && <p role="alert" className="break-words text-ui text-danger-hi">The run stopped: {error}</p>}
      <p aria-live="polite" className="text-caption text-dim">
        {running
          ? `Running: ${Object.values(running.cells).filter((c) => c !== 'working').length} of ${running.models.length * (set?.cases.length ?? 0)} done.`
          : viewing
            ? `An earlier run of ${viewing.name}, ${ago(viewing.finishedAt)}.`
            : hasResults && report
              ? `Last run ${ago(report.finishedAt)}.`
              : 'Not run yet with these models.'}
        {viewing && (
          <button type="button" onClick={() => setViewing(null)} className="ml-2 rounded text-muted underline outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line">
            Back to the test set
          </button>
        )}
      </p>

      {hasResults && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {columns.map((m) => {
            const got = rows.flatMap((r) => { const c = cell(r, m); return c && c !== 'working' ? [{ row: r, result: c }] : [] })
            if (!got.length) return null
            const passed = got.filter((g) => g.result.passed).length
            const failures = got.filter((g) => !g.result.passed)
            const failed = failures[0]
            return (
              <article key={modelKey(m)} aria-label={labelOf(m)} className="grid content-start gap-1.5 rounded-[12px] border border-line bg-panel p-4">
                <h3 className="truncate text-body font-semibold text-fg" translate="no">{labelOf(m)}</h3>
                <p className={clsx('text-ui font-medium', failed ? 'text-warn' : 'text-ok')}>Passed {passed} of {got.length}</p>
                <p className="break-words text-ui text-muted">
                  {failed ? `${failed.row.name}: ${problemOf(failed.result)}${failures.length > 1 ? ` (+ ${failures.length - 1} more)` : ''}` : 'Did everything it was asked.'}
                </p>
                <p className="text-caption text-dim">{[placeOf(m), `${secondsText(got.reduce((n, g) => n + g.result.durationMs, 0))} in all`].filter(Boolean).join(', ')}</p>
              </article>
            )
          })}
        </div>
      )}

      <section aria-label="Tests" className="overflow-hidden rounded-[12px] border border-line bg-panel">
        <div className="overflow-x-auto">
          <table aria-label="Test results" className="w-full text-left text-ui">
            <thead>
              <tr className="border-b border-line text-caption text-dim">
                <th scope="col" className="sticky left-0 bg-panel px-4 py-2.5 font-medium">Test</th>
                {columns.map((m) => (
                  <th key={modelKey(m)} scope="col" className="min-w-[150px] px-4 py-2.5 font-medium" translate="no">{labelOf(m)}</th>
                ))}
                <th scope="col" className="min-w-[220px] px-4 py-2.5 font-medium">{viewing ? 'What was asked' : 'What is checked'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.id} className={clsx('align-top', editing?.id === r.id && 'bg-tint/[0.06]')}>
                  <th scope="row" className="sticky left-0 min-w-[140px] bg-panel px-4 py-3 font-medium text-fg">
                    {r.test && !set?.builtin ? (
                      <button
                        type="button"
                        aria-label={`Edit ${r.name}`}
                        onClick={async () => {
                          if (editing?.id === r.id) return
                          if (!(await confirmDiscard())) return
                          setEditing(r.test)
                        }}
                        className="rounded text-left underline decoration-line-strong underline-offset-4 outline-none hover:decoration-current focus-visible:ring-2 focus-visible:ring-crimson-line"
                      >
                        {r.name}
                      </button>
                    ) : (
                      r.name
                    )}
                  </th>
                  {columns.map((m) => (
                    <td key={modelKey(m)} className="px-4 py-3">
                      <ResultCell cell={cell(r, m)} name={r.name} onOpen={(result) => setAnswer({ test: r.name, result })} />
                    </td>
                  ))}
                  <td className="px-4 py-3 text-muted">{r.what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <p className="px-4 py-6 text-center text-ui text-dim">This set has no tests yet.</p>}
        {set && !viewing && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
            {set.builtin ? (
              <span className="min-w-0 flex-1 px-1 text-caption text-dim">These come with Cloth. Each runs in a throwaway folder, and Cloth checks the files afterwards.</span>
            ) : (
              <>
                <Button size="sm" variant="ghost" icon={<Plus size={13} />} disabled={!!running} onClick={async () => (await confirmDiscard()) && setEditing(newTest())}>
                  Add a test
                </Button>
                <span className="flex-1" />
                <Button size="sm" variant="ghost" disabled={!!running} onClick={() => setNaming(set)}>
                  Rename set
                </Button>
              </>
            )}
            <Button size="sm" variant="ghost" disabled={!!running} onClick={() => setNaming({ name: '', cases: [] })}>
              New set
            </Button>
            {!set.builtin && (
              <Button size="sm" variant="danger" disabled={!!running} onClick={() => void deleteSet(set)}>
                Delete set
              </Button>
            )}
          </div>
        )}
      </section>

      {editing && set && !set.builtin && !viewing && (
        <TestEditor
          key={editing.id}
          test={editing}
          fresh={!set.cases.some((c) => c.id === editing.id)}
          dirtyRef={editorDirtyRef}
          onSave={async (c) => {
            await saveTest(set, c)
            editorDirtyRef.current = false
          }}
          onDelete={() => void deleteTest(set, editing)}
          onClose={() => {
            editorDirtyRef.current = false
            setEditing(null)
          }}
        />
      )}

      {!!history?.length && (
        <details className="rounded-[12px] border border-line bg-panel">
          <summary className="cursor-pointer px-4 py-3 text-ui text-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line">Earlier runs ({history.length})</summary>
          <ul className="divide-y divide-line border-t border-line">
            {history.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-ui">
                <span className="min-w-0 flex-1">
                  <span className="block text-fg">{r.name}</span>
                  <span className="block break-words text-caption text-dim">
                    {r.summary.map((s) => `${labelOf(s.model)} ${s.passed} of ${s.total}`).join(', ')}, {ago(r.finishedAt)}
                  </span>
                </span>
                <Button
                  size="sm"
                  disabled={!!running}
                  aria-label={`Show the run of ${r.name}, ${ago(r.finishedAt)}`}
                  onClick={async () => {
                    if (!(await confirmDiscard())) return
                    setViewing(r)
                    setEditing(null)
                  }}
                >
                  Show
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <Modal
        open={!!naming}
        onClose={() => setNaming(null)}
        title={naming?.id ? 'Rename test set' : 'New test set'}
        width={420}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNaming(null)}>
              Cancel
            </Button>
            <Button type="submit" form="set-name-form" variant="primary" disabled={!naming?.name.trim()}>
              {naming?.id ? 'Rename' : 'Create set'}
            </Button>
          </>
        }
      >
        <form
          id="set-name-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (naming?.name.trim()) void store(naming).then((ok) => ok && setNaming(null))
          }}
        >
          <Field label="Name">
            <Input autoFocus value={naming?.name ?? ''} onChange={(e) => setNaming((n) => n && { ...n, name: e.target.value })} />
          </Field>
        </form>
      </Modal>
      <Modal open={!!answer} onClose={() => setAnswer(null)} title={answer ? `${answer.test}: ${labelOf(answer.result.model)}` : ''} width={640}>
        {answer && (
          <div className="grid gap-3 text-ui">
            {answer.result.passed ? (
              <p className="text-ok">Passed, {secondsText(answer.result.durationMs)}</p>
            ) : (
              <ul className="grid gap-1 text-danger-hi">
                {(answer.result.failures.length ? answer.result.failures : [problemOf(answer.result)]).map((f) => (
                  <li key={f} className="break-words">{f}</li>
                ))}
              </ul>
            )}
            {answer.result.judgeNotes && <p className="text-muted">Judge: {answer.result.judgeNotes}</p>}
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-caption font-medium text-muted">The answer</h3>
              {answer.result.output && <CopyButton text={answer.result.output} />}
            </div>
            <pre className="selectable max-h-[50vh] overflow-auto whitespace-pre-wrap break-words rounded-card border border-line bg-card p-3 font-mono text-caption text-fg">{answer.result.output || 'No answer'}</pre>
          </div>
        )}
      </Modal>
    </div>
  )
}

function ResultCell({ cell, name, onOpen }: { cell: Cell; name: string; onOpen(r: EvalModelResult): void }) {
  if (!cell) return <span className="text-dim">Not run</span>
  if (cell === 'working')
    return (
      <span className="flex items-center gap-2 text-muted">
        <Spinner size={14} /> Working…
      </span>
    )
  const problem = problemOf(cell)
  return (
    <button type="button" aria-label={`${name}: ${problem ?? 'Passed'}. Show the answer`} onClick={() => onOpen(cell)} className="flex items-start gap-2 rounded text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-crimson-line">
      {problem ? <XCircle size={16} weight="fill" className="mt-0.5 shrink-0 text-danger" aria-hidden="true" /> : <CheckCircle size={16} weight="fill" className="mt-0.5 shrink-0 text-ok" aria-hidden="true" />}
      <span className={clsx('line-clamp-3 break-words', problem ? 'text-danger-hi' : 'text-fg')}>
        {problem ?? 'Passed'}, {secondsText(cell.durationMs)}
      </span>
    </button>
  )
}
