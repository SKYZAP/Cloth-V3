import { useState } from 'react'
import clsx from 'clsx'
import { ChatCircle, DownloadSimple } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { CHAT_MIN_CONTEXT, LEMONADE_ROLE_USE, lemonadeRole } from '@shared/lemonade'
import { featuredNeedGB, lemonadeNeedGB, placeFor, type MemoryRoom } from '@shared/local-plan'
import { estimateRunnerMemory } from '@shared/run-memory'
import type { FeaturedLocalModel, ModelRef } from '@shared/types'
import { api, useAsync } from '@/lib/api'
import { attempt, sameRef, useApp } from '@/lib/store'
import { Button } from '@/components/ui'
import { ProgressBar } from '../run/shared'
import { AgentCheckPanel } from './CheckPanel'
import { useLemonade } from './lemonade'
import { chatWith, isLlama, loadLemonade, savedContext, unloadLemonade } from './localActions'
import { runnerRef } from './rows'
import { useLocal } from './local'
import { isLive, rowState, type LocalRow } from './localRows'
import { Here, aboutWords, gb } from './words'

const LENGTHS = [
  { label: 'Short', tokens: CHAT_MIN_CONTEXT },
  { label: 'Normal', tokens: 32768 },
  { label: 'Long', tokens: 65536 }
]

export const refOf = (r: LocalRow): ModelRef => (r.kind === 'runner' ? runnerRef(r.runner) : { providerId: 'run-lemonade', modelId: r.model.id })

