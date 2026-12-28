import { useState } from 'react'
import clsx from 'clsx'
import { CaretDown, CaretLeft, ChatCircle, DownloadSimple, Trash } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { CHAT_MIN_CONTEXT } from '@shared/lemonade'
import type { SystemUsage } from '@shared/types'
import { api } from '@/lib/api'
import { useWindowKey } from '@/lib/hooks'
import { attempt, sameRef, useApp } from '@/lib/store'
import { Button, Input, Select } from '@/components/ui'
import { ContextSlider } from '@/components/ContextSlider'
import { ProgressBar } from '../run/shared'
import { AgentCheckPanel } from './CheckPanel'
import { LocalModelInspector, lemonadeBackends } from './LocalModelInspector'
import { ImagePlayground } from './extras'
import { ToggleRow } from './inspector'
import { useLocal } from './local'
import { cancelDownload, chatWith, deleteLocal, startDownload, unloadLemonade } from './localActions'
import { isLive, refOf, type LocalRow } from './localRows'
import { starKeyOf } from './rows'
import { useModelsUi } from './ui'
import type { LoadDraft } from './useDraft'
import { HERE, aboutWords, gb } from './words'

const SIZES = ['512', '768', '1024', '1536']

export const toggled = (list: string[], key: string, on: boolean) => (on ? [...list.filter((k) => k !== key), key] : list.filter((k) => k !== key))

function PanelField({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-10 items-center gap-3">
      <label htmlFor={id} className="min-w-0 flex-1 text-ui text-muted">
        {label}
      </label>
      <span className="w-[132px] shrink-0">{children}</span>
    </div>
  )
}

