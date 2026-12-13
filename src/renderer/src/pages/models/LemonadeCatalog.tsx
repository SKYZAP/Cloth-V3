import { useState } from 'react'
import clsx from 'clsx'
import { ArrowLeft, DownloadSimple } from '@phosphor-icons/react'
import type { Hardware, HubFit, LemonadeModel } from '@shared/types'
import { LEMONADE_ROLE_USE, lemonadeRole, type LemonadeRole } from '@shared/lemonade'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Input, Segmented } from '@/components/ui'
import { FitPill, ProgressBar, active } from '../run/shared'
import { useLemonade } from './lemonade'

type Kind = 'all' | 'chat' | 'image' | 'embedding' | 'other'

const KIND_OF: Record<LemonadeRole, Exclude<Kind, 'all'>> = { chat: 'chat', image: 'image', embedding: 'embedding', reranking: 'other', other: 'other' }

/** Where a model of this download size runs on this PC: its whole size has to fit, plus a little for its cache. */
function sizeFit(gb: number | undefined, hw: Hardware | null): HubFit | null {
  if (!gb || !hw) return null
  const need = gb * 1.15
  const vram = (hw.gpus[0]?.totalMiB ?? 0) / 1024
  if (vram && need <= vram) return 'gpu'
  // A Mac's GPU shares the system memory: nothing slower to spill into.
  if (hw.gpus[0]?.vendor === 'apple') return 'too-big'
  return need <= vram + (hw.ramMiB / 1024) * 0.6 ? 'ram' : 'too-big'
}

/** Start a Lemonade download without waiting for it: Models › Local shows its progress. */
function startPull(input: Parameters<typeof api.lemonade.pull>[0], label: string) {
  void attempt(() => api.lemonade.pull(input)).then(() => useLemonade.getState().loadModels())
  useApp.getState().toast(`Downloading ${label}`, 'ok')
  // Lemonade lists a new `user.*` model as soon as the download starts.
  setTimeout(() => void useLemonade.getState().loadModels(), 1500)
}

