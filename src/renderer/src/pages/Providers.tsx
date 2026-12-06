import { useEffect, useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Cloud, Cpu, HardDrive, Plus, RefreshCw, Star, Trash2, X, Zap } from 'lucide-react'
import { CaretDown, MagnifyingGlass, WarningCircle } from '@phosphor-icons/react'
import type { GeneratedImage, ImageSize, ModelInfo, ModelRef, Provider, ProviderPreset, ProviderTestResult } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, sameRef, useApp } from '@/lib/store'
import { compact } from '@/lib/format'
import { Button, Empty, Field, IconButton, Input, Modal, Switch, Textarea, confirmAction, PageTitle } from '@/components/ui'
import { SplitBack, SplitDetail, SplitRoot } from '@/components/SplitView'
import { useSideBySide } from '@/lib/platform'
import { GeneratedImageCard } from '@/components/GeneratedImageCard'

const isLocal = (url: string) => /\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/.test(url)

/** The side list's id for the Favourites view; provider ids never take this form. */
const FAVOURITES = '::favourites'
const starKey = (providerId: string, modelId: string) => `${providerId}::${modelId}`

/** Starred models live in settings as `providerId::modelId`, in the order the model pickers show them. */
function useStars() {
  const starred = useApp((s) => s.settings?.starredModels) ?? NO_STARS
  const toggle = (key: string) => {
    const now = useApp.getState().settings?.starredModels ?? []
    void useApp.getState().updateSettings({ starredModels: now.includes(key) ? now.filter((k) => k !== key) : [...now, key] })
  }
  return { starred, toggle }
}
const NO_STARS: string[] = []

/** Starred models that still exist, with their provider, in starred order. */
function favouritesOf(starred: string[], providers: Provider[]) {
  return starred.flatMap((key) => {
    const cut = key.indexOf('::')
    const provider = providers.find((p) => p.id === key.slice(0, cut))
    const model = provider?.models.find((m) => m.id === key.slice(cut + 2))
    return provider && model ? [{ key, provider, model }] : []
  })
}

export function ProvidersPage() {
  // Runners on the Run page show up as providers while they run; they're managed there, not here.
  const all = useApp((s) => s.providers)
  const providers = useMemo(() => all.filter((p) => !p.runnerId), [all])
  const loadProviders = useApp((s) => s.loadProviders)
  const side = useSideBySide()
  const [activeId, setActiveId] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  // Latest connection test per provider, shown in the list and the header.
  const [tests, setTests] = useState<Record<string, ProviderTestResult>>({})
  const { starred } = useStars()
  const favourites = favouritesOf(starred, providers)
  const favProviders = new Set(favourites.map((f) => f.provider.id)).size

  useEffect(() => {
    if (activeId === FAVOURITES) return
    if (!activeId || !providers.some((p) => p.id === activeId)) setActiveId(providers[0]?.id ?? null)
  }, [providers, activeId])

  const show = (id: string) => {
    setActiveId(id)
    setOpen(true)
  }
  const active = providers.find((p) => p.id === activeId)
  return (
    <SplitRoot open={open} onBack={() => setOpen(false)}>
      <aside className={clsx('flex h-full shrink-0 flex-col', side ? 'w-[272px] border-r border-line/60' : 'w-full')}>
        <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-6 mobile:pt-4">
          <PageTitle className="pl-1">Models</PageTitle>
          <Button size="sm" icon={<Plus size={13} />} onClick={() => setAdding(true)}>
            Add provider
          </Button>
        </div>
        <nav aria-label="Favourites and providers" className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          {providers.length > 0 && (
            <>
              <SideCard
                current={side && activeId === FAVOURITES}
                onClick={() => show(FAVOURITES)}
                favourite
                mark={
                  <span aria-hidden="true" className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[9px] border border-warn/30 bg-warn/10 text-warn">
                    <Star size={15} className="fill-warn" />
                  </span>
                }
                title="Favourites"
                detail={favourites.length ? `${favourites.length} from ${favProviders} ${favProviders === 1 ? 'provider' : 'providers'}` : 'None yet'}
              />
              <div className="mx-1 my-2.5 h-px bg-line/60" />
            </>
          )}
          <ul className="grid gap-1.5" aria-label="Providers">
            {providers.map((p) => (
              <li key={p.id}>
                <SideCard
                  current={side && p.id === activeId}
                  onClick={() => show(p.id)}
                  mark={<ProviderMark provider={p} size={34} />}
                  title={p.name}
                  detail={!p.enabled ? 'Off' : `${p.models.length} ${isLocal(p.baseUrl) ? 'local ' : ''}${p.models.length === 1 ? 'model' : 'models'}`}
                  aside={<Health enabled={p.enabled} test={tests[p.id]} />}
                />
              </li>
            ))}
          </ul>
          {!providers.length && <p className="p-3 text-caption text-dim">No providers yet. Add one to connect OpenAI, Anthropic or a server on this computer.</p>}
        </nav>
      </aside>
      <SplitDetail>
        <div className="h-full overflow-y-auto">
          {activeId === FAVOURITES ? (
            <FavouritesView providers={providers} onOpen={show} />
          ) : active ? (
            <ProviderView key={active.id} provider={active} providers={providers} test={tests[active.id]} onTest={(r) => setTests((t) => ({ ...t, [active.id]: r }))} onOpen={show} />
          ) : (
            <div className="h-[60%]">
              <Empty icon={<Cpu size={20} />} title="Connect a model provider" action={<Button variant="primary" onClick={() => setAdding(true)}>Add provider</Button>}>
                OpenAI, Anthropic, or any OpenAI-compatible server on this computer, like LM Studio, Ollama, llama.cpp or vLLM.
              </Empty>
            </div>
          )}
        </div>
      </SplitDetail>
      <AddProvider
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={async (p) => {
          await loadProviders()
          show(p.id)
        }}
      />
    </SplitRoot>
  )
}

