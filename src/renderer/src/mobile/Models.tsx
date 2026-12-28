import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { CaretLeft, CaretRight, MagnifyingGlass, Plus, X } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import type { LemonadeModel } from '@shared/types'
import { PageContent } from '@/App'
import { api } from '@/lib/api'
import { useBackHandler } from '@/lib/back'
import { useSyncEffect } from '@/lib/hooks'
import { attempt, useApp, type Page } from '@/lib/store'
import { BottomSheet } from '@/components/BottomSheet'
import { Input, Spinner } from '@/components/ui'
import { LocalModelInspector, type LocalInspectorTarget } from '@/pages/models/LocalModelInspector'
import { ModelsHeader, useUsage } from '@/pages/models/ModelsHeader'
import { ensureLemonade, isUp, useLemonade } from '@/pages/models/lemonade'
import { installLemonade } from '@/pages/models/localActions'
import { ensureLocal, useLocal } from '@/pages/models/local'
import { useModelsUi } from '@/pages/models/ui'
import { ProgressBar, active, progressKey, stopped, type Progress } from '@/pages/run/shared'
import { useConnection } from './bridge'
import { desktopWord } from './compat'
import { memoryLine, phoneModels, quickLoad, readiness, type PhoneModel } from './phone-models'
import { PhoneButton, PhoneHeading, PhoneIconButton } from './parts'

const OWN_HEADER = '[&_header:has(nav[aria-label=Models])]:border-0 [&_header:has(nav[aria-label=Models])]:p-0 [&_header:has(nav[aria-label=Models])>div:has(nav[aria-label=Models])]:hidden'