export function LoadPanel({ row, draft, usage }: { row: LocalRow; draft: LoadDraft; usage: SystemUsage | null }) {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const gpu = useLocal((s) => !!s.hardware?.gpus[0]?.totalMiB) && draft.place !== 'ram' && draft.tune.backend !== 'cpu'
  const [busy, setBusy] = useState<string | null>(null)
  const [fine, setFine] = useState(false)
  const [all, setAll] = useState(false)
  const [playing, setPlaying] = useState(false)
  useWindowKey(
    (e) => {
      if (e.key !== 'Escape' || !all || e.defaultPrevented || document.querySelector('[role="alertdialog"]')) return
      e.preventDefault()
      e.stopPropagation()
      setAll(false)
    },
    [all],
    true
  )
  const ref = refOf(row)
  const key = starKeyOf(ref)
  const on = isLive(row)
  const onDemand = row.kind === 'lemonade' && row.model.labels.some((l) => l.toLowerCase() === 'on-demand')
  const isDefault = sameRef(row.use === 'image' ? settings?.imageModel : settings?.defaultModel, ref)
  const act = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what)
    await fn()
    setBusy(null)
  }
  const set = (list: 'hiddenModels' | 'startModels', to: boolean) => void updateSettings({ [list]: toggled(settings?.[list] ?? [], key, to) }).catch(warned('saving the model settings'))
  const showInChats = (to: boolean) => {
    if (row.kind === 'lemonade') return set('hiddenModels', !to)
    void attempt(() => api.runs.update(row.runner.id, { useInChats: to })).then((r) => r && useLocal.getState().replace(r))
  }
  const unload = () => act('unload', () => (row.kind === 'lemonade' ? unloadLemonade(row.model.id) : attempt(() => api.runs.stop(row.runner.id))))
  const { tune } = draft

  if (all)
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2.5 text-ui">
          <Button size="sm" variant="ghost" className="-ml-1.5" icon={<CaretLeft size={13} />} onClick={() => setAll(false)}>
            Back
          </Button>
          <span className="truncate font-medium text-muted" translate="no">{row.name}</span>
          <span aria-hidden="true" className="text-dim">/</span>
          <span className="shrink-0 font-semibold text-fg">All options</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <LocalModelInspector target={row.kind === 'lemonade' ? { kind: 'lemonade', model: row.model } : { kind: 'prism', runner: row.runner, status: row.status, download: row.dl }} usage={usage} />
        </div>
      </div>
    )

  const tunable = row.onDisk && draft.sized
  const image = row.onDisk && row.kind === 'lemonade' && row.model.recipe === 'sd-cpp'
  const size = image && tune.width === tune.height ? tune.width : ''
  return (
    <section aria-label={`${row.name} details`} className="flex min-h-0 flex-1 flex-col">
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 pb-5 pt-1">
        {row.error && (
          <p role="alert" className="selectable whitespace-pre-wrap break-words rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
            {row.error}
          </p>
        )}
        {row.dl && <ProgressBar p={row.dl} onCancel={() => cancelDownload(row)} />}
        {draft.needGB !== null && (
          <div className="flex min-h-9 items-center justify-between gap-3 rounded-lg bg-elev-2 px-3 text-ui">
            <span className="text-muted">{gpu ? 'GPU memory' : 'Memory'}</span>
            <span className="font-semibold tabular-nums text-fg">
              {on && !draft.dirty ? '' : 'About '}
              {gb(draft.needGB)}
            </span>
          </div>
        )}
        {draft.place === 'too-big' && <p className="text-caption text-warn">This needs more memory than {HERE} can give. {draft.sized ? 'Choose a shorter context.' : ''}</p>}
        {draft.place === 'ram' && <p className="text-caption text-warn">It does not fit on the graphics card, so it will run slowly.</p>}

        {tunable && (
          <ContextSlider id={`ctx-${row.key}`} label="Context length" value={draft.context} saved={draft.savedContext} max={draft.maxContext} onDraft={draft.setContext} onCommit={draft.setContext}>
            <p className={clsx('text-caption', draft.context < CHAT_MIN_CONTEXT ? 'text-warn' : 'text-dim')}>{draft.context < CHAT_MIN_CONTEXT ? 'Too short for chats: replies get cut off.' : `Remembers about ${aboutWords(draft.context)} words`}</p>
          </ContextSlider>
        )}
        {image && (
          <div>
            <PanelField id={`size-${row.key}`} label="Picture size">
              <Select id={`size-${row.key}`} value={size} onChange={(e) => draft.setTune({ width: e.target.value, height: e.target.value })}>
                <option value="">{tune.width && tune.width !== tune.height ? `${tune.width} × ${tune.height}` : 'Model default'}</option>
                {[...new Set([...SIZES, ...(size ? [size] : [])])].map((s) => (
                  <option key={s} value={s}>
                    {s} × {s}
                  </option>
                ))}
              </Select>
            </PanelField>
            <PanelField id={`steps-${row.key}`} label="Steps">
              <Input id={`steps-${row.key}`} type="number" min={1} max={150} placeholder="Model default" value={tune.steps} onChange={(e) => draft.setTune({ steps: e.target.value })} />
            </PanelField>
          </div>
        )}

        {row.onDisk && row.use === 'chat' && (
          <div className="grid gap-3">
            <ToggleRow title="Load when Cloth starts" checked={!!settings?.startModels.includes(key)} onChange={(v) => set('startModels', v)} disabled={row.kind === 'runner' && !row.runner.useInChats} />
            <ToggleRow title="Show in chats" checked={row.kind === 'runner' ? row.runner.useInChats : !settings?.hiddenModels.includes(key)} onChange={showInChats} />
          </div>
        )}

          <div className="border-t border-line">
            <button type="button" aria-expanded={fine} onClick={() => setFine(!fine)} className="flex min-h-11 w-full items-center rounded text-left text-ui font-medium text-fg outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
              <span className="flex-1">Runtime &amp; sampling</span>
              <CaretDown size={13} aria-hidden="true" className={clsx('text-dim transition-transform motion-reduce:transition-none', fine && 'rotate-180')} />
            </button>
            {fine && (
              <div className="pb-1">
                {tunable && (
                  <>
                    <PanelField id={`runs-${row.key}`} label="Runs on">
                      <Select id={`runs-${row.key}`} value={tune.backend} onChange={(e) => draft.setTune({ backend: e.target.value })}>
                        {row.kind === 'runner' ? (
                          <>
                            <option value="">Graphics</option>
                            <option value="cpu">CPU</option>
                          </>
                        ) : (
                          lemonadeBackends().map((b) => (
                            <option key={b.value} value={b.value}>
                              {b.label}
                            </option>
                          ))
                        )}
                      </Select>
                    </PanelField>
                    <PanelField id={`kv-${row.key}`} label="KV cache">
                      <Select id={`kv-${row.key}`} value={tune.kvQuant} onChange={(e) => draft.setTune({ kvQuant: e.target.value === 'q8_0' ? 'q8_0' : e.target.value === 'q4_0' ? 'q4_0' : 'f16' })}>
                        <option value="f16">F16</option>
                        <option value="q8_0">Q8_0</option>
                        <option value="q4_0">Q4_0</option>
                      </Select>
                    </PanelField>
                    <PanelField id={`temp-${row.key}`} label="Temperature">
                      <Input id={`temp-${row.key}`} type="number" step="0.05" min={0} placeholder="Model default" value={tune.temp} onChange={(e) => draft.setTune({ temp: e.target.value })} />
                    </PanelField>
                    <PanelField id={`args-${row.key}`} label="Extra arguments">
                      <Input id={`args-${row.key}`} className="font-mono" spellCheck={false} autoComplete="off" value={tune.extra} onChange={(e) => draft.setTune({ extra: e.target.value })} />
                    </PanelField>
                  </>
                )}
                <Button size="sm" variant="ghost" className="mt-1" onClick={() => setAll(true)}>
                  All options
                </Button>
              </div>
            )}
          </div>

        {row.onDisk && row.use === 'chat' && (
          <div className="border-t border-line pt-4">
            <AgentCheckPanel key={row.key} model={ref} />
          </div>
        )}

        {row.onDisk && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {row.use !== 'other' ? (
              <Button
                size="sm"
                onClick={() => {
                  if (row.use === 'image') return setPlaying(true)
                  useModelsUi.getState().setArenaSeed([ref])
                  useApp.getState().setPage('arena')
                }}
              >
                {row.use === 'image' ? 'Generate an image' : 'Test it'}
              </Button>
            ) : (
              <span />
            )}
            {!(row.kind === 'runner' && row.runner.builtin) && (
              <span className="flex items-center gap-2">
                {on && <span className="text-caption text-dim">Unload it first</span>}
                <Button
                  size="sm"
                  variant="danger"
                  icon={<Trash size={13} />}
                  disabled={on}
                  title={on ? 'Unload it first' : undefined}
                  loading={busy === 'delete'}
                  onClick={() => void act('delete', async () => (await deleteLocal(row)) && useModelsUi.getState().select(null))}
                >
                  Delete
                </Button>
              </span>
            )}
          </div>
        )}
      </div>

      {!row.dl && (
        <div className="grid shrink-0 gap-2 border-t border-line px-5 pb-4 pt-3.5">
          {draft.unloads.length > 0 && <p className="text-caption text-muted">Unloads {draft.unloads.map((l) => l.name).join(' and ')} first</p>}
          {!row.onDisk ? (
            row.kind === 'lemonade' || row.runner.builtin ? (
              <Button variant="primary" className="h-9" icon={<DownloadSimple size={14} />} onClick={() => startDownload(row)}>
                Download again
              </Button>
            ) : (
              <Button className="h-9" onClick={() => setAll(true)}>
                Choose a file
              </Button>
            )
          ) : onDemand ? (
            <p className="text-caption text-dim">Lemonade loads it when a request needs it.</p>
          ) : on ? (
            <>
              {draft.dirty ? (
                <Button variant="primary" className="h-9" loading={busy === 'load'} onClick={() => void act('load', draft.load)}>
                  Reload to use this
                </Button>
              ) : (
                row.use === 'chat' &&
                row.loaded && (
                  <Button variant="primary" className="h-9" icon={<ChatCircle size={14} />} onClick={() => void chatWith(ref)}>
                    Chat with it
                  </Button>
                )
              )}
              <Button className="h-9" loading={busy === 'unload'} onClick={() => void unload()}>
                Unload
              </Button>
            </>
          ) : (
            <Button variant="primary" className="h-9" loading={busy === 'load'} onClick={() => void act('load', draft.load)}>
              Load
            </Button>
          )}
          {row.onDisk && row.use !== 'other' && !isDefault && (
            <Button className="h-9" onClick={() => void updateSettings(row.use === 'image' ? { imageModel: ref } : { defaultModel: ref }).catch(warned('saving the default model'))}>
              {row.use === 'image' ? 'Use for images' : 'Use for chats'}
            </Button>
          )}
        </div>
      )}
      <ImagePlayground model={playing ? ref : null} onClose={() => setPlaying(false)} />
    </section>
  )
}

