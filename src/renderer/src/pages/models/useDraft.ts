import { useState } from 'react'
import { featuredNeedGB, lemonadeNeedGB, placeFor, type MemoryRoom, type Place } from '@shared/local-plan'
import { estimateRunnerMemory, type KvQuant } from '@shared/run-memory'
import { api, useAsync } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { useLemonade } from './lemonade'
import { useLocal } from './local'
import { isLlama, loadLemonade, savedContext, savedTune, unloadParts, type Tune } from './localActions'
import { isLive, type LocalRow } from './localRows'
import { makeRoom, type LoadedPart, type MemoryNow } from './room'

export interface LoadDraft {
  context: number
  setContext(n: number): void
  savedContext: number
  maxContext: number | null
  sized: boolean
  tune: Tune
  setTune(patch: Partial<Tune>): void
  dirty: boolean
  needGB: number | null
  place: Place | null
  unloads: LoadedPart[]
  load(): Promise<void>
}

const EMPTY: Tune = { backend: '', kvQuant: 'f16', temp: '', extra: '', width: '', height: '', steps: '' }

function tuneOf(row: LocalRow | null, live: Record<string, unknown> | undefined): Tune {
  if (!row) return EMPTY
  if (row.kind === 'lemonade') return savedTune(live ?? row.model.recipeOptions ?? {})
  const r = row.runner
  return { ...EMPTY, backend: r.gpuLayers > 0 ? '' : 'cpu', kvQuant: (r.kvQuant ?? 'f16') as KvQuant, temp: r.sampling?.temp === undefined ? '' : String(r.sampling.temp), extra: r.extraArgs ?? '' }
}

export function useDraft(row: LocalRow | null, room: MemoryRoom | null, now: MemoryNow): LoadDraft {
  const config = useLemonade((s) => s.config)
  const live = useLemonade((s) => (row?.kind === 'lemonade' ? s.status?.loadedModels.find((m) => m.model_name === row.model.id)?.recipe_options : undefined))
  const { data: featured } = useAsync(() => api.runs.featured(), [], 'models:featured')
  const file = row?.kind === 'runner' ? row.runner.modelPath : null
  const { data: meta } = useAsync(async () => (row?.kind === 'runner' && file ? api.runs.modelMeta(row.runner.id) : null), [row?.key, file])
  const liveContext = typeof live?.ctx_size === 'number' && live.ctx_size > 0 ? live.ctx_size : null
  const saved = !row ? 0 : row.kind === 'runner' ? row.runner.contextSize : (liveContext ?? savedContext(row.model, config))
  const base = tuneOf(row, live)
  const from = `${row?.key}:${saved}:${JSON.stringify(base)}`
  const [draft, setDraft] = useState<{ from: string; context: number; tune: Tune } | null>(null)
  const current = draft?.from === from ? draft : { from, context: saved, tune: base }
  const { context, tune } = current
  const tuned = JSON.stringify(tune) !== JSON.stringify(base)
  const dirty = context !== saved || tuned
  const sized = !!row && row.use === 'chat' && (row.kind === 'runner' || isLlama(row.model))

  const needGB = (): number | null => {
    if (!row) return null
    if (row.kind === 'lemonade') {
      if (!row.model.sizeGB) return null
      if (!sized) return row.model.sizeGB
      const kv = tune.kvQuant === 'f16' ? '' : `-ctk ${tune.kvQuant} -ctv ${tune.kvQuant}`
      return lemonadeNeedGB({ ...row.model, recipeOptions: { ...row.model.recipeOptions, llamacpp_args: kv } }, context)
    }
    if (!dirty && isLive(row) && row.gbUsed) return row.gbUsed
    const r = row.runner
    if (meta) {
      return estimateRunnerMemory({ fileBytes: meta.fileBytes, projectorBytes: meta.projectorBytes, kvBytesPerToken: meta.kvBytesPerToken, contextSize: context, kvQuant: tune.kvQuant, parallel: r.parallel, gpuLayers: r.gpuLayers, hasVision: !!r.mmprojPath }).totalMiB / 1024
    }
    const f = featured?.find((x) => x.id === r.builtin)
    return f ? featuredNeedGB(f, context) : null
  }
  const need = needGB()
  const unloads = row && need && !isLive(row) ? makeRoom(need, now, row.key) : []

  const load = async () => {
    if (!row) return
    await unloadParts(unloads)
    if (row.kind === 'lemonade') {
      await loadLemonade(row.model, sized && context !== saved ? context : undefined, tuned ? tune : undefined)
      return
    }
    const r = row.runner
    if (dirty) {
      const rawTemp = tune.temp.replace(/[,\s]/g, '')
      const temp = rawTemp ? Number(rawTemp) : undefined
      if (temp !== undefined && (!Number.isFinite(temp) || temp < 0)) {
        useApp.getState().toast('Temperature must be a non-negative number.', 'error')
        return
      }
      const next = await attempt(() =>
        api.runs.update(r.id, {
          contextSize: context,
          kvQuant: tune.kvQuant,
          extraArgs: tune.extra,
          sampling: { ...r.sampling, temp },
          ...(tune.backend === base.backend ? {} : { gpuLayers: tune.backend === 'cpu' ? 0 : 99 })
        })
      )
      if (!next) return
      useLocal.getState().replace(next)
      if (isLive(row)) await attempt(() => api.runs.stop(r.id))
    }
    await attempt(() => api.runs.start(r.id))
  }

  return {
    context,
    setContext: (n) => setDraft({ ...current, context: n }),
    savedContext: saved,
    maxContext: !row ? null : row.kind === 'runner' ? (meta?.trainedContext ?? null) : (row.model.maxContextWindow ?? null),
    sized,
    tune,
    setTune: (patch) => setDraft({ ...current, tune: { ...tune, ...patch } }),
    dirty,
    needGB: need,
    place: need && room ? placeFor(need, room) : null,
    unloads,
    load
  }
}