export function PhoneModels({ page }: { page: Page }) {
  const setPage = useApp((s) => s.setPage)
  const word = useConnection((s) => desktopWord(s.info?.platform))
  const openDialog = useModelsUi((s) => s.open)
  const [query, setQuery] = useState<string | null>(null)
  const [everything, setEverything] = useState(false)
  const [adding, setAdding] = useState(false)
  const local = page === 'run'
  const searching = local && !everything && query !== null
  useBackHandler(searching, () => setQuery(null))
  useBackHandler(local && everything, () => setEverything(false))

  const tabs: { page: Page; label: string; on: boolean }[] = [
    { page: 'run', label: `On your ${word}`, on: local },
    { page: 'providers', label: 'All', on: page === 'providers' },
    { page: 'arena', label: 'Test', on: page === 'arena' || page === 'evals' }
  ]
  const add = (dialog: 'addLocal' | 'addProvider') => {
    setAdding(false)
    openDialog(dialog)
  }

  return (
    <div className="relative flex h-full flex-col">
      <div className="flex min-h-14 shrink-0 items-center gap-1 px-4">
        {searching ? (
          <>
            <Input
              autoFocus
              type="search"
              aria-label="Search models"
              placeholder="Search models"
              value={query ?? ''}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return
                e.preventDefault()
                e.stopPropagation()
                if (query) setQuery('')
                else setQuery(null)
              }}
              className="h-11 min-w-0 flex-1 text-body"
            />
            <PhoneIconButton aria-label="Close search" onClick={() => setQuery(null)} className="-mr-2">
              <X size={18} />
            </PhoneIconButton>
          </>
        ) : (
          <>
            {local && everything && (
              <PhoneIconButton aria-label="Back" onClick={() => setEverything(false)} className="-ml-3">
                <CaretLeft size={20} weight="bold" />
              </PhoneIconButton>
            )}
            <h1 className="min-w-0 flex-1 truncate text-title font-semibold tracking-tight text-fg">{local && everything ? 'Server & advanced' : 'Models'}</h1>
            {local && !everything && (
              <PhoneIconButton aria-label="Search models" onClick={() => setQuery('')}>
                <MagnifyingGlass size={18} />
              </PhoneIconButton>
            )}
            <PhoneIconButton aria-label="Add a model" onClick={() => setAdding(true)} className="-mr-2">
              <Plus size={18} />
            </PhoneIconButton>
          </>
        )}
      </div>
      <div className="shrink-0 px-4 pb-3">
        <div role="group" aria-label="Models" className="mx-auto flex max-w-[640px] gap-1 rounded-xl border border-line-strong p-1">
          {tabs.map((t) => (
            <button
              key={t.page}
              type="button"
              aria-pressed={t.on}
              onClick={() => (t.on ? t.page === 'run' && everything && setEverything(false) : (setEverything(false), setPage(t.page)))}
              className={clsx('min-h-11 min-w-0 flex-1 truncate rounded-lg px-2 text-ui font-semibold outline-none focus-visible:ring-2 focus-visible:ring-crimson-line', t.on ? 'bg-elev-2 text-fg' : 'text-muted')}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className={clsx('min-h-0 flex-1', OWN_HEADER)}>
        {local && !everything ? (
          <>
            <ModelsHeader />
            <LocalModels query={query ?? ''} word={word} onEverything={() => setEverything(true)} />
          </>
        ) : (
          <PageContent page={page} />
        )}
      </div>
      <BottomSheet open={adding} onClose={() => setAdding(false)} title="Add a model" snapPoints={[0.42]}>
        <div className="grid gap-2">
          <PhoneButton tone="primary" onClick={() => add('addLocal')}>
            Run one on your {word}
          </PhoneButton>
          <PhoneButton onClick={() => add('addProvider')}>Connect an online service</PhoneButton>
        </div>
      </BottomSheet>
    </div>
  )
}

function LocalModels({ query, word, onEverything }: { query: string; word: string; onEverything(): void }) {
  const usage = useUsage(5000)
  const runners = useLocal((s) => s.runners)
  const statuses = useLocal((s) => s.statuses)
  const progress = useLocal((s) => s.progress)
  const hardware = useLocal((s) => s.hardware)
  const status = useLemonade((s) => s.status)
  const models = useLemonade((s) => s.models)
  const config = useLemonade((s) => s.config)
  const pulls = useLemonade((s) => s.pulls)
  const online = useConnection((s) => s.state === 'online')
  const tick = useApp((s) => s.reconnectTick)
  const openDialog = useModelsUi((s) => s.open)
  const [busy, setBusy] = useState<Record<string, 'load' | 'unload' | undefined>>({})
  const [options, setOptions] = useState<string | null>(null)
  const [others, setOthers] = useState(false)
  useSyncEffect(() => {
    ensureLocal()
    ensureLemonade()
    if (!tick) return
    void useLocal.getState().load().catch(warned('loading local models'))
    void useLemonade.getState().refresh().catch(warned('loading the Lemonade models'))
  }, [tick])

  const groups = useMemo(
    () => phoneModels({ runners: runners ?? [], statuses, models, status, config, usage, downloading: Object.keys(pulls) }),
    [runners, statuses, models, status, config, usage, pulls]
  )
  const words = query.trim().toLowerCase()
  const matching = (list: PhoneModel[]) => (words ? list.filter((m) => `${m.name} ${m.detail}`.toLowerCase().includes(words)) : list)
  const inUse = matching(groups.inUse)
  const ready = matching(groups.ready)
  const other = matching(groups.other)
  const capacity = usage?.gpu?.totalMiB || hardware?.gpus?.[0]?.totalMiB || usage?.ramTotalMiB || 0
  const up = isUp(status)
  const downloadOf = (m: PhoneModel): Progress | null => active(m.kind === 'runner' ? progress[progressKey('model', m.id)] : pulls[m.id])

  const change = async (m: PhoneModel, to: 'load' | 'unload') => {
    setBusy((b) => ({ ...b, [m.key]: to }))
    await attempt(async () => {
      if (m.kind === 'runner') {
        const next = await (to === 'load' ? api.runs.start(m.id) : api.runs.stop(m.id))
        useLocal.setState((s) => ({ statuses: { ...s.statuses, [m.id]: next } }))
        return
      }
      const model = models.find((x) => x.id === m.id)
      if (to === 'unload') await api.lemonade.unload(m.id)
      else if (model) await api.lemonade.load(quickLoad(model, config))
      await useLemonade.getState().refresh()
    })
    setBusy((b) => ({ ...b, [m.key]: undefined }))
  }

  const target = (key: string | null): LocalInspectorTarget | null => {
    if (!key) return null
    const id = key.slice(2)
    if (key.startsWith('r:')) {
      const runner = runners?.find((r) => r.id === id)
      return runner ? { kind: 'prism', runner, status: statuses[id] ?? stopped(id), download: active(progress[progressKey('model', id)]) } : null
    }
    const model: LemonadeModel | undefined = models.find((x) => x.id === id)
    return model ? { kind: 'lemonade', model } : null
  }
  const shown = target(options)

  const row = (m: PhoneModel) => (
    <ModelRow
      key={m.key}
      model={m}
      busy={busy[m.key]}
      download={downloadOf(m)}
      online={online}
      onLoad={() => void change(m, 'load')}
      onOptions={() => setOptions(m.key)}
      onCancel={() => void attempt(() => (m.kind === 'runner' ? api.runs.cancelDownload(m.id) : api.lemonade.cancelPull(m.id)))}
    />
  )
  const empty = !inUse.length && !ready.length && !other.length

  return (
    <div className="h-full overflow-y-auto overscroll-contain px-4 pb-6">
      <div className="mx-auto max-w-[640px] space-y-4">
        {inUse.map((m) => (
          <LoadedCard key={m.key} model={m} capacity={capacity} busy={busy[m.key]} online={online} onUnload={() => void change(m, 'unload')} onOptions={() => setOptions(m.key)} />
        ))}
        {ready.length > 0 && (
          <section>
            <PhoneHeading>{inUse.length ? `Also on your ${word}` : `On your ${word}`}</PhoneHeading>
            <ul className="mt-1 divide-y divide-line border-b border-line">{ready.map(row)}</ul>
          </section>
        )}
        {empty &&
          (runners === null || status === null ? (
            <div role="status" className="flex items-center justify-center gap-2 py-12 text-body text-dim">
              <Spinner size={16} /> Finding your models…
            </div>
          ) : words ? (
            <p className="py-12 text-center text-body text-dim">No models match.</p>
          ) : (
            <div className="space-y-4 py-10 text-center">
              <p className="text-body text-muted">There are no models on your {word} yet.</p>
              <PhoneButton tone="primary" onClick={() => openDialog('addLocal')}>
                Add a model
              </PhoneButton>
            </div>
          ))}
        {status && !up && <ServerNotice state={status.state} installed={status.installed} error={status.error} online={online} />}
        {other.length > 0 && (
          <section>
            <button
              type="button"
              aria-expanded={others || !!words}
              onClick={() => setOthers(!others)}
              className="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left text-body text-muted outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              <CaretRight size={13} className={clsx('shrink-0 transition-transform motion-reduce:transition-none', (others || !!words) && 'rotate-90')} aria-hidden="true" />
              {other.length === 1 ? '1 model Cloth can’t chat with' : `${other.length} models Cloth can’t chat with`}
            </button>
            {(others || !!words) && <ul className="divide-y divide-line border-b border-line">{other.map(row)}</ul>}
          </section>
        )}
        <button
          type="button"
          onClick={onEverything}
          className="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left text-body text-muted outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
        >
          <span className="flex-1">Server, log and advanced</span>
          <CaretRight size={13} aria-hidden="true" />
        </button>
      </div>
      <BottomSheet portal open={!!shown} onClose={() => setOptions(null)} title="Options" snapPoints={[0.92]}>
        {shown && <LocalModelInspector key={options} target={shown} usage={usage} />}
      </BottomSheet>
    </div>
  )
}

function LoadedCard({ model, capacity, busy, online, onUnload, onOptions }: { model: PhoneModel; capacity: number; busy?: 'load' | 'unload'; online: boolean; onUnload(): void; onOptions(): void }) {
  const loading = model.state === 'loading'
  const share = model.memoryMiB && capacity ? Math.min(100, Math.round((model.memoryMiB / capacity) * 100)) : null
  return (
    <section aria-label={model.name} className="space-y-3 rounded-2xl border border-line-strong bg-panel p-4">
      <div className="flex items-start gap-3">
        <h2 className="min-w-0 flex-1 break-words text-section font-semibold text-fg" translate="no">
          {model.name}
        </h2>
        <span className={clsx('shrink-0 rounded-md px-2 py-1 text-caption font-medium', loading ? 'bg-warn/10 text-warn' : 'bg-ok/10 text-ok')}>{loading ? 'Loading' : 'Loaded'}</span>
      </div>
      <p className="text-body text-muted">{[readiness(model), memoryLine(model)].filter(Boolean).join(' ')}</p>
      {share !== null && (
        <div role="meter" aria-label="Memory used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} className="h-1.5 overflow-hidden rounded-full bg-elev-2">
          <div className="h-full rounded-full bg-ok" style={{ width: `${share}%` }} />
        </div>
      )}
      <div className="flex gap-2">
        <PhoneButton className="flex-1" busy={!!busy} disabled={!online} onClick={onUnload}>
          {busy === 'unload' ? 'Unloading…' : loading ? 'Stop' : 'Unload'}
        </PhoneButton>
        <PhoneButton className="flex-1" onClick={onOptions}>
          Options
        </PhoneButton>
      </div>
    </section>
  )
}

function ModelRow({
  model,
  busy,
  download,
  online,
  onLoad,
  onOptions,
  onCancel
}: {
  model: PhoneModel
  busy?: 'load' | 'unload'
  download: Progress | null
  online: boolean
  onLoad(): void
  onOptions(): void
  onCancel(): void
}) {
  return (
    <li className="space-y-2 py-2">
      <div className="flex min-h-14 items-center gap-3">
        <button type="button" aria-label={`Options for ${model.name}`} onClick={onOptions} className="min-h-11 min-w-0 flex-1 rounded-lg px-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
          <span className="block break-words text-body font-medium text-fg" translate="no">
            {model.name}
          </span>
          <span className="block break-words text-ui text-dim">{model.detail}</span>
        </button>
        {!download &&
          (model.state === 'missing' ? (
            <PhoneButton className="shrink-0" onClick={onOptions}>
              Get it
            </PhoneButton>
          ) : (
            <PhoneButton className="shrink-0" busy={busy === 'load'} disabled={!online} aria-label={`${busy === 'load' ? 'Loading' : 'Load'} ${model.name}`} onClick={onLoad}>
              {busy === 'load' ? 'Loading…' : model.state === 'error' ? 'Try again' : 'Load'}
            </PhoneButton>
          ))}
      </div>
      {download && <ProgressBar p={download} onCancel={onCancel} />}
      {model.state === 'error' && model.error && (
        <p role="alert" className="break-words px-1 text-ui text-danger-hi">
          {model.error}
        </p>
      )}
    </li>
  )
}

function ServerNotice({ state, installed, error, online }: { state: string; installed: boolean; error?: string; online: boolean }) {
  const [busy, setBusy] = useState(false)
  const progress = useLemonade((s) => s.installProgress)
  if (state === 'starting') return <p className="text-body text-muted">The model server is starting…</p>
  const run = async () => {
    setBusy(true)
    if (installed) await attempt(() => api.lemonade.start())
    else await installLemonade()
    await useLemonade.getState().refresh().catch(warned('loading the Lemonade models'))
    setBusy(false)
  }
  return (
    <section aria-label="Model server" className="space-y-3 rounded-2xl border border-line bg-panel p-4">
      <p className="text-body text-muted">{installed ? 'The model server is off. Turn it on to see all your models.' : 'Lemonade, the server that runs models, isn’t installed yet.'}</p>
      {error && (
        <p role="alert" className="break-words text-ui text-danger-hi">
          {error}
        </p>
      )}
      {progress ? (
        <ProgressBar p={progress} label="Installing Lemonade" onCancel={() => void attempt(() => api.lemonade.cancelInstall())} />
      ) : (
        <PhoneButton className="w-full" busy={busy} disabled={!online} onClick={() => void run()}>
          {installed ? 'Turn on' : 'Install Lemonade'}
        </PhoneButton>
      )}
    </section>
  )
}