/** One entry in the side list: a provider, or the Favourites view. */
function SideCard({ current, onClick, mark, title, detail, aside, favourite }: { current: boolean; onClick(): void; mark: ReactNode; title: string; detail: string; aside?: ReactNode; favourite?: boolean }) {
  return (
    <button
      type="button"
      aria-current={current ? 'page' : undefined}
      onClick={onClick}
      style={favourite ? { backgroundImage: 'linear-gradient(160deg, rgb(246 184 77 / 0.1), transparent 70%)' } : undefined}
      className={clsx(
        'grid w-full grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-[12px] border p-2.5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson mobile:min-h-[60px]',
        favourite ? 'border-warn/25 bg-panel' : 'bg-panel',
        current ? (favourite ? 'border-warn/50' : 'border-line-strong bg-elev') : favourite ? 'hover:border-warn/40' : 'border-line/70 hover:border-line-strong'
      )}
    >
      {mark}
      <span className="min-w-0">
        <span className="block truncate text-ui font-semibold">{title}</span>
        <span className="block truncate text-caption text-dim">{detail}</span>
      </span>
      {aside ?? <span />}
    </button>
  )
}

/** A provider's initial on a tile, tinted by kind: the list's way to tell providers apart at a glance. */
function ProviderMark({ provider, size = 28 }: { provider: Provider; size?: number }) {
  const tone = isLocal(provider.baseUrl)
    ? 'border-[#3d3260] bg-[#2b2340] text-[#d9cbff]'
    : provider.kind === 'anthropic'
      ? 'border-[#5a2e17] bg-[#3a1d0f] text-[#ffd2b8]'
      : 'border-[#1c6b46] bg-[#0f3a26] text-[#c8f2da]'
  return (
    <span
      aria-hidden="true"
      className={clsx('grid shrink-0 place-items-center border font-bold', provider.enabled ? tone : 'border-line bg-elev-2 text-dim')}
      style={{ width: size, height: size, fontSize: size > 40 ? 16 : size < 24 ? 10 : 12, borderRadius: size > 40 ? 12 : size < 24 ? 5 : 9 }}
    >
      {provider.name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  )
}

function Health({ enabled, test }: { enabled: boolean; test?: ProviderTestResult }) {
  const tone = !enabled ? 'bg-line-strong' : test && !test.ok ? 'bg-danger' : 'bg-ok'
  const label = !enabled ? 'off' : test ? (test.ok ? `${test.latencyMs}ms` : 'failed') : ''
  const spoken = !enabled ? 'Off' : test ? (test.ok ? `Answered in ${test.latencyMs}ms` : 'Last test failed') : 'On'
  return (
    <span className="flex items-center gap-1.5 font-mono text-micro text-dim" title={test?.message}>
      <span className={clsx('h-1.5 w-1.5 rounded-full', tone)} />
      <span aria-hidden="true">{label}</span>
      <span className="sr-only">{spoken}</span>
    </span>
  )
}

/** Every favourite, from every provider, as removable chips. Shown above each provider's models. */
function FavouriteChips({ providers, current, onOpen }: { providers: Provider[]; current: string; onOpen(providerId: string): void }) {
  const { starred, toggle } = useStars()
  const items = favouritesOf(starred, providers)
  return (
    <section aria-labelledby="fav-chips" className="mt-4 flex flex-wrap items-center gap-2">
      <h3 id="fav-chips" className="mr-1 flex items-center gap-1.5 text-ui font-semibold">
        <Star size={14} className="fill-warn text-warn" aria-hidden="true" />
        Favourites
      </h3>
      {items.length ? (
        <ul className="contents">
          {items.map(({ key, provider, model }) => (
            <li key={key} className="inline-flex h-8 max-w-[280px] items-center gap-1.5 rounded-full border border-warn/25 bg-panel pl-1.5 pr-1">
              <ProviderMark provider={provider} size={20} />
              <button
                type="button"
                disabled={provider.id === current}
                onClick={() => onOpen(provider.id)}
                title={provider.id === current ? model.id : `${model.id} on ${provider.name}`}
                translate="no"
                className="min-w-0 truncate rounded font-mono text-caption enabled:hover:text-fg disabled:cursor-default focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson"
              >
                {model.id}
              </button>
              <button
                type="button"
                aria-label={`Remove ${model.id} from favourites`}
                title="Remove from favourites"
                onClick={() => toggle(key)}
                className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-dim hover:bg-elev-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson"
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-caption text-dim">Star any model, from any provider. Favourites come first in every model picker.</p>
      )}
    </section>
  )
}

/** All favourites as cards, across providers. */
function FavouritesView({ providers, onOpen }: { providers: Provider[]; onOpen(providerId: string): void }) {
  const { starred, toggle } = useStars()
  const settings = useApp((s) => s.settings)
  const items = favouritesOf(starred, providers)
  const maxCtx = Math.max(1, ...items.map((i) => i.model.contextWindow))
  return (
    <div className="px-6 pb-16 pt-5 mobile:px-4 mobile:pt-3">
      <div className="flex items-center gap-3">
        <SplitBack />
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-semibold tracking-tight">Favourites</h2>
          <p className="mt-0.5 text-ui text-dim">Shown first in every model picker, in this order. Star models in any provider to add them.</p>
        </div>
      </div>
      {items.length ? (
        <ul aria-label="Favourite models" className="mt-5 grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(230px,1fr))]">
          {items.map(({ key, provider, model }) => (
            <ModelCard
              key={key}
              model={model}
              provider={provider}
              maxCtx={maxCtx}
              starred
              onStar={() => toggle(key)}
              note={roleOf(settings, provider.id, model)}
              actions={
                <Button size="sm" variant="ghost" onClick={() => onOpen(provider.id)}>
                  Open {provider.name}
                </Button>
              }
            />
          ))}
        </ul>
      ) : (
        <div className="mt-5 rounded-[12px] border border-dashed border-line-strong px-4 py-6 text-ui text-dim">
          No favourites yet. Open a provider and star the models you reach for, from as many providers as you like.
        </div>
      )}
    </div>
  )
}

/** What a model is set to do, like "Default for chat", or empty. */
function roleOf(settings: ReturnType<typeof useApp.getState>['settings'], providerId: string, m: ModelInfo) {
  const ref = { providerId, modelId: m.id }
  return [
    sameRef(settings?.defaultModel, ref) && 'Default for chat',
    sameRef(settings?.embeddingModel, ref) && 'Default for embeddings',
    sameRef(settings?.imageModel, ref) && 'Default for images',
    settings?.aiTitles && sameRef(settings?.titleModel, ref) && 'Names chats'
  ]
    .filter(Boolean)
    .join(', ')
}

/** One model as a card: id and star, context, what it can do, price, and any actions. */
function ModelCard({
  model: m,
  provider,
  maxCtx,
  starred,
  onStar,
  note,
  noteTone,
  onToggleCap,
  price,
  actions
}: {
  model: ModelInfo
  provider?: Provider
  maxCtx: number
  starred: boolean
  onStar(): void
  note?: string
  noteTone?: 'ok' | 'danger'
  onToggleCap?(key: (typeof CAPS)[number]['key']): void
  price?: ReactNode
  actions?: ReactNode
}) {
  return (
    <li
      className={clsx('group flex min-w-0 flex-col gap-2.5 rounded-[12px] border bg-panel p-3.5 transition-colors', starred ? 'border-warn/30' : 'border-line/80 hover:border-line-strong')}
      style={starred ? { backgroundImage: 'linear-gradient(160deg, rgb(246 184 77 / 0.08), transparent 55%)' } : undefined}
    >
      <div className="flex items-start gap-2">
        {provider && <ProviderMark provider={provider} size={22} />}
        <div className="min-w-0 flex-1">
          <div className="break-all font-mono text-ui font-semibold leading-snug" translate="no">
            {m.id}
          </div>
          {(note || provider) && (
            <div className={clsx('truncate text-caption', noteTone === 'ok' ? 'text-ok' : noteTone === 'danger' ? 'text-danger-hi' : 'text-dim')} title={note}>
              {note || provider?.name}
            </div>
          )}
        </div>
        <button
          type="button"
          aria-pressed={starred}
          aria-label={`Favourite ${m.id}`}
          title={starred ? 'Remove from favourites' : 'Add to favourites'}
          onClick={onStar}
          className={clsx(
            '-mr-1 -mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-lg transition-colors hover:bg-elev-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson',
            starred ? 'text-warn' : 'text-line-strong hover:text-muted'
          )}
        >
          <Star size={16} className={clsx(starred && 'fill-warn')} />
        </button>
      </div>
      <div className="flex items-center gap-2.5" title={`${m.contextWindow.toLocaleString()} tokens of context`}>
        <span className="w-11 shrink-0 font-mono text-caption font-medium tabular-nums">{compact(m.contextWindow)}</span>
        <span className="h-1 flex-1 overflow-hidden rounded-full bg-elev-2" aria-hidden="true">
          <span className="block h-full rounded-full bg-muted" style={{ width: `${Math.max(3, (m.contextWindow / maxCtx) * 100)}%` }} />
        </span>
        <span className="sr-only">context</span>
      </div>
      <div className="flex flex-wrap gap-1">
        {CAPS.map((c) =>
          onToggleCap ? (
            <button
              key={c.key}
              type="button"
              aria-pressed={!!m[c.key]}
              title={c.title}
              onClick={() => onToggleCap(c.key)}
              className={clsx(
                'h-6 rounded-full border px-2 text-micro font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson',
                m[c.key] ? 'border-line-strong bg-elev-2 text-fg' : 'border-dashed border-line text-dim hover:border-line-strong hover:text-muted'
              )}
            >
              {c.label}
            </button>
          ) : (
            m[c.key] && (
              <span key={c.key} title={c.title} className="flex h-6 items-center rounded-full border border-line-strong bg-elev-2 px-2 text-micro font-medium">
                {c.label}
              </span>
            )
          )
        )}
      </div>
      {(price || actions) && (
        <div className="mt-auto flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 border-t border-line/60 pt-2.5">
          {price && (
            <span className="flex shrink-0 items-center gap-2 whitespace-nowrap text-caption text-dim">
              <span>Price per 1M</span>
              {price}
            </span>
          )}
          {actions && <span className="ml-auto flex flex-wrap items-center justify-end gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 mobile:opacity-100 [@media(hover:none)]:opacity-100">{actions}</span>}
        </div>
      )}
    </li>
  )
}

function AddProvider({ open, onClose, onAdded }: { open: boolean; onClose(): void; onAdded(p: Provider): void }) {
  const [presets, setPresets] = useState<ProviderPreset[]>([])
  const [preset, setPreset] = useState<ProviderPreset | null>(null)
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) {
      void api.providers.presets().then(setPresets)
      setPreset(null)
      setApiKey('')
    }
  }, [open])
  const choose = (p: ProviderPreset) => {
    setPreset(p)
    setName(p.label)
    setBaseUrl(p.baseUrl)
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={preset ? `Add ${preset.label}` : 'Add provider'}
      width={600}
      footer={
        preset && (
          <>
            <Button variant="ghost" onClick={() => setPreset(null)}>
              Back
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!name.trim() || !baseUrl.trim() || (preset.needsKey && !apiKey)}
              onClick={async () => {
                setBusy(true)
                const p = await attempt(() => api.providers.create({ name, kind: preset.kind, baseUrl, apiKey: apiKey || undefined }))
                if (p) {
                  // Best effort: pull the model list straight away.
                  const refreshed = await api.providers.refreshModels(p.id).catch((err) => {
                    useApp.getState().toast(`Saved, but listing models failed: ${err instanceof Error ? err.message : err}`, 'error')
                    return p
                  })
                  onAdded(refreshed)
                  onClose()
                }
                setBusy(false)
              }}
            >
              Save & fetch models
            </Button>
          </>
        )
      }
    >
      {!preset ? (
        <div className="grid grid-cols-2 gap-2">
          {presets.map((p) => (
            <button key={p.id} onClick={() => choose(p)} className="flex items-start gap-2.5 rounded-lg border border-line p-3 text-left hover:border-line-strong hover:bg-elev">
              {isLocal(p.baseUrl) ? <HardDrive size={15} className="mt-0.5 text-muted" /> : <Cloud size={15} className="mt-0.5 text-muted" />}
              <div>
                <div className="text-ui font-semibold">{p.label}</div>
                <div className="text-caption text-dim">{p.hint}</div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Base URL" hint={preset.kind === 'anthropic' ? 'Without /v1' : 'Including /v1'}>
            <Input className="font-mono" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          </Field>
          <Field label={preset.needsKey ? 'API key' : 'API key (optional)'} hint="Encrypted with the OS keychain.">
            <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={preset.needsKey ? 'sk-…' : 'not required for local servers'} />
          </Field>
        </div>
      )}
    </Modal>
  )
}

const CAPS: { key: 'reasoning' | 'vision' | 'embedding' | 'image'; label: string; title: string }[] = [
  { key: 'reasoning', label: 'Reasoning', title: 'Thinks before answering' },
  { key: 'vision', label: 'Vision', title: 'Reads images you attach' },
  { key: 'embedding', label: 'Embed', title: 'Turns text into vectors for knowledge search' },
  { key: 'image', label: 'Images', title: 'Generates images' }
]

type Show = 'all' | 'favourites' | 'reasoning' | 'vision'

function ProviderView({
  provider,
  providers,
  test,
  onTest,
  onOpen
}: {
  provider: Provider
  providers: Provider[]
  test?: ProviderTestResult
  onTest(r: ProviderTestResult): void
  onOpen(providerId: string): void
}) {
  const loadProviders = useApp((s) => s.loadProviders)
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const { starred, toggle: toggleStar } = useStars()
  const [name, setName] = useState(provider.name)
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl)
  const [apiKey, setApiKey] = useState('')
  const [headers, setHeaders] = useState(JSON.stringify(provider.headers, null, 2))
  const [connOpen, setConnOpen] = useState(!provider.models.length)
  const [testing, setTesting] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [manual, setManual] = useState('')
  const [pings, setPings] = useState<Record<string, { ok: boolean; text: string; latencyMs: number } | 'busy'>>({})
  const [filter, setFilter] = useState('')
  const [show, setShow] = useState<Show>('all')
  const [playground, setPlayground] = useState<string | null>(null)

  const savedHeaders = JSON.stringify(provider.headers, null, 2)
  const dirty = name !== provider.name || baseUrl !== provider.baseUrl || apiKey !== '' || headers !== savedHeaders
  const discard = () => {
    setName(provider.name)
    setBaseUrl(provider.baseUrl)
    setApiKey('')
    setHeaders(savedHeaders)
  }
  const save = async () => {
    let parsed: Record<string, string>
    try {
      parsed = headers.trim() ? JSON.parse(headers) : {}
    } catch {
      useApp.getState().toast('Extra headers must be valid JSON, like {"X-Org": "abc"}', 'error')
      return
    }
    await attempt(() => api.providers.update(provider.id, { name, baseUrl, apiKey: apiKey || undefined, headers: parsed }), 'Connection saved')
    setApiKey('')
    await loadProviders()
  }
  const runTest = async () => {
    setTesting(true)
    onTest(await api.providers.test(provider.id))
    setTesting(false)
  }
  const remove = async () => {
    if (!(await confirmAction(`Chats using ${provider.name} will need a new model.`, { title: `Remove ${provider.name}?`, confirmLabel: 'Remove', danger: true }))) return
    await attempt(() => api.providers.remove(provider.id))
    await loadProviders()
  }
  const setModels = async (models: ModelInfo[]) => {
    await attempt(() => api.providers.setModels(provider.id, models))
    await loadProviders()
  }
  const toggle = (id: string, key: (typeof CAPS)[number]['key']) => setModels(provider.models.map((m) => (m.id === id ? { ...m, [key]: !m[key] } : m)))
  const addManual = async () => {
    const id = manual.trim()
    if (!id || provider.models.some((m) => m.id === id)) return setManual('')
    await setModels([...provider.models, { id, name: id, contextWindow: 32768, maxTokens: 8192, reasoning: false, vision: false, embedding: /embed/i.test(id) }])
    setManual('')
  }

  const isStarred = (m: ModelInfo) => starred.includes(starKey(provider.id, m.id))
  const starCount = provider.models.filter(isStarred).length
  const shown = provider.models.filter(
    (m) =>
      (!filter || m.id.toLowerCase().includes(filter.toLowerCase())) &&
      (show === 'all' || (show === 'favourites' ? isStarred(m) : show === 'reasoning' ? m.reasoning : m.vision))
  )
  const maxCtx = Math.max(1, ...provider.models.map((m) => m.contextWindow))
  const makeDefault = (m: ModelInfo) => {
    const ref = { providerId: provider.id, modelId: m.id }
    void updateSettings(m.image ? { imageModel: ref } : m.embedding ? { embeddingModel: ref } : { defaultModel: ref })
  }
  const defaultLabel = (m: ModelInfo) => (m.image ? 'Use for images' : m.embedding ? 'Use for embeddings' : 'Use for chat')
  const views: { id: Show; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'favourites', label: starCount ? `Favourites ${starCount}` : 'Favourites' },
    { id: 'reasoning', label: 'Reasoning' },
    { id: 'vision', label: 'Vision' }
  ]

  return (
    <div className="px-6 pb-16 pt-5 mobile:px-4 mobile:pt-3">
      <section className="rounded-[14px] border border-line bg-panel" aria-label={`${provider.name} connection`}>
        <div className="flex items-center gap-3.5 px-5 py-4 mobile:flex-wrap mobile:px-4">
          <SplitBack />
          <ProviderMark provider={provider} size={44} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-title font-semibold tracking-tight">{provider.name}</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3.5 gap-y-0.5 text-ui text-dim" aria-live="polite">
              {!provider.enabled ? (
                <span>Off. Its models don’t appear in model pickers.</span>
              ) : test ? (
                test.ok ? (
                  <span className="flex items-center gap-1.5 font-medium text-ok">
                    <span className="h-1.5 w-1.5 rounded-full bg-ok" />
                    Answered in {test.latencyMs}ms
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-danger-hi">
                    <WarningCircle size={14} />
                    {test.message}
                  </span>
                )
              ) : (
                <span>{isLocal(provider.baseUrl) ? 'Runs on this computer' : 'Cloud provider'}</span>
              )}
              <span>{KIND_LABEL[provider.kind] ?? provider.kind}</span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <Button variant="ghost" icon={<Zap size={14} />} loading={testing} disabled={!provider.enabled} onClick={() => void runTest()}>
              Test connection
            </Button>
            <Switch
              checked={provider.enabled}
              label="On"
              onChange={async (enabled) => {
                await attempt(() => api.providers.update(provider.id, { enabled }))
                await loadProviders()
              }}
            />
          </div>
        </div>

        <div className="border-t border-line/70">
          <button
            type="button"
            aria-expanded={connOpen}
            onClick={() => setConnOpen((o) => !o)}
            className={clsx(
              'flex w-full flex-wrap items-center gap-x-5 gap-y-1 bg-bg/40 px-5 py-2.5 text-left text-ui text-muted hover:bg-elev/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-crimson mobile:px-4',
              !connOpen && 'rounded-b-[14px]'
            )}
          >
            <span className="min-w-0 truncate">
              <span className="mr-1.5 text-dim">Address</span>
              <span className="font-mono text-caption">{provider.baseUrl}</span>
            </span>
            <span>
              <span className="mr-1.5 text-dim">Key</span>
              {provider.hasApiKey ? 'Saved' : 'None'}
            </span>
            {Object.keys(provider.headers).length > 0 && (
              <span>
                <span className="mr-1.5 text-dim">Headers</span>
                {Object.keys(provider.headers).length}
              </span>
            )}
            <span className="ml-auto flex items-center gap-1.5 font-medium text-fg">
              {connOpen ? 'Hide connection' : 'Edit connection'}
              <CaretDown size={13} className={clsx('transition-transform motion-reduce:transition-none', connOpen && 'rotate-180')} />
            </span>
          </button>
          {connOpen && (
            <form
              className="grid grid-cols-2 gap-x-4 gap-y-3.5 border-t border-line/70 p-5 mobile:grid-cols-1 mobile:p-4"
              onSubmit={(e) => {
                e.preventDefault()
                if (dirty) void save()
              }}
            >
              <Field label="Name">
                <Input value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Address" hint={provider.kind === 'anthropic' ? 'Without /v1' : 'Including /v1'}>
                <Input className="font-mono" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
              </Field>
              <Field label="API key" hint="Encrypted with the OS keychain.">
                <Input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={provider.hasApiKey ? 'Saved. Type to replace it.' : 'None'} />
              </Field>
              <Field label="Extra headers" hint="JSON, sent with every request.">
                <Textarea rows={2} className="font-mono text-caption" value={headers} onChange={(e) => setHeaders(e.target.value)} />
              </Field>
              <div className="col-span-full flex flex-wrap items-center gap-2">
                <Button type="button" variant="ghost" className="text-danger-hi hover:text-danger-hi" icon={<Trash2 size={14} />} onClick={() => void remove()}>
                  Remove provider
                </Button>
                {provider.hasApiKey && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={async () => {
                      await attempt(() => api.providers.update(provider.id, { apiKey: '' }), 'Key removed')
                      await loadProviders()
                    }}
                  >
                    Remove key
                  </Button>
                )}
                <span className="flex-1" />
                {dirty && (
                  <Button type="button" onClick={discard}>
                    Discard
                  </Button>
                )}
                <Button type="submit" variant="primary" disabled={!dirty}>
                  Save connection
                </Button>
              </div>
            </form>
          )}
        </div>
      </section>

      <FavouriteChips providers={providers} current={provider.id} onOpen={onOpen} />

      <section className="mt-4 rounded-[14px] border border-line bg-panel/50" aria-labelledby="models-heading">
        <div className="flex flex-wrap items-center gap-2.5 px-4 py-3.5">
          <h3 id="models-heading" className="text-section font-semibold">
            Models
          </h3>
          <span className="text-ui tabular-nums text-dim">{shown.length === provider.models.length ? provider.models.length : `${shown.length} of ${provider.models.length}`}</span>
          <div role="group" aria-label="Show" className="ml-1 inline-flex rounded-[9px] border border-line bg-bg/60 p-0.5">
            {views.map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={show === v.id}
                onClick={() => setShow(v.id)}
                className={clsx(
                  'h-7 rounded-[7px] px-2.5 text-caption font-medium tabular-nums transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson',
                  show === v.id ? 'bg-elev-2 text-fg' : 'text-dim hover:text-muted'
                )}
              >
                {v.label}
              </button>
            ))}
          </div>
          <div className="relative ml-auto w-56 mobile:w-full">
            <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-[9px] text-dim" aria-hidden="true" />
            <Input
              type="search"
              className="pl-8"
              placeholder="Filter models…"
              aria-label={`Filter ${provider.name} models`}
              autoComplete="off"
              spellCheck={false}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <Button
            icon={<RefreshCw size={14} className={refreshing ? 'animate-spin motion-reduce:animate-none' : ''} />}
            disabled={refreshing || !provider.enabled}
            onClick={async () => {
              setRefreshing(true)
              await attempt(() => api.providers.refreshModels(provider.id), 'Model list updated')
              await loadProviders()
              setRefreshing(false)
            }}
          >
            Fetch list
          </Button>
        </div>

        <div className="px-4 pb-4">
          {!provider.models.length ? (
            <div className="rounded-[10px] border border-dashed border-line px-6 py-8 text-center text-ui text-dim">
              No models yet. Fetch the list (the server must be running) or add a model by its id below.
            </div>
          ) : !shown.length ? (
            <div className="rounded-[10px] border border-dashed border-line px-6 py-6 text-center text-ui text-dim">
              {show === 'favourites' && !filter ? 'No favourites from this provider yet. Star a model to add it.' : 'No models match.'}
            </div>
          ) : (
            <ul aria-label={`${provider.name} models`} className="grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(220px,1fr))]">
              {shown.map((m) => {
                const ref = { providerId: provider.id, modelId: m.id }
                const ping = pings[m.id]
                const r = roleOf(settings, provider.id, m)
                const pinged = ping && ping !== 'busy' ? ping : null
                return (
                  <ModelCard
                    key={m.id}
                    model={m}
                    maxCtx={maxCtx}
                    starred={isStarred(m)}
                    onStar={() => toggleStar(starKey(provider.id, m.id))}
                    note={pinged ? (pinged.ok ? `Answered “${pinged.text.slice(0, 40)}” in ${pinged.latencyMs}ms` : pinged.text) : r}
                    noteTone={pinged ? (pinged.ok ? 'ok' : 'danger') : undefined}
                    onToggleCap={(key) => void toggle(m.id, key)}
                    price={<PriceCell value={m.pricing ?? null} onChange={(pricing) => void setModels(provider.models.map((x) => (x.id === m.id ? { ...x, pricing } : x)))} />}
                    actions={
                      <>
                        {!r && (
                          <Button size="sm" variant="ghost" onClick={() => makeDefault(m)}>
                            {defaultLabel(m)}
                          </Button>
                        )}
                        {m.image && (
                          <Button size="sm" variant="ghost" onClick={() => setPlayground(m.id)}>
                            Generate
                          </Button>
                        )}
                        {!m.embedding && !m.image && (
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={ping === 'busy'}
                            onClick={async () => {
                              setPings((p) => ({ ...p, [m.id]: 'busy' }))
                              const res = await api.providers.ping(ref)
                              setPings((p) => ({ ...p, [m.id]: res }))
                            }}
                          >
                            Ping
                          </Button>
                        )}
                        <IconButton aria-label={`Remove ${m.id}`} title="Remove model" onClick={() => void setModels(provider.models.filter((x) => x.id !== m.id))}>
                          <Trash2 size={14} />
                        </IconButton>
                      </>
                    }
                  />
                )
              })}
            </ul>
          )}
          <form
            className="relative mt-3 w-80 mobile:w-full"
            onSubmit={(e) => {
              e.preventDefault()
              void addManual()
            }}
          >
            <Plus size={14} className="pointer-events-none absolute left-2.5 top-[9px] text-dim" aria-hidden="true" />
            <Input className="pl-8 font-mono text-caption" placeholder="Add a model by its id…" aria-label="Add a model by its id" autoComplete="off" spellCheck={false} value={manual} onChange={(e) => setManual(e.target.value)} />
          </form>
        </div>
      </section>
      <ImagePlayground model={playground ? { providerId: provider.id, modelId: playground } : null} onClose={() => setPlayground(null)} />
    </div>
  )
}