/** Lemonade's catalog models that aren't on this PC yet, filtered by the search box and kind. */
export function LemonadeCatalogList({
  query,
  picked,
  onPick,
  onCustom
}: {
  query: string
  picked: string | null
  onPick(id: string): void
  /** Narrow screens, where the form isn't beside the list: open the form for a model that isn't in the catalog. */
  onCustom?(): void
}) {
  const models = useLemonade((s) => s.models)
  const pulls = useLemonade((s) => s.pulls)
  const [kind, setKind] = useState<Kind>('all')

  const q = query.trim().toLowerCase()
  const catalog = models.filter((m) => !m.downloaded && !m.loaded && (!q || `${m.id} ${m.checkpoint ?? ''} ${m.recipe ?? ''} ${m.labels.join(' ')}`.toLowerCase().includes(q)))
  const kindOf = (m: LemonadeModel) => KIND_OF[lemonadeRole(m)]
  const count = (k: Kind) => catalog.filter((m) => k === 'all' || kindOf(m) === k).length
  const shown = catalog.filter((m) => kind === 'all' || kindOf(m) === kind).sort((a, b) => Number(!!b.suggested) - Number(!!a.suggested) || a.id.localeCompare(b.id))

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <Segmented
          value={kind}
          onChange={setKind}
          items={[
            { value: 'all', label: `All (${count('all')})` },
            { value: 'chat', label: `Chat (${count('chat')})` },
            { value: 'image', label: `Images (${count('image')})` },
            { value: 'embedding', label: `Embeddings (${count('embedding')})` },
            { value: 'other', label: `Other (${count('other')})`, title: 'Speech, rerankers, classifiers and upscalers' }
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <p className="sr-only" role="status" aria-live="polite">
          {shown.length} models
        </p>
        {shown.length === 0 ? (
          <p className="px-1 py-6 text-ui text-dim">{q ? `Nothing in Lemonade’s catalog matches “${query.trim()}”.` : 'Everything in this part of Lemonade’s catalog is already on this PC.'}</p>
        ) : (
          <ul className="grid gap-0.5" aria-label="Lemonade catalog">
            {shown.map((m) => {
              const dl = active(pulls[m.id])
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => onPick(m.id)}
                    aria-current={picked === m.id ? 'true' : undefined}
                    className={clsx(
                      'grid w-full gap-1 rounded-[10px] px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                      picked === m.id ? 'bg-elev-2' : 'hover:bg-elev'
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 flex-1 truncate font-mono text-caption font-semibold text-fg" translate="no">
                        {m.id}
                      </span>
                      {dl && <span className="text-caption text-crimson-text">Downloading</span>}
                    </span>
                    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-caption text-dim">
                      {m.sizeGB ? <span className="tabular-nums">{m.sizeGB.toFixed(1)} GB</span> : null}
                      {m.recipe && (
                        <span className="font-mono" translate="no">
                          {m.recipe}
                        </span>
                      )}
                      {m.labels.length > 0 && <span className="truncate">{m.labels.slice(0, 4).join(', ')}</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      <p className="pt-2 text-caption text-dim">Lemonade lists only models it can run here: it leaves out ones for other hardware and ones bigger than 80% of this PC’s memory.</p>
      {onCustom && (
        <Button size="sm" variant="ghost" className="mt-1 w-fit" onClick={onCustom}>
          Add a model that isn’t in the catalog
        </Button>
      )}
    </div>
  )
}

/** One catalog model: what it is, whether it fits, and the button that downloads it into Lemonade. */
export function LemonadeCatalogDetail({ id, hardware, onBack, onStarted }: { id: string; hardware: Hardware | null; onBack?(): void; onStarted(name: string): void }) {
  const model = useLemonade((s) => s.models.find((m) => m.id === id))
  const dl = active(useLemonade((s) => s.pulls[id]))
  if (!model) return <p className="m-auto text-ui text-dim">This model is no longer in Lemonade’s catalog.</p>
  const fit = sizeFit(model.sizeGB, hardware)
  const role = lemonadeRole(model)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid gap-2 border-b border-line px-4 py-3.5">
        {onBack && (
          <button type="button" onClick={onBack} className="flex w-fit items-center gap-1 text-caption text-muted hover:text-fg">
            <ArrowLeft size={13} aria-hidden="true" /> Catalog
          </button>
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="selectable min-w-0 break-all font-mono text-ui font-semibold text-fg" translate="no">
            {model.id}
          </h3>
          {fit && <FitPill fit={fit} />}
        </div>
        <p className="flex flex-wrap gap-x-3 text-caption text-dim">
          {model.sizeGB ? <span className="tabular-nums">{model.sizeGB.toFixed(1)} GB download</span> : null}
          {model.recipe && (
            <span>
              Runs on <span className="font-mono" translate="no">{model.recipe}</span>
            </span>
          )}
        </p>
      </div>
      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-4 py-3.5">
        {model.labels.length > 0 && (
          <div className="flex flex-wrap gap-1.5" aria-label="Labels">
            {model.labels.map((l) => (
              <span key={l} className="rounded-[5px] border border-line bg-card px-1.5 py-px text-caption text-muted">
                {l}
              </span>
            ))}
          </div>
        )}
        <p className="text-ui text-muted">{role === 'chat' ? 'Chats and agents can use it once it’s loaded.' : LEMONADE_ROLE_USE[role]}</p>
        {fit === 'too-big' && <p className="text-caption text-warn">It’s larger than this PC’s GPU memory, so it will run slowly or not load.</p>}
        {model.checkpoint && (
          <p className="grid gap-0.5 text-caption">
            <span className="text-dim">Checkpoint</span>
            <span className="selectable break-all font-mono text-muted" translate="no">
              {model.checkpoint}
            </span>
          </p>
        )}
        {dl && <ProgressBar p={dl} label={model.id} onCancel={() => void attempt(() => api.lemonade.cancelPull(model.id))} />}
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-3">
        <Button
          variant="primary"
          icon={<DownloadSimple size={14} aria-hidden="true" />}
          disabled={!!dl}
          onClick={() => {
            startPull({ modelName: model.id }, model.id)
            onStarted(model.id)
          }}
        >
          {dl ? 'Downloading…' : 'Download to Lemonade'}
        </Button>
      </div>
    </div>
  )
}

/** Download a Hugging Face model into Lemonade under a name you choose. */
export function LemonadePullForm({ onStarted, onBack }: { onStarted(name: string): void; onBack?(): void }) {
  const [name, setName] = useState('')
  const [checkpoint, setCheckpoint] = useState('')
  const [recipe, setRecipe] = useState('llamacpp')
  const raw = name.trim()
  // Lemonade keeps models you add under the `user.` prefix.
  const modelName = raw && !raw.startsWith('user.') ? `user.${raw}` : raw
  const ready = !!raw && !!checkpoint.trim()
  return (
    <form
      className="grid min-h-0 content-start gap-3 overflow-y-auto px-4 py-3.5"
      onSubmit={(e) => {
        e.preventDefault()
        if (!ready) return
        startPull({ modelName, checkpoint: checkpoint.trim(), recipe: recipe.trim() || 'llamacpp' }, modelName)
        onStarted(modelName)
      }}
    >
      {onBack && (
        <button type="button" onClick={onBack} className="flex w-fit items-center gap-1 text-caption text-muted hover:text-fg">
          <ArrowLeft size={13} aria-hidden="true" /> Catalog
        </button>
      )}
      <div className="grid gap-1">
        <h3 className="text-ui font-semibold text-fg">Add a model that isn’t in the catalog</h3>
        <p className="text-caption text-dim">Download any Hugging Face GGUF into Lemonade by its repo and quantization.</p>
      </div>
      <label className="grid gap-1">
        <span className="text-caption text-muted">Hugging Face checkpoint (repo:quant)</span>
        <Input name="lemonade-checkpoint" autoComplete="off" spellCheck={false} className="font-mono" placeholder="unsloth/Qwen3-8B-GGUF:Q4_K_M…" value={checkpoint} onChange={(e) => setCheckpoint(e.target.value)} />
      </label>
      <label className="grid gap-1">
        <span className="text-caption text-muted">Name in Lemonade</span>
        <Input name="lemonade-name" autoComplete="off" spellCheck={false} placeholder="Qwen3-8B…" value={name} onChange={(e) => setName(e.target.value)} />
        {modelName && modelName !== raw && (
          <span className="text-caption text-dim">
            Saved as{' '}
            <span className="font-mono" translate="no">
              {modelName}
            </span>
          </span>
        )}
      </label>
      <label className="grid gap-1">
        <span className="text-caption text-muted">Recipe</span>
        <Input name="lemonade-recipe" autoComplete="off" spellCheck={false} className="font-mono" value={recipe} onChange={(e) => setRecipe(e.target.value)} />
        <span className="text-caption text-dim">
          <span className="font-mono">llamacpp</span> for chat and embedding GGUFs.
        </span>
      </label>
      <Button type="submit" variant="primary" className="w-fit" icon={<DownloadSimple size={14} aria-hidden="true" />} disabled={!ready}>
        Download to Lemonade
      </Button>
    </form>
  )
}