export function LocalDetails({ row, featured, room, onAdvanced, logOpen, onLog }: { row: LocalRow; featured: FeaturedLocalModel | null; room: MemoryRoom | null; onAdvanced(): void; logOpen: boolean; onLog(): void }) {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const config = useLemonade((s) => s.config)
  const [busy, setBusy] = useState<string | null>(null)
  const { data: meta } = useAsync(async () => (row.kind === 'runner' && row.runner.modelPath ? api.runs.modelMeta(row.runner.id) : null), [row.key, row.kind === 'runner' ? row.runner.modelPath : null])
  const ref = refOf(row)
  const on = isLive(row)
  const loadedContext = useLoadedContext(row.kind === 'lemonade' ? row.model.id : null)
  const saved = row.kind === 'runner' ? row.runner.contextSize : (loadedContext ?? savedContext(row.model, config))
  const [draft, setDraft] = useState<{ from: number; to: number } | null>(null)
  const context = draft && draft.from === saved ? draft.to : saved
  const max = row.kind === 'runner' ? (meta?.trainedContext ?? null) : (row.model.maxContextWindow ?? null)
  const sized = row.use === 'chat' && (row.kind === 'runner' || isLlama(row.model))
  const onDemand = row.kind === 'lemonade' && row.model.labels.some((l) => l.toLowerCase() === 'on-demand')

  const needGB = (tokens: number): number | null => {
    if (row.kind === 'lemonade') return row.model.sizeGB ? (sized ? lemonadeNeedGB(row.model, tokens) : row.model.sizeGB) : null
    if (tokens === saved && on && row.gbUsed) return row.gbUsed
    if (meta) {
      const r = row.runner
      return estimateRunnerMemory({ fileBytes: meta.fileBytes, projectorBytes: meta.projectorBytes, kvBytesPerToken: meta.kvBytesPerToken, contextSize: tokens, kvQuant: r.kvQuant, parallel: r.parallel, gpuLayers: r.gpuLayers, hasVision: !!r.mmprojPath }).totalMiB / 1024
    }
    return featured ? featuredNeedGB(featured, tokens) : null
  }
  const need = needGB(context)
  const place = need && room ? placeFor(need, room) : null

  const act = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what)
    await fn()
    setBusy(null)
  }
  const load = () =>
    act('load', async () => {
      if (row.kind === 'lemonade') {
        await loadLemonade(row.model, sized && context !== saved ? context : undefined)
      } else {
        if (context !== saved) {
          const next = await attempt(() => api.runs.update(row.runner.id, { contextSize: context }))
          if (!next) return
          useLocal.getState().replace(next)
          if (on) await attempt(() => api.runs.stop(row.runner.id))
        }
        await attempt(() => api.runs.start(row.runner.id))
      }
      setDraft(null)
    })
  const unload = () => act('unload', () => (row.kind === 'lemonade' ? unloadLemonade(row.model.id) : attempt(() => api.runs.stop(row.runner.id))))
  const download = () => {
    if (row.kind === 'runner') void attempt(() => api.runs.downloadModel(row.runner.id)).then((r) => r && useLocal.getState().replace(r))
    else void attempt(() => api.lemonade.pull({ modelName: row.model.id }))
  }
  const chooseLength = (tokens: number) => {
    setDraft({ from: saved, to: tokens })
    if (row.kind === 'runner' && !on) void attempt(() => api.runs.update(row.runner.id, { contextSize: tokens })).then((r) => r && useLocal.getState().replace(r))
  }

  const isDefault = sameRef(row.use === 'image' ? settings?.imageModel : settings?.defaultModel, ref)
  const lengths = LENGTHS.filter((l) => !max || l.tokens <= max)
  const known = lengths.find((l) => l.tokens === context)
  const size = row.kind === 'lemonade' ? row.model.sizeGB : featured ? featured.weightsGB + featured.visionGB : null

  return (
    <section aria-label={`${row.name} details`} className="grid content-start gap-5 rounded-[12px] border border-line bg-panel p-5 mobile:p-4">
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 break-words text-section font-semibold text-fg" translate="no">
            {row.name}
          </h2>
          <span className={clsx('rounded-md px-2 py-0.5 text-caption font-medium', row.loaded ? 'bg-ok/10 text-ok' : row.starting || row.dl ? 'bg-info/10 text-info' : row.error ? 'bg-danger-soft text-danger-hi' : 'bg-elev-2 text-muted')} aria-live="polite">
            {rowState(row)}
          </span>
        </div>
        <p className="text-ui text-muted">
          {row.use === 'other' && row.kind === 'lemonade'
            ? LEMONADE_ROLE_USE[lemonadeRole(row.model) as Exclude<ReturnType<typeof lemonadeRole>, 'chat'>]
            : isDefault
              ? row.use === 'image'
                ? 'Your default for pictures.'
                : 'Your default for new chats.'
              : row.use === 'image'
                ? 'Makes pictures in chats.'
                : `Runs on ${Here.charAt(0).toLowerCase()}${Here.slice(1)}.`}
        </p>
      </div>

      {row.error && (
        <p role="alert" className="selectable whitespace-pre-wrap break-words rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
          {row.error}
        </p>
      )}
      {row.dl && <ProgressBar p={row.dl} onCancel={() => void attempt(() => (row.kind === 'runner' ? api.runs.cancelDownload(row.runner.id) : api.lemonade.cancelPull(row.model.id)))} />}

      {!row.dl && (
        <div className="flex flex-wrap gap-2">
          {!row.onDisk ? (
            row.kind === 'lemonade' || row.runner.builtin ? (
              <Button variant="primary" icon={<DownloadSimple size={14} />} onClick={download}>
                {size ? `Download ${gb(size)}` : 'Download (size unknown)'}
              </Button>
            ) : (
              <Button onClick={onAdvanced}>Choose a file</Button>
            )
          ) : onDemand ? (
            <p className="text-caption text-dim">Lemonade loads it when a request needs it.</p>
          ) : (
            <Button variant={on ? 'secondary' : 'primary'} loading={busy === 'load' || busy === 'unload'} onClick={() => void (on ? unload() : load())}>
              {on ? 'Unload' : 'Load'}
            </Button>
          )}
          {row.use === 'chat' && row.loaded && (
            <Button variant="primary" icon={<ChatCircle size={14} />} onClick={() => void chatWith(ref)}>
              Chat with it
            </Button>
          )}
          {row.onDisk && row.use !== 'other' && !isDefault && (
            <Button variant="ghost" onClick={() => void updateSettings(row.use === 'image' ? { imageModel: ref } : { defaultModel: ref }).catch(warned('saving the default model'))}>
              Make default
            </Button>
          )}
        </div>
      )}

      {row.use === 'chat' && row.onDisk && <AgentCheckPanel key={row.key} model={ref} />}

      <div className="grid gap-3">
        {need !== null && (
          <div className="flex items-baseline justify-between text-ui">
            <span className="font-medium text-fg">Memory</span>
            <span className="tabular-nums text-muted">
              {on && context === saved ? '' : 'About '}
              {gb(need)}
            </span>
          </div>
        )}
        {place === 'too-big' && <p className="text-caption text-warn">This needs more memory than {room && room.shared ? 'models can use here' : 'your graphics card and memory can give'}. Choose a shorter length.</p>}
        {place === 'ram' && <p className="text-caption text-warn">It does not fit on the graphics card, so it will run slowly.</p>}
        {sized && row.onDisk && lengths.length > 0 && (
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-ui font-medium text-fg">How much it can remember</legend>
            <div className="flex rounded-lg border border-line bg-card p-0.5">
              {lengths.map((l) => (
                <button
                  key={l.label}
                  type="button"
                  aria-pressed={context === l.tokens}
                  onClick={() => chooseLength(l.tokens)}
                  className={clsx(
                    'h-8 flex-1 rounded-md px-2 text-ui font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-11',
                    context === l.tokens ? 'bg-elev-2 text-fg' : 'text-muted hover:text-fg'
                  )}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <p className="text-caption text-dim">
              {known ? `${known.label} is` : 'It is set to'} {Math.round(context / 1024)}K tokens, about {aboutWords(context)} words. Longer uses more memory.
            </p>
            {context < CHAT_MIN_CONTEXT && <p className="text-caption text-warn">That is too short for Cloth’s chats: replies get cut off. Choose Normal.</p>}
            {on && context !== saved && (
              <Button size="sm" className="justify-self-start" loading={busy === 'load'} onClick={() => void load()}>
                Reload to use this
              </Button>
            )}
          </fieldset>
        )}
      </div>

      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Button size="sm" variant="ghost" onClick={onAdvanced}>
          Advanced options
        </Button>
        <Button size="sm" variant="ghost" aria-pressed={logOpen} onClick={onLog}>
          {logOpen ? 'Hide server log' : 'Server log'}
        </Button>
      </div>
    </section>
  )
}

function useLoadedContext(id: string | null): number | null {
  const ctx = useLemonade((s) => s.status?.loadedModels.find((m) => m.model_name === id)?.recipe_options?.ctx_size)
  return typeof ctx === 'number' && ctx > 0 ? ctx : null
}