const KIND_LABEL: Record<string, string> = { openai: 'OpenAI', anthropic: 'Anthropic', 'openai-compatible': 'OpenAI-compatible' }


/** Inline editor for a model's price (USD per 1M tokens). Empty = use the built-in price list. */
function PriceCell({ value, onChange }: { value: { input: number; output: number } | null; onChange(v: { input: number; output: number } | null): void }) {
  const [editing, setEditing] = useState(false)
  const [input, setInput] = useState('')
  const [output, setOutput] = useState('')
  const open = () => {
    setInput(value ? String(value.input) : '')
    setOutput(value ? String(value.output) : '')
    setEditing(true)
  }
  const commit = () => {
    setEditing(false)
    const i = parseFloat(input)
    const o = parseFloat(output)
    const next = Number.isFinite(i) || Number.isFinite(o) ? { input: Number.isFinite(i) ? i : 0, output: Number.isFinite(o) ? o : 0 } : null
    if (JSON.stringify(next) !== JSON.stringify(value)) onChange(next)
  }
  if (!editing) {
    return (
      <button onClick={open} className="font-mono text-caption text-muted hover:text-fg" title="Set price (USD per 1M tokens)">
        {value ? `${value.input} · ${value.output}` : <span className="text-dim">auto</span>}
      </button>
    )
  }
  const field = (v: string, set: (s: string) => void, label: string, autoFocus?: boolean) => (
    <input
      autoFocus={autoFocus}
      aria-label={label}
      placeholder={label}
      inputMode="decimal"
      value={v}
      onChange={(e) => set(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') setEditing(false)
      }}
      className="h-6 w-full min-w-0 rounded border border-line-strong bg-bg px-1 font-mono text-caption outline-none focus:border-crimson"
    />
  )
  return (
    <div
      className="flex items-center gap-1"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commit()
      }}
    >
      {field(input, setInput, 'in', true)}
      {field(output, setOutput, 'out')}
    </div>
  )
}


