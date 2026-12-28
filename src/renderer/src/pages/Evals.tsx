import { useMemo, useRef, useState } from 'react'
import { Play } from '@phosphor-icons/react'
import type { ArenaComparison } from '@shared/evals'
import { api } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { useSyncEffect } from '@/lib/hooks'
import { attempt, useApp } from '@/lib/store'
import { Badge, Button, Field, Input, Segmented, Spinner, Textarea } from '@/components/ui'
import { ArenaBoxes, JudgeButton, MAX_SLOTS, ModelPickerDialog, SLOT_LETTERS, type ArenaModel, type ArenaResult } from './models/ArenaBoxes'
import { ModelsHeader } from './models/ModelsHeader'
import { TestSets } from './models/TestSets'
import { modelKey, testableModels, useTests } from './models/tests'
import { useModelsUi } from './models/ui'

const PROMPT = 'Write a concise TypeScript helper that deduplicates an array of objects by a key selector while preserving original order, and state its Big-O complexity.'

export function EvalsPage({ view = 'arena' }: { view?: 'arena' | 'suite' }) {
  const setPage = useApp((s) => s.setPage)
  const providers = useApp((s) => s.providers)
  const defaultModel = useApp((s) => s.settings?.defaultModel)
  const models = useMemo(() => testableModels(providers), [providers])
  const stored = useTests((s) => s.slots)
  const judgeKey = useTests((s) => s.judge)
  const [picking, setPicking] = useState<number | 'judge' | null>(null)
  const [prompt, setPrompt] = useCachedState('tests:prompt', PROMPT)
  const [system, setSystem] = useCachedState('tests:system', '')
  const [comparing, setComparing] = useState(false)
  const [arena, setArena] = useCachedState<ArenaComparison | null>('tests:arena', null)
  const [lastSig, setLastSig] = useCachedState<string | null>('tests:arenaSig', null)
  const runIdRef = useRef(0)

  const byKey = useMemo(() => new Map(models.map((m) => [m.key, m])), [models])
  const slots = useMemo<(string | null)[]>(() => {
    if (stored) return stored
    const first = defaultModel && byKey.has(modelKey(defaultModel)) ? modelKey(defaultModel) : models[0]?.key
    return [first ?? null, models.find((m) => m.key !== first)?.key ?? null]
  }, [stored, models, byKey, defaultModel])
  const setSlots = (next: (string | null)[]) => useTests.setState({ slots: next })

  useSyncEffect(() => {
    const seed = useModelsUi.getState().arenaSeed
    if (!seed || !models.length) return
    useModelsUi.getState().setArenaSeed(null)
    const keys = seed.map(modelKey).filter((k) => byKey.has(k)).slice(0, MAX_SLOTS)
    if (keys.length) useTests.setState({ slots: keys.length >= 2 ? keys : [...keys, null] })
  }, [models])

  const slotModels = slots.map((k) => (k ? (byKey.get(k) ?? null) : null))
  const chosen = slotModels.filter((m): m is ArenaModel => !!m)
  const judge = byKey.get(judgeKey) ?? null
  const results = useMemo(() => (arena ? new Map<string, ArenaResult>(arena.entries.map((e) => [modelKey(e.model), e])) : null), [arena])
  const taken = new Map(slots.flatMap((k, i) => (k && i !== picking ? [[k, SLOT_LETTERS[i]] as const] : [])))
  const arenaSig = JSON.stringify({ p: prompt.trim(), s: system.trim(), m: chosen.map((m) => m.key), j: judgeKey || '' })
  const stale = !!arena && !comparing && lastSig !== null && arenaSig !== lastSig

  const pick = (key: string) => {
    if (picking === 'judge') useTests.setState({ judge: key })
    else if (picking !== null) setSlots(picking < slots.length ? slots.map((k, i) => (i === picking ? key : k)) : [...slots, key])
    setPicking(null)
  }
  const removeSlot = (i: number) => setSlots(slots.length > 2 ? slots.filter((_, j) => j !== i) : slots.map((k, j) => (j === i ? null : k)))
  const addModel = () => {
    const empty = slotModels.findIndex((m) => !m)
    setPicking(empty >= 0 ? empty : slots.length)
  }

  const compare = async () => {
    const runId = ++runIdRef.current
    const sig = arenaSig
    setComparing(true)
    const res = await attempt(() => api.evals.compareModels({ prompt: prompt.trim(), system: system.trim() || undefined, models: chosen.map((m) => m.ref), judgeModel: judge?.ref ?? null }))
    if (runId !== runIdRef.current) return
    if (res) {
      setArena(res)
      setLastSig(sig)
    }
    setComparing(false)
  }
  const cancel = () => {
    runIdRef.current += 1
    setComparing(false)
  }

  return (
    <div className="flex h-full flex-col">
      <ModelsHeader />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 mobile:px-4">
        <div className="grid gap-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div role="group" aria-label="How to test">
              <Segmented
                value={view}
                onChange={(v) => setPage(v === 'arena' ? 'arena' : 'evals')}
                items={[
                  { value: 'arena', label: 'Compare answers' },
                  { value: 'suite', label: 'Run a test set' }
                ]}
              />
            </div>
            <p className="text-ui text-dim">{view === 'arena' ? 'Ask up to 4 models the same thing and read the answers side by side.' : 'Give models the same tests and see which ones pass.'}</p>
          </div>
          {view === 'suite' ? (
            <TestSets models={models} chosen={chosen} judge={judge} onAdd={addModel} onRemove={(key) => removeSlot(slots.indexOf(key))} onJudge={() => setPicking('judge')} />
          ) : (
            <>
              <section aria-label="Question" className="grid gap-3 rounded-[12px] border border-line bg-panel p-4">
                <Field label="What to ask">
                  <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} />
                </Field>
                <Field label="Instructions for every model (optional)">
                  <Input value={system} onChange={(e) => setSystem(e.target.value)} placeholder="For example: Answer in one short paragraph" />
                </Field>
                <div className="flex flex-wrap items-center gap-2">
                  <JudgeButton judge={judge} disabled={comparing} onClick={() => setPicking('judge')} />
                  <span className="min-w-0 flex-1 text-caption text-dim">{chosen.length < 2 ? 'Choose at least 2 models to compare.' : ''}</span>
                  {comparing && (
                    <Button onClick={cancel}>
                      Cancel
                    </Button>
                  )}
                  <Button variant="primary" disabled={comparing || chosen.length < 2 || !prompt.trim()} onClick={() => void compare()}>
                    {comparing ? <Spinner /> : <Play size={14} weight="fill" />}
                    {comparing ? 'Waiting for the answers…' : `Compare ${chosen.length} models`}
                  </Button>
                </div>
              </section>
              <section aria-label="Models to compare" className="grid gap-3">
                {stale && (
                  <div>
                    <Badge tone="info" pill>Inputs changed — run Compare again for fresh answers</Badge>
                  </div>
                )}
                {models.length ? (
                  <ArenaBoxes slots={slotModels} results={results} judged={!!arena?.entries.some((e) => e.rank)} loading={comparing} onChoose={setPicking} onRemove={removeSlot} onAdd={addModel} />
                ) : (
                  <p className="rounded-[12px] border border-line bg-panel p-4 text-ui text-muted">There is no model to compare yet. Download one in Local, or add a provider.</p>
                )}
              </section>
            </>
          )}
        </div>
      </div>
      <ModelPickerDialog
        open={picking !== null}
        title={picking === 'judge' ? 'Choose a judge' : 'Choose a model'}
        models={models}
        current={picking === 'judge' ? judgeKey || null : picking !== null ? (slots[picking] ?? null) : null}
        taken={picking === 'judge' ? new Map() : taken}
        onPick={pick}
        onClose={() => setPicking(null)}
        onNone={
          picking === 'judge'
            ? () => {
                useTests.setState({ judge: '' })
                setPicking(null)
              }
            : undefined
        }
      />
    </div>
  )
}