const SIZES: { value: ImageSize; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: '1024x1024', label: 'Square' },
  { value: '1536x1024', label: 'Landscape' },
  { value: '1024x1536', label: 'Portrait' }
]

/** Try an image model: prompt in, image out, shown with the same card chat uses. */
function ImagePlayground({ model, onClose }: { model: ModelRef | null; onClose(): void }) {
  const [prompt, setPrompt] = useState('A lighthouse on a rocky coast at dusk, warm light in the window, long exposure sea, cinematic')
  const [size, setSize] = useState<ImageSize>('1024x1024')
  const [image, setImage] = useState<GeneratedImage | null>(null)
  useEffect(() => setImage(null), [model?.modelId])
  const busy = image?.status === 'generating'
  const run = async () => {
    if (!model || !prompt.trim()) return
    const started: GeneratedImage = { status: 'generating', prompt, size, model: model.modelId, startedAt: Date.now() }
    setImage(started)
    try {
      setImage({ ...(await api.images.generate({ prompt, size, model })), startedAt: started.startedAt })
    } catch (err) {
      setImage({ ...started, status: 'error', error: err instanceof Error ? err.message : String(err) })
    }
  }
  return (
    <Modal open={!!model} onClose={onClose} title={<span className="font-mono text-ui">{model?.modelId}</span>} width={560}>
      <div className="space-y-3">
        <Textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe the image" onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && void run()} />
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-line bg-panel p-0.5">
            {SIZES.map((s) => (
              <button key={s.value} onClick={() => setSize(s.value)} className={clsx('h-6 rounded px-2.5 text-caption font-medium transition-colors', size === s.value ? 'bg-elev-2 text-fg' : 'text-dim hover:text-muted')}>
                {s.label}
              </button>
            ))}
          </div>
          <div className="flex-1" />
          <Button variant="primary" loading={busy} disabled={!prompt.trim()} onClick={() => void run()}>
            Generate
          </Button>
        </div>
        {image && <GeneratedImageCard image={image} onRetry={() => void run()} className="mx-auto max-w-[400px] pt-1" />}
        {!image && <div className="rounded-[10px] border border-dashed border-line-strong p-6 text-center text-caption text-dim">Ctrl+Enter to generate.</div>}
      </div>
    </Modal>
  )
}
